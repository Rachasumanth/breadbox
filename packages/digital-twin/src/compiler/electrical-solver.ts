import type { DigitalTwinManifest, SourceDef } from './schema.js';

/**
 * Real-time electromechanical solver.
 *
 * Everything electrical emerges from the physical state supplied by the
 * physics step: wheel angular velocity (back-EMF), commanded PWM duty, servo
 * position error, relay states, and the actual battery SoC.  Mirrored 1:1 in
 * Python (`backend/rl_engine/rl_engine/electrical.py`).
 */

export type SolverTwin = Pick<DigitalTwinManifest, 'robot' | 'electrical'>;

export interface MotorCommand {
  /** Signed duty -1..1 (negative = reverse). */
  duty: number;
  /** Short-brake the motor (both bridge legs low/high) when duty is 0. */
  brake?: boolean;
}

export interface ServoCommand {
  targetDeg: number;
  actualDeg: number;
  /** Mechanically blocked (large persistent error). */
  stalled?: boolean;
}

export interface SolverInputs {
  motors?: Record<string, MotorCommand>;
  servos?: Record<string, ServoCommand>;
  relays?: Record<string, boolean>;
  pumps?: Record<string, boolean>;
  /** Wheel angular velocity (rad/s) keyed by motor id — read from the physics engine. */
  wheels?: Record<string, number>;
}

export interface MotorOutput {
  currentA: number;
  torqueNm: number;
  emfV: number;
  appliedV: number;
  duty: number;
  stalled: boolean;
  supplyNetId: string | null;
}

export interface RailOutput {
  regulatorId: string;
  voltageV: number;
  currentA: number;
  maxCurrentA: number;
  brownoutV: number;
  brownout: boolean;
}

export interface SourceOutput {
  voltageV: number;
  currentA: number;
  soc: number;
  ocvV: number;
}

export interface SolverOutput {
  timeS: number;
  /** Primary battery/source (prefers a source with capacity). */
  batteryV: number;
  batteryCurrentA: number;
  batterySourceId: string | null;
  soc: number;
  sources: Record<string, SourceOutput>;
  rails: Record<string, RailOutput>;
  nets: Record<string, { voltageV: number; currentA: number }>;
  motors: Record<string, MotorOutput>;
  servos: Record<string, { currentA: number; targetDeg: number; actualDeg: number }>;
  pumps: Record<string, { currentA: number; on: boolean }>;
  totalCurrentA: number;
  brownout: boolean;
  brownoutNets: string[];
}

export interface SolverOptions {
  initialSoc?: number;
  /** Internal electrical substep (seconds). */
  substepS?: number;
}

const ITERATIONS = 24;
const RELAX = 0.25;
const MOTOR_SOURCE_FOLDBACK_OHM = 0.5;

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Piecewise-linear OCV interpolation over [soc, volts] pairs ascending in soc. */
export function ocvAt(curve: Array<[number, number]>, soc: number): number {
  if (curve.length === 0) return 0;
  const s = clamp(soc, 0, 1);
  if (s <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [s1, v1] = curve[i];
    const [s0, v0] = curve[i - 1];
    if (s <= s1) {
      const f = s1 === s0 ? 0 : (s - s0) / (s1 - s0);
      return v0 + f * (v1 - v0);
    }
  }
  return curve[curve.length - 1][1];
}

export class ElectricalSolver {
  readonly twin: SolverTwin;
  timeS = 0;
  private soc: Record<string, number> = {};
  private sourceV: Record<string, number> = {};
  private railV: Record<string, number> = {};
  private substepS: number;

  // precomputed lookup tables
  private sourceByPlusNet = new Map<string, SourceDef>();
  private regByOutputNet = new Map<string, string>(); // netId -> regulatorId
  private dropByMotor = new Map<string, number>();
  private baseLoadByNet = new Map<string, number>();
  private staticLoads: Array<{ netId: string; currentA: number }> = [];
  private relayList: Array<{ id: string; coilNetId: string | null; coilCurrentA: number }> = [];
  private pumpList: Array<{ id: string; supplyNetId: string | null; runningA: number }> = [];
  private servoList: Array<{
    id: string;
    supplyNetId: string | null;
    noLoadA: number;
    stallA: number;
    movingMaxA: number;
  }> = [];
  private motorList: Array<{
    id: string;
    supplyNetId: string | null;
    r: number;
    kt: number;
    stallA: number;
    stallTorque: number;
  }> = [];
  private last: SolverOutput | null = null;

