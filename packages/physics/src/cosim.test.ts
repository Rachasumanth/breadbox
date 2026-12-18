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

  it('2S 18650 line follower: ngspice stall transient matches the analytic solver; MuJoCo rover drives forward', () => {
    const doc = getTemplate('line-follower')!;
    const res = runCoSim(doc, catalog, { durationS: 1.0, stallAtS: 0.5 });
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

  it('9V PP3: ngspice shows a much deeper battery sag and the coupling reduces wheel torque/distance', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    doc.components.battery.partId = 'battery-9v-pp3';
    const res = runCoSim(doc, catalog, { durationS: 1.0, stallAtS: 0.5 });
    expect(res.ok, res.error).toBe(true);
    const e = res.electrical!;
    expect(e.postStall.batteryV).toBeLessThan(7.2);
    expect(e.batterySagV).toBeGreaterThan(1.5);
    expect(res.diagnostics.some((d) => d.code === 'NGSPICE_BATTERY_SAG' && d.severity === 'warning')).toBe(true);
    // The analytic solver agrees there is a VIN sag problem
    const analytic = simulatePowerBudget(doc, catalog);
    expect(analytic.diagnostics.some((d) => d.code === 'PWR_VIN_SAG')).toBe(true);

    const healthy = runCoSim(getTemplate('line-follower')!, catalog, { durationS: 1.0, stallAtS: 0.5 });
    expect(res.mechanical!.distanceM).toBeLessThan(healthy.mechanical!.distanceM);
  }, 30_000);

  it('blocking the wheels mid-run removes torque and stops the rover', () => {
    const doc = getTemplate('line-follower')!;
    const blocked = runCoSim(doc, catalog, { durationS: 1.0, blockAfterS: 0.25 });
    expect(blocked.ok, blocked.error).toBe(true);
    const free = runCoSim(doc, catalog, { durationS: 1.0 });
    expect(blocked.mechanical!.distanceM).toBeLessThan(0.25);
    expect(blocked.mechanical!.distanceM).toBeLessThan(free.mechanical!.distanceM * 0.5);
    expect(blocked.mechanical!.finalWheelSpeedRadS).toBeLessThan(free.mechanical!.finalWheelSpeedRadS);
  }, 30_000);
});
