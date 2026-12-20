import { mkdtemp, chmod, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { simulatePowerBudget } from '@breadbox/verifiers';
import { buildCoSimRequest, detectMuJoCo, findNgspiceBinary, runCoSim } from './index.js';

const ngspice = findNgspiceBinary();
const mujoco = detectMuJoCo();

describe.skipIf(!ngspice || !mujoco)('T3 co-simulation: ngspice transient + MuJoCo articulated rover', () => {
  it('extracts the electrical + mechanical request from the project document', () => {
    const doc = getTemplate('line-follower')!;
    const req = buildCoSimRequest(doc, catalog);
    expect(req.battery).toEqual({ vocV: 8.4, rintOhm: 0.15 });
    expect(req.motors.length).toBe(2);
    expect(req.motors[0]).toMatchObject({ resistanceOhm: 7.5, stallCurrentA: 0.8, nominalV: 6 });
    expect(req.driverDropV).toBe(2); // L298N
    expect(req.capacitorUf).toBe(470);
    expect(req.baseLoadA).toBeGreaterThan(0.05);
    expect(req.mechanical.enabled).toBe(true);
  });

  it('2S 18650 line follower: ngspice stall transient matches the analytic solver; MuJoCo rover drives forward', async () => {
    const doc = getTemplate('line-follower')!;
    const res = await runCoSim(doc, catalog, { durationS: 1.0, stallAtS: 0.5 });
    expect(res.ok, res.error).toBe(true);
    const e = res.electrical!;
    const m = res.mechanical!;

    // ngspice electrical transient: running current → stall spike, battery sags through Rint
    expect(e.engine).toBe('ngspice');
    expect(e.preStall.currentA).toBeGreaterThan(0.5);
    expect(e.preStall.currentA).toBeLessThan(0.9);
    expect(e.postStall.currentA).toBeGreaterThan(1.5);
    expect(e.postStall.currentA).toBeLessThan(2.0);
    expect(e.postStall.batteryV).toBeGreaterThan(7.9);
    expect(e.postStall.batteryV).toBeLessThan(8.3);
    expect(e.batterySagV).toBeGreaterThan(0.15);
    expect(e.batterySagV).toBeLessThan(0.5);
    expect(e.waveform.t.length).toBeGreaterThan(5);
    expect(res.diagnostics.some((d) => d.code === 'NGSPICE_BATTERY_SAG')).toBe(false);

    // Cross-check with the deterministic analytic power solver (within 2%)
    const analytic = simulatePowerBudget(doc, catalog).results.find((r) => r.scenario === 'motor_stall')!;
    const analyticV = analytic.sources[0].vUnderLoad;
    expect(Math.abs(analyticV - e.postStall.batteryV)).toBeLessThan(0.1);

    // MuJoCo articulated rover: wheel torque = kt × ngspice current(t)
    expect(m.engine).toBe('mujoco');
    expect(m.distanceM).toBeGreaterThan(0.3);
    expect(m.finalWheelSpeedRadS).toBeGreaterThan(10);
    expect(m.samples.length).toBeGreaterThanOrEqual(5);
    expect(m.samples[m.samples.length - 1].x).toBeGreaterThan(m.samples[0].x + 0.2);
  }, 30_000);

  it('9V PP3: ngspice shows a much deeper battery sag and the coupling reduces wheel torque/distance', async () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    doc.components.battery.partId = 'battery-9v-pp3';
    const res = await runCoSim(doc, catalog, { durationS: 1.0, stallAtS: 0.5 });
    expect(res.ok, res.error).toBe(true);
    const e = res.electrical!;
    expect(e.postStall.batteryV).toBeLessThan(7.2);
    expect(e.batterySagV).toBeGreaterThan(1.5);
    expect(res.diagnostics.some((d) => d.code === 'NGSPICE_BATTERY_SAG' && d.severity === 'warning')).toBe(true);
    // The analytic solver agrees there is a VIN sag problem
    const analytic = simulatePowerBudget(doc, catalog);
    expect(analytic.diagnostics.some((d) => d.code === 'PWR_VIN_SAG')).toBe(true);

    const healthy = await runCoSim(getTemplate('line-follower')!, catalog, { durationS: 1.0, stallAtS: 0.5 });
    expect(res.mechanical!.distanceM).toBeLessThan(healthy.mechanical!.distanceM);
  }, 30_000);

  it('blocking the wheels mid-run removes torque and stops the rover', async () => {
    const doc = getTemplate('line-follower')!;
    const blocked = await runCoSim(doc, catalog, { durationS: 1.0, blockAfterS: 0.25 });
    expect(blocked.ok, blocked.error).toBe(true);
    const free = await runCoSim(doc, catalog, { durationS: 1.0 });
    expect(blocked.mechanical!.distanceM).toBeLessThan(0.25);
    expect(blocked.mechanical!.distanceM).toBeLessThan(free.mechanical!.distanceM * 0.5);
    expect(blocked.mechanical!.finalWheelSpeedRadS).toBeLessThan(free.mechanical!.finalWheelSpeedRadS);
  }, 30_000);
});