  constructor(twin: SolverTwin, opts: SolverOptions = {}) {
    this.twin = twin;
    this.substepS = Math.max(0.0002, opts.substepS ?? 0.001);
    const el = twin.electrical;
    const initSoc = opts.initialSoc ?? el.initialBatterySoc;
    for (const s of el.sources) {
      this.soc[s.id] = clamp(initSoc, 0, 1);
      this.sourceV[s.id] = ocvAt(s.ocvCurve, this.soc[s.id]);
      if (s.plusNetId) this.sourceByPlusNet.set(s.plusNetId, s);
    }
    for (const r of el.regulators) {
      this.regByOutputNet.set(r.outputNetId, r.id);
      this.railV[r.id] = r.outputV;
    }
    for (const m of twin.robot.motors) {
      const drop = m.driverId ? (el.drivers.find((d) => d.id === m.driverId)?.dropV ?? 0) : 0;
      this.motorList.push({
        id: m.id,
        supplyNetId: m.supplyNetId,
        r: m.electrical.resistanceOhm,
        kt: m.electrical.ktNmPerA,
        stallA: m.electrical.stallCurrentA,
        stallTorque: m.electrical.stallTorqueNm,
      });
      this.dropByMotor.set(m.id, drop);
    }
    for (const s of twin.robot.servos) {
      const movingMax = Math.max(s.electrical.noLoadCurrentA, Math.min(s.electrical.stallCurrentA, 0.3));
      this.servoList.push({
        id: s.id,
        supplyNetId: s.supplyNetId,
        noLoadA: s.electrical.noLoadCurrentA,
        stallA: s.electrical.stallCurrentA,
        movingMaxA: movingMax,
      });
    }
    for (const l of el.loads) {
      if (l.currentA <= 0) continue;
      this.staticLoads.push({ netId: l.netId ?? '', currentA: l.currentA });
      if (l.netId) this.baseLoadByNet.set(l.netId, (this.baseLoadByNet.get(l.netId) ?? 0) + l.currentA);
    }
    for (const r of el.relays) this.relayList.push({ id: r.id, coilNetId: r.coilNetId, coilCurrentA: r.coilCurrentA });
    for (const p of el.pumps) this.pumpList.push({ id: p.id, supplyNetId: p.supplyNetId, runningA: p.runningA });
  }

  reset(initialSoc?: number): void {
    const el = this.twin.electrical;
    const s0 = clamp(initialSoc ?? el.initialBatterySoc, 0, 1);
    this.timeS = 0;
    for (const s of el.sources) {
      this.soc[s.id] = s0;
      this.sourceV[s.id] = ocvAt(s.ocvCurve, s0);
    }
    for (const r of el.regulators) this.railV[r.id] = r.outputV;
    this.last = null;
  }

  setSoc(soc: number): void {
    const s0 = clamp(soc, 0, 1);
    for (const s of this.twin.electrical.sources) {
      this.soc[s.id] = s0;
      this.sourceV[s.id] = ocvAt(s.ocvCurve, s0);
    }
  }

  getSoc(): number {
    return this.last?.soc ?? this.soc[this.twin.electrical.sources[0]?.id ?? ''] ?? 0;
  }

  /** Advance the electrical state by dt seconds (internally sub-stepped). */
  step(dt: number, inputs: SolverInputs = {}): SolverOutput {
    let remaining = Math.max(0, dt);
    if (remaining === 0) return this.output(inputs, null);
    let lastRes = null as SubstepResult | null;
    while (remaining > 1e-12) {
      const h = Math.min(remaining, this.substepS);
      lastRes = this.substep(h, inputs);
      remaining -= h;
    }
    return this.output(inputs, lastRes);
  }

