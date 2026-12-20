import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Diagnostic, ProjectDoc, PartLookup } from '@breadbox/schema';

export interface CoSimOptions {
  durationS?: number;
  stallAtS?: number;
  /** Wheel torque constant (N·m per amp). Defaults to a TT gear motor estimate. */
  wheelTorquePerAmp?: number;
  wheelRadiusM?: number;
  massKg?: number;
  /** Optional mechanical block time: after this time wheel torque is removed (wheel locked). */
  blockAfterS?: number;
  mechanical?: boolean;
  /** Worker wall-clock limit. Defaults to 120 seconds. */
  timeoutMs?: number;
}

export interface CoSimElectrical {
  engine: 'ngspice';
  vocV: number;
  rintOhm: number;
  durationS: number;
  stallAtS: number;
  preStall: { batteryV: number; motorV: number; currentA: number };
  postStall: { batteryV: number; motorV: number; currentA: number };
  batterySagV: number;
  minBatteryV: number;
  maxCurrentA: number;
  waveform: { t: number[]; batteryV: number[]; currentA: number[] };
}

export interface CoSimMechanical {
  engine: 'mujoco';
  model: string;
  durationS: number;
  wheelTorquePerAmp: number;
  distanceM: number;
  finalWheelSpeedRadS: number;
  samples: Array<{ t: number; x: number; wheelSpeed: number }>;
}

export interface CoSimResult {
  ok: boolean;
  error?: string;
  electrical?: CoSimElectrical;
  mechanical?: CoSimMechanical | null;
  diagnostics: Diagnostic[];
}

export interface CoSimRequest {
  battery: { vocV: number; rintOhm: number };
  motors: Array<{ id: string; resistanceOhm: number; inductanceH: number; nominalV: number; stallCurrentA: number }>;
  driverDropV: number;
  baseLoadA: number;
  capacitorUf: number;
  durationS: number;
  stallAtS: number;
  driveVoltageV: number;
  mechanical: { enabled: boolean; wheelTorquePerAmp: number; wheelRadiusM: number; massKg: number; durationS: number; blockAfterS?: number };
}

const SCRIPT_CANDIDATES = [
  resolve(import.meta.dirname, '../../../services/physics/co_sim.py'),
  resolve(process.cwd(), 'services/physics/co_sim.py'),
];

export function coSimScriptPath(): string {
  const found = SCRIPT_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error('services/physics/co_sim.py not found');
  return found;
}

export function findNgspiceBinary(): string | undefined {
  const candidates = [process.env.BREADBOX_NGSPICE_BIN, resolve(process.env.HOME ?? '', '.local/opt/ngspice/bin/ngspice')];
  for (const c of candidates) if (c && existsSync(c)) return c;
  return undefined;
}

export function detectMuJoCo(python = process.env.BREADBOX_PYTHON ?? 'python3'): boolean {
  const res = spawnSync(python, ['-c', 'import mujoco; print(mujoco.__version__)'], { encoding: 'utf8', timeout: 20_000 });
  return res.status === 0;
}

export function buildCoSimRequest(doc: ProjectDoc, catalog: PartLookup, opts: CoSimOptions = {}): CoSimRequest {
  const comps = Object.values(doc.components);
  const partOf = (c: (typeof comps)[number]) => catalog.get(c.partId);

  // Battery / power source (prefer explicit battery; fall back to USB-like defaults)
  const source = comps.find((c) => partOf(c)?.behavioral?.kind === 'power_source');
  const srcParams = (source ? partOf(source)?.behavioral?.params : undefined) ?? {};
  const vocV = typeof srcParams.vocV === 'number' ? (srcParams.vocV as number) : 5;
  const rintOhm = typeof srcParams.rintOhm === 'number' ? (srcParams.rintOhm as number) : 0.25;

  // Driver voltage drop
  const driver = comps.find((c) => partOf(c)?.behavioral?.kind === 'motor_driver');
  const driverParams = (driver ? partOf(driver)?.behavioral?.params : undefined) ?? {};
  const driverDropV = typeof driverParams.dropV === 'number' ? (driverParams.dropV as number) : 0;

  // Motors
  const motors = comps
    .filter((c) => partOf(c)?.behavioral?.kind === 'dc_motor')
    .map((c) => {
      const p = partOf(c)!.behavioral!.params;
      return {
        id: c.id,
        resistanceOhm: typeof p.resistanceOhm === 'number' ? (p.resistanceOhm as number) : 7.5,
        inductanceH: 0.001,
        nominalV: typeof p.nominalV === 'number' ? (p.nominalV as number) : 6,
        stallCurrentA: typeof p.stallCurrentA === 'number' ? (p.stallCurrentA as number) : 0.8,
      };
    });
  if (motors.length === 0) {
    motors.push({ id: 'motor', resistanceOhm: 7.5, inductanceH: 0.001, nominalV: 6, stallCurrentA: 0.8 });
  }

  // Base load: MCU idle + non-motor electronics typical currents
  let baseLoadA = 0;
  let capacitorUf = 0;
  for (const c of comps) {
    const part = partOf(c);
    const kind = part?.behavioral?.kind;
    if (!part || !kind) continue;
    if (kind === 'capacitor') {
      const uf = part.behavioral?.params.capacitanceUf;
      if (typeof uf === 'number') capacitorUf += uf;
      continue;
    }
    if (['power_source', 'dc_motor', 'pump', 'motor_driver', 'mechanical', 'resistor', 'mcu_board'].includes(kind)) continue;
    // Count modules powered from the board rail or a source
    baseLoadA += (part.electrical.typicalCurrentMa ?? 0) / 1000;
  }
  const board = comps.find((c) => !!partOf(c)?.electrical.boardRules);
  const idleMa = board ? Number(partOf(board)?.behavioral?.params.idleMa ?? 50) : 50;
  baseLoadA += idleMa / 1000;

  const nominalV = motors[0].nominalV;
  const driveVoltageV = Math.max(1, nominalV * 0.67); // typical running back-EMF at ~2/3 duty
  const durationS = opts.durationS ?? 1.0;
  const stallAtS = opts.stallAtS ?? durationS * 0.5;

  return {
    battery: { vocV, rintOhm },
    motors,
    driverDropV,
    baseLoadA: Math.round(baseLoadA * 10000) / 10000,
    capacitorUf,
    durationS,
    stallAtS,
    driveVoltageV,
    mechanical: {
      enabled: opts.mechanical !== false,
      wheelTorquePerAmp: opts.wheelTorquePerAmp ?? 0.095,
      wheelRadiusM: opts.wheelRadiusM ?? 0.0325,
      massKg: opts.massKg ?? 0.35,
      durationS: opts.durationS ?? 1.0,
      ...(opts.blockAfterS !== undefined ? { blockAfterS: opts.blockAfterS } : {}),
    },
  };
}