async function withFakeWorker(source: string, run: () => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'breadbox-cosim-'));
  const executable = join(dir, 'fake-python');
  const previousPython = process.env.BREADBOX_PYTHON;
  await writeFile(executable, `#!${process.execPath}\n${source}`, 'utf8');
  await chmod(executable, 0o755);
  process.env.BREADBOX_PYTHON = executable;
  try {
    await run();
  } finally {
    if (previousPython === undefined) delete process.env.BREADBOX_PYTHON;
    else process.env.BREADBOX_PYTHON = previousPython;
    await rm(dir, { recursive: true, force: true });
  }
}

describe('asynchronous co-sim worker lifecycle', () => {
  it('keeps the event loop responsive while waiting for worker output', async () => {
    await withFakeWorker(`
      process.stdin.resume();
      process.stdin.on('end', () => setTimeout(() => {
        process.stdout.write(JSON.stringify({ ok: true, mechanical: null, diagnostics: [] }));
      }, 75));
    `, async () => {
      let ticks = 0;
      const interval = setInterval(() => { ticks += 1; }, 5);
      try {
        const pending = runCoSim(getTemplate('line-follower')!, catalog, { mechanical: false, timeoutMs: 2000 });
        expect(pending).toBeInstanceOf(Promise);
        const result = await pending;
        expect(result.ok, result.error).toBe(true);
        expect(ticks).toBeGreaterThan(0);
      } finally {
        clearInterval(interval);
      }
    });
  });

  it('kills a worker that exceeds its wall-clock timeout', async () => {
    await withFakeWorker(`
      process.stdin.resume();
      setInterval(() => undefined, 1000);
    `, async () => {
      const result = await runCoSim(getTemplate('line-follower')!, catalog, { mechanical: false, timeoutMs: 40 });
      expect(result.ok).toBe(false);
      expect(result.error).toContain('timed out after 40 ms');
    });
  });

  it('rejects non-positive and non-finite timeoutMs cleanly', async () => {
    const doc = getTemplate('line-follower')!;
    for (const bad of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = await runCoSim(doc, catalog, { mechanical: false, timeoutMs: bad });
      expect(result.ok).toBe(false);
      expect(result.error).toContain('Invalid co-sim timeoutMs');
    }
  });

  it('bounds non-finite and out-of-range numeric options in buildCoSimRequest', () => {
    const doc = getTemplate('line-follower')!;
    const req = buildCoSimRequest(doc, catalog, {
      durationS: Number.POSITIVE_INFINITY,
      stallAtS: -5,
      blockAfterS: 999,
      wheelTorquePerAmp: Number.NaN,
      wheelRadiusM: -1,
      massKg: 0,
    });
    expect(req.durationS).toBe(1.0);
    expect(req.stallAtS).toBe(0);
    expect(req.mechanical.blockAfterS).toBe(1.0);
    expect(req.mechanical.wheelTorquePerAmp).toBe(0.095);
    expect(req.mechanical.wheelRadiusM).toBe(0.005);
    expect(req.mechanical.massKg).toBe(0.01);
  });

  it('handles malformed JSON, non-object payloads, bad diagnostics, and non-zero exits cleanly', async () => {
    const doc = getTemplate('line-follower')!;

    await withFakeWorker(`process.stdout.write('{bad json');`, async () => {
      const res = await runCoSim(doc, catalog, { mechanical: false, timeoutMs: 2000 });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('invalid JSON');
    });

    await withFakeWorker(`process.stdout.write('null');`, async () => {
      const res = await runCoSim(doc, catalog, { mechanical: false, timeoutMs: 2000 });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('non-object JSON');
    });

    await withFakeWorker(`process.stdout.write(JSON.stringify({ ok: true, diagnostics: 'oops' }));`, async () => {
      const res = await runCoSim(doc, catalog, { mechanical: false, timeoutMs: 2000 });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('invalid diagnostics');
    });

    await withFakeWorker(`process.stderr.write('boom'); process.exit(2);`, async () => {
      const res = await runCoSim(doc, catalog, { mechanical: false, timeoutMs: 2000 });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('exited with 2');
      expect(res.error).toContain('boom');
    });
  });

  it('kills a worker that exceeds the output byte limit', async () => {
    await withFakeWorker(`
      const chunk = Buffer.alloc(1024 * 1024, 0x61);
      for (let i = 0; i < 40; i++) process.stdout.write(chunk);
    `, async () => {
      const res = await runCoSim(getTemplate('line-follower')!, catalog, { mechanical: false, timeoutMs: 5000 });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('output limit');
    });
  });
});