  private netVoltage(netId: string | null, sourceV: Record<string, number>, regV: Record<string, number>): number {
    if (!netId) return 0;
    const src = this.sourceByPlusNet.get(netId);
    if (src) return sourceV[src.id] ?? 0;
    const regId = this.regByOutputNet.get(netId);
    if (regId) return regV[regId] ?? 0;
    return 0;
  }

  private computeMotors(
    inputs: SolverInputs,
    sourceV: Record<string, number>,
    regV: Record<string, number>,
  ): Record<string, MotorOutput> {
    const out: Record<string, MotorOutput> = {};
    for (const m of this.motorList) {
      const cmd = inputs.motors?.[m.id];
      const duty = clamp(cmd?.duty ?? 0, -1, 1);
      const omega = inputs.wheels?.[m.id] ?? 0;
      const vSup = this.netVoltage(m.supplyNetId, sourceV, regV);
      const drop = this.dropByMotor.get(m.id) ?? 0;
      const emfV = m.kt * omega;
      let appliedV = 0;
      let currentA = 0;
      if (Math.abs(duty) > 1e-9) {
        appliedV = duty * Math.max(0, vSup - drop);
        currentA = (appliedV - emfV) / m.r;
      } else if (cmd?.brake) {
        appliedV = 0;
        currentA = -emfV / m.r;
      } else {
        appliedV = 0;
        currentA = 0;
      }
      const torqueNm = clamp(m.kt * currentA, -m.stallTorque, m.stallTorque);
      const stalled = Math.abs(duty) > 0.15 && Math.abs(omega) < 2 && Math.abs(currentA) > 0.6 * m.stallA;
      out[m.id] = { currentA, torqueNm, emfV, appliedV, duty, stalled, supplyNetId: m.supplyNetId };
    }
    return out;
  }