const MAX_COSIM_OUTPUT_BYTES = 32 * 1024 * 1024;

/** Run the Python worker without blocking the API server's event loop. */
export async function runCoSim(doc: ProjectDoc, catalog: PartLookup, opts: CoSimOptions = {}): Promise<CoSimResult> {
  const python = process.env.BREADBOX_PYTHON ?? 'python3';
  let script: string;
  try {
    script = coSimScriptPath();
  } catch (e) {
    return { ok: false, error: (e as Error).message, diagnostics: [] };
  }
  const req = buildCoSimRequest(doc, catalog, opts);
  const timeoutMs = opts.timeoutMs ?? 120_000;

  return new Promise<CoSimResult>((resolveResult) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let child: ReturnType<typeof spawn> | undefined;

    const finish = (result: CoSimResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolveResult(result);
    };
    const kill = () => {
      try {
        child?.kill('SIGKILL');
      } catch {
        /* process may already have exited */
      }
    };
    const fail = (error: string) => {
      kill();
      finish({ ok: false, error, diagnostics: [] });
    };

    try {
      child = spawn(python, [script], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      finish({ ok: false, error: `Co-sim worker failed to start: ${(e as Error).message}`, diagnostics: [] });
      return;
    }
    const { stdout: childStdout, stderr: childStderr, stdin: childStdin } = child;
    if (!childStdout || !childStderr || !childStdin) {
      fail('Co-sim worker failed to open stdio pipes');
      return;
    }

    const append = (chunk: Buffer | string, stream: 'stdout' | 'stderr') => {
      const text = String(chunk);
      if (stream === 'stdout') stdout += text;
      else stderr += text;
      if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > MAX_COSIM_OUTPUT_BYTES) {
        fail(`Co-sim worker exceeded the ${MAX_COSIM_OUTPUT_BYTES}-byte output limit`);
      }
    };
    childStdout.on('data', (chunk: Buffer | string) => append(chunk, 'stdout'));
    childStderr.on('data', (chunk: Buffer | string) => append(chunk, 'stderr'));
    child.on('error', (e) => finish({ ok: false, error: `Co-sim worker failed to start: ${e.message}`, diagnostics: [] }));
    childStdin.on('error', (e) => fail(`Co-sim worker input failed: ${e.message}`));
    child.on('close', (status) => {
      if (settled) return;
      if (status !== 0) {
        finish({ ok: false, error: `Co-sim worker exited with ${status}: ${stderr.slice(-400)}`, diagnostics: [] });
        return;
      }
      let parsed: any;
      try {
        parsed = JSON.parse(stdout);
      } catch (e) {
        finish({ ok: false, error: `Co-sim worker returned invalid JSON: ${(e as Error).message}`, diagnostics: [] });
        return;
      }
      const diagnostics: Diagnostic[] = (parsed.diagnostics ?? []).map((d: any) => ({
        code: d.code,
        severity: d.severity,
        title: d.title,
        message: d.message,
        ...(d.why ? { why: d.why } : {}),
        anchors: [],
        ...(d.data ? { data: d.data } : {}),
      }));
      finish({
        ok: !!parsed.ok,
        ...(parsed.error ? { error: parsed.error } : {}),
        electrical: parsed.electrical,
        mechanical: parsed.mechanical ?? null,
        diagnostics,
      });
    });

    if (timeoutMs > 0) {
      timer = setTimeout(() => fail(`Co-sim worker timed out after ${timeoutMs} ms`), timeoutMs);
    }
    childStdin.end(JSON.stringify(req));
  });
}