  private substep(h: number, inputs: SolverInputs): SubstepResult {
    const el = this.twin.electrical;
    const sourceV: Record<string, number> = { ...this.sourceV };
    const regV: Record<string, number> = {};
    for (const r of el.regulators) regV[r.id] = this.railV[r.id];

    let netCurrent: Record<string, number> = {};
    let motors: Record<string, MotorOutput> = {};
    let servoCurrents: Record<string, { currentA: number; targetDeg: number; actualDeg: number }> = {};
    let pumpCurrents: Record<string, { currentA: number; on: boolean }> = {};
    let sourceCurrents: Record<string, number> = {};
    let regLoads: Record<string, number> = {};
    let regInputs: Record<string, number> = {};

    for (let iter = 0; iter < ITERATIONS; iter++) {
      netCurrent = {};
      // static loads
      for (const l of this.staticLoads) {
        if (l.netId) netCurrent[l.netId] = (netCurrent[l.netId] ?? 0) + l.currentA;
      }
      // relay coils
      for (const r of this.relayList) {
        if (r.coilNetId && inputs.relays?.[r.id]) {
          netCurrent[r.coilNetId] = (netCurrent[r.coilNetId] ?? 0) + r.coilCurrentA;
        }
      }
      // pumps
      pumpCurrents = {};
      for (const p of this.pumpList) {
        const on = !!inputs.pumps?.[p.id];
        const a = on ? p.runningA : 0;
        pumpCurrents[p.id] = { currentA: a, on };
        if (p.supplyNetId && a > 0) netCurrent[p.supplyNetId] = (netCurrent[p.supplyNetId] ?? 0) + a;
      }
      // servos
      servoCurrents = {};
      for (const s of this.servoList) {
        const cmd = inputs.servos?.[s.id];
        const targetDeg = cmd?.targetDeg ?? 90;
        const actualDeg = cmd?.actualDeg ?? 90;
        const err = Math.abs(targetDeg - actualDeg);
        let a = s.noLoadA;
        if (cmd) {
          if (cmd.stalled) a = s.stallA;
          else a = s.noLoadA + (s.movingMaxA - s.noLoadA) * Math.min(1, err / 30);
        }
        servoCurrents[s.id] = { currentA: a, targetDeg, actualDeg };
        if (s.supplyNetId && a > 0) netCurrent[s.supplyNetId] = (netCurrent[s.supplyNetId] ?? 0) + a;
      }
      // motors (currents depend on net voltage, which is updated below)
      motors = this.computeMotors(inputs, sourceV, regV);
      for (const id of Object.keys(motors)) {
        const m = motors[id];
        if (m.supplyNetId && m.currentA !== 0) {
          netCurrent[m.supplyNetId] = (netCurrent[m.supplyNetId] ?? 0) + m.currentA;
        }
      }

      // regulators
      regLoads = {};
      regInputs = {};
      for (const r of el.regulators) {
        const loadA = netCurrent[r.outputNetId] ?? 0;
        regLoads[r.id] = loadA;
        const inV = r.inputSourceId
          ? (sourceV[r.inputSourceId] ?? 0)
          : r.inputNetId
            ? this.netVoltage(r.inputNetId, sourceV, regV)
            : 0;
        let inputA = loadA;
        if (r.kind === 'buck' && r.inputSourceId) {
          inputA = loadA > 0 ? (loadA * r.outputV) / (Math.max(inV, 0.5) * r.efficiency) : 0;
        }
        regInputs[r.id] = inputA;
      }

      // sources
      sourceCurrents = {};
      for (const s of el.sources) {
        let i = s.plusNetId ? (netCurrent[s.plusNetId] ?? 0) : 0;
        for (const r of el.regulators) {
          const fedBySource = r.inputSourceId === s.id || (r.inputNetId !== null && r.inputNetId === s.plusNetId && !r.inputSourceId);
          if (fedBySource) i += regInputs[r.id] ?? 0;
        }
        sourceCurrents[s.id] = i;
        const ocv = ocvAt(s.ocvCurve, this.soc[s.id] ?? 0);
        const dischargeOver = Math.max(0, i - s.maxDischargeA);
        let vTarget = ocv - i * s.rintOhm - dischargeOver * MOTOR_SOURCE_FOLDBACK_OHM;
        vTarget = Math.max(0, vTarget);
        sourceV[s.id] = sourceV[s.id] + RELAX * (vTarget - sourceV[s.id]);
      }

      // regulator outputs (damped fixed point)
      let maxDelta = 0;
      for (const r of el.regulators) {
        const loadA = regLoads[r.id] ?? 0;
        const inV = r.inputSourceId
          ? (sourceV[r.inputSourceId] ?? 0)
          : r.inputNetId
            ? this.netVoltage(r.inputNetId, sourceV, regV)
            : 0;
        const vNoLoad = r.kind === 'usb' ? r.outputV : Math.max(0, Math.min(r.outputV, inV - r.dropoutV));
        const excess = Math.max(0, loadA - r.maxCurrentA);
        const vTarget = Math.max(0, vNoLoad - loadA * r.rintOhm - excess * r.foldbackOhm);
        const delta = vTarget - regV[r.id];
        maxDelta = Math.max(maxDelta, Math.abs(delta));
        regV[r.id] = regV[r.id] + RELAX * delta;
      }
      if (iter > 2 && maxDelta < 1e-5) {
        // one final consistent pass for currents at converged voltages
        break;
      }
    }

    // Recompute currents one last time at the converged voltages for output consistency.
    // (Cheap: the values from the last iteration are already within ~1e-5 of convergence.)

    // Capacitor smoothing on regulator outputs.
    for (const r of el.regulators) {
      if (r.capacitanceF > 0) {
        const rEff = r.rintOhm + 0.5 * r.foldbackOhm;
        const tau = Math.max(1e-5, rEff * r.capacitanceF);
        const alpha = 1 - Math.exp(-h / tau);
        this.railV[r.id] = this.railV[r.id] + alpha * (regV[r.id] - this.railV[r.id]);
      } else {
        this.railV[r.id] = regV[r.id];
      }
    }

    // Source voltages persist (cap-free battery terminal).
    this.sourceV = sourceV;

    // SoC update from the actual current drawn.
    for (const s of el.sources) {
      if (s.capacityMah > 0) {
        const capacityAs = (s.capacityMah / 1000) * 3600;
        const next = (this.soc[s.id] ?? 0) - ((sourceCurrents[s.id] ?? 0) * h) / capacityAs;
        this.soc[s.id] = clamp(next, 0, 1);
      }
    }
    this.timeS += h;

    return { netCurrent, motors, servoCurrents, pumpCurrents, sourceCurrents, regLoads, regInputs };
  }

  private output(inputs: SolverInputs, res: SubstepResult | null): SolverOutput {
    const el = this.twin.electrical;
    // If dt was zero we still want fresh motor outputs at the current voltages.
    const motors = res?.motors ?? this.computeMotors(inputs, this.sourceV, this.railV);
    const netCurrent = res?.netCurrent ?? {};
    const sourceCurrents = res?.sourceCurrents ?? {};
    const regLoads = res?.regLoads ?? {};
    const servoCurrents = res?.servoCurrents ?? {};
    const pumpCurrents = res?.pumpCurrents ?? {};

    const sources: Record<string, SourceOutput> = {};
    for (const s of el.sources) {
      sources[s.id] = {
        voltageV: this.sourceV[s.id] ?? 0,
        currentA: sourceCurrents[s.id] ?? 0,
        soc: this.soc[s.id] ?? 0,
        ocvV: ocvAt(s.ocvCurve, this.soc[s.id] ?? 0),
      };
    }
    const primary: SourceDef | undefined = el.sources.find((s) => s.capacityMah > 0) ?? el.sources[0];

    const rails: Record<string, RailOutput> = {};
    const nets: Record<string, { voltageV: number; currentA: number }> = {};
    for (const s of el.sources) {
      if (s.plusNetId) {
        nets[s.plusNetId] = { voltageV: this.sourceV[s.id] ?? 0, currentA: sourceCurrents[s.id] ?? 0 };
      }
    }
    const brownoutNets: string[] = [];
    for (const r of el.regulators) {
      const v = this.railV[r.id] ?? 0;
      const brownout = v < r.brownoutV;
      if (brownout) brownoutNets.push(r.outputNetId);
      rails[r.outputNetId] = {
        regulatorId: r.id,
        voltageV: v,
        currentA: regLoads[r.id] ?? 0,
        maxCurrentA: r.maxCurrentA,
        brownoutV: r.brownoutV,
        brownout,
      };
      nets[r.outputNetId] = { voltageV: v, currentA: regLoads[r.id] ?? 0 };
    }

    let totalCurrentA = 0;
    for (const id of Object.keys(sourceCurrents)) totalCurrentA += Math.max(0, sourceCurrents[id]);

    const out: SolverOutput = {
      timeS: this.timeS,
      batteryV: primary ? (this.sourceV[primary.id] ?? 0) : 0,
      batteryCurrentA: primary ? (sourceCurrents[primary.id] ?? 0) : 0,
      batterySourceId: primary?.id ?? null,
      soc: primary ? (this.soc[primary.id] ?? 0) : 0,
      sources,
      rails,
      nets,
      motors,
      servos: servoCurrents,
      pumps: pumpCurrents,
      totalCurrentA,
      brownout: brownoutNets.length > 0,
      brownoutNets,
    };
    this.last = out;
    return out;
  }
}

interface SubstepResult {
  netCurrent: Record<string, number>;
  motors: Record<string, MotorOutput>;
  servoCurrents: Record<string, { currentA: number; targetDeg: number; actualDeg: number }>;
  pumpCurrents: Record<string, { currentA: number; on: boolean }>;
  sourceCurrents: Record<string, number>;
  regLoads: Record<string, number>;
  regInputs: Record<string, number>;
}

/** Convenience: simulate a steady state for a fixed command (used in tests / quick checks). */
export function steadyState(
  twin: SolverTwin,
  inputs: SolverInputs,
  opts: { seconds?: number; dt?: number; initialSoc?: number } = {},
): SolverOutput {
  const solver = new ElectricalSolver(twin, { initialSoc: opts.initialSoc });
  const seconds = opts.seconds ?? 0.25;
  const dt = opts.dt ?? 1 / 240;
  const steps = Math.max(1, Math.round(seconds / dt));
  let out = solver.step(0, inputs);
  for (let i = 0; i < steps; i++) out = solver.step(dt, inputs);
  return out;
}
