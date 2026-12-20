import { GRAVITY_MS2 } from './environment.js';

export interface BrushlessMotorSpec {
  /** Motor velocity constant in RPM per volt (e.g. 920 KV, 2300 KV). */
  kvRpmPerV: number;
  /** Phase-to-phase (effective DC-equivalent) winding resistance in ohms. */
  resistanceOhm: number;
  /** No-load current in amps. */
  noLoadCurrentA: number;
  /** Optional continuous current rating in amps. */
  maxCurrentA?: number;
  /** Optional continuous electrical power rating in watts. */
  maxPowerW?: number;
}

export interface PropellerSpec {
  /** Propeller diameter in inches (e.g. 5, 10). */
  diameterIn: number;
  /** Propeller pitch in inches (e.g. 4.5). */
  pitchIn: number;
  /** Blade count (default 2). */
  blades?: number;
  /** Override static thrust coefficient Ct (dimensionless). */
  ct?: number;
  /** Override static power coefficient Cp (dimensionless). */
  cp?: number;
}

export interface EscSpec {
  /** Continuous rated current in amps. */
  maxCurrentA: number;
  /** Burst current rating in amps (defaults to 1.25× maxCurrentA). */
  burstCurrentA?: number;
  /** Effective MOSFET Rds(on) in ohms (default 0.008 Ω). */
  rdsOnOhm?: number;
  /** Switching loss factor as fraction of electrical power at partial throttle (default 0.015). */
  switchingLossFactor?: number;
  /** Thermal resistance from junction/MOSFET to ambient (°C/W, default 8.0). */
  thermalResistanceCPerW?: number;
  /** Max allowed ESC temperature in °C (default 100 °C). */
  maxTempC?: number;
}

export interface EscHeadroomResult {
  currentA: number;
  conductionLossW: number;
  switchingLossW: number;
  totalLossW: number;
  estimatedTempC: number;
  currentHeadroomA: number;
  currentHeadroomPct: number;
  thermalHeadroomC: number;
  overCurrent: boolean;
  overBurst: boolean;
  overTemp: boolean;
  status: 'ok' | 'warning' | 'overload' | 'overtemp';
}

export interface PropulsionInput {
  /** Bus supply voltage in volts. */
  supplyVoltageV: number;
  /** Throttle command in [0, 1]. */
  throttle: number;
  /** Air density in kg/m³ (default 1.225). */
  airDensityKgM3?: number;
  /** Axial freestream airspeed in m/s (default 0 = static). */
  airspeedMS?: number;
  /** Ambient temperature in °C (default 25). */
  ambientTempC?: number;
  /** Optional ESC spec for loss & headroom calculation. */
  esc?: EscSpec;
  /** Optional motor count (for total thrust-to-weight). */
  motorCount?: number;
  /** Optional vehicle mass in kg (for thrust-to-weight). */
  vehicleMassKg?: number;
}

export interface PropulsionResult {
  throttle: number;
  effectiveVoltageV: number;
  angularSpeedRadS: number;
  rpm: number;
  currentA: number;
  backEmfV: number;
  torqueNm: number;
  thrustN: number;
  thrustGrams: number;
  mechanicalPowerW: number;
  copperLossW: number;
  noLoadLossW: number;
  electricalPowerW: number;
  efficiency: number;
  thrustPerWattG: number;
  ktNmPerA: number;
  ct: number;
  cp: number;
  advanceRatio: number;
  overCurrent: boolean;
  overPower: boolean;
  thrustToWeight?: number;
  esc?: EscHeadroomResult;
}

export interface HoverResult {
  hoverThrottle: number;
  canHover: boolean;
  maxThrustToWeight: number;
  perMotor: PropulsionResult;
  totalThrustN: number;
  totalCurrentA: number;
  totalPowerW: number;
}

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Estimate static Ct and Cp from prop pitch/diameter ratio and blade count. */
export function estimatePropCoefficients(prop: PropellerSpec): { ct: number; cp: number; diameterM: number } {
  const diameterIn = clampFinite(prop.diameterIn, 5, 0.5, 100);
  const pitchIn = clampFinite(prop.pitchIn, diameterIn * 0.5, 0.2, 100);
  const blades = Math.round(clampFinite(prop.blades, 2, 1, 8));
  const diameterM = diameterIn * 0.0254;
  const pd = pitchIn / diameterIn;
  const bladeScale = Math.pow(blades / 2, 0.65);

  const defaultCt = clampFinite((0.045 + 0.085 * pd) * bladeScale, 0.09, 0.02, 0.45);
  const defaultCp = clampFinite((0.015 + 0.065 * pd * pd) * bladeScale, 0.04, 0.005, 0.4);

  const ct = prop.ct !== undefined ? clampFinite(prop.ct, defaultCt, 0.005, 1.0) : defaultCt;
  const cp = prop.cp !== undefined ? clampFinite(prop.cp, defaultCp, 0.001, 1.0) : defaultCp;
  return { ct, cp, diameterM };
}

/** Evaluate ESC conduction/switching losses, steady-state temperature, and headroom. */
export function evaluateEscHeadroom(
  esc: EscSpec,
  currentA: number,
  throttle: number,
  ambientTempC = 25,
): EscHeadroomResult {
  const i = Math.max(0, clampFinite(currentA, 0, 0, 1000));
  const d = clampFinite(throttle, 0, 0, 1);
  const tAmb = clampFinite(ambientTempC, 25, -60, 120);

  const maxI = clampFinite(esc.maxCurrentA, 30, 0.1, 1000);
  const burstI = clampFinite(esc.burstCurrentA, maxI * 1.25, maxI, 2000);
  const rds = clampFinite(esc.rdsOnOhm, 0.008, 0.0001, 1.0);
  const swFactor = clampFinite(esc.switchingLossFactor, 0.015, 0, 0.2);
  const rTh = clampFinite(esc.thermalResistanceCPerW, 8.0, 0.1, 100);
  const maxTempC = clampFinite(esc.maxTempC, 100, 30, 200);

  // Conduction loss scales with duty*I^2; switching loss peaks around 50% duty
  const conductionLossW = i * i * rds * (0.25 + 0.75 * d);
  const switchingLossW = i * swFactor * (4 * d * (1 - d)) * 5;
  const totalLossW = conductionLossW + switchingLossW;
  const estimatedTempC = tAmb + totalLossW * rTh;

  const currentHeadroomA = maxI - i;
  const currentHeadroomPct = (currentHeadroomA / maxI) * 100;
  const thermalHeadroomC = maxTempC - estimatedTempC;
  const overCurrent = i > maxI;
  const overBurst = i > burstI;
  const overTemp = estimatedTempC >= maxTempC;

  let status: EscHeadroomResult['status'] = 'ok';
  if (overTemp) status = 'overtemp';
  else if (overCurrent || overBurst) status = 'overload';
  else if (currentHeadroomPct < 20 || thermalHeadroomC < 15) status = 'warning';

  return {
    currentA: i,
    conductionLossW,
    switchingLossW,
    totalLossW,
    estimatedTempC,
    currentHeadroomA,
    currentHeadroomPct,
    thermalHeadroomC,
    overCurrent,
    overBurst,
    overTemp,
    status,
  };
}

/**
 * Solve steady-state brushless motor + propeller operating point.
 *
 * Balances motor electromagnetic torque against quadratic aerodynamic propeller drag:
 *   `Kt * ((V - Ke*omega)/R - I0) = kq * omega^2`
 * guaranteeing `P_elec = P_copper + P_no_load + P_mech` when `I >= I0`.
 */
export function solvePropulsion(
  motor: BrushlessMotorSpec,
  prop: PropellerSpec,
  input: PropulsionInput,
): PropulsionResult {
  const kv = clampFinite(motor.kvRpmPerV, 1000, 10, 50_000);
  const r = clampFinite(motor.resistanceOhm, 0.1, 0.001, 100);
  const i0 = clampFinite(motor.noLoadCurrentA, 0.5, 0, 50);
  const maxCurrentA = motor.maxCurrentA !== undefined ? clampFinite(motor.maxCurrentA, 1000, 0.01, 2000) : undefined;
  const maxPowerW = motor.maxPowerW !== undefined ? clampFinite(motor.maxPowerW, 100_000, 0.1, 500_000) : undefined;

  const vSupply = clampFinite(input.supplyVoltageV, 11.1, 0, 200);
  const throttle = clampFinite(input.throttle, 0, 0, 1);
  const rho = clampFinite(input.airDensityKgM3, 1.225, 0.05, 2.5);
  const airspeed = clampFinite(input.airspeedMS, 0, 0, 200);
  const vEff = vSupply * throttle;

  const { ct: ct0, cp: cp0, diameterM } = estimatePropCoefficients(prop);
  // SI motor constants: Ke = Kt = 60 / (2 * pi * KV)
  const kt = 60 / (2 * Math.PI * kv);
  const ke = kt;

  // Prop drag constant in rad/s units: Q = kq * omega^2
  // Since P = cp * rho * n^3 * D^5 and n = omega / (2*pi), Q = P / omega = cp * rho * D^5 / (2*pi)^3 * omega^2
  const twoPi = 2 * Math.PI;
  const kq = (cp0 * rho * Math.pow(diameterM, 5)) / Math.pow(twoPi, 3);

  // Solve kq * omega^2 + (kt*ke/R) * omega - kt * (V/R - I0) = 0
  const maxDriveCurrent = vEff / r - i0;
  let omega = 0;
  if (vEff > 0 && maxDriveCurrent > 0) {
    const a = kq;
    const b = (kt * ke) / r;
    const c = -kt * maxDriveCurrent;
    if (a > 1e-18) {
      const disc = Math.max(0, b * b - 4 * a * c);
      omega = Math.max(0, (-b + Math.sqrt(disc)) / (2 * a));
    } else {
      omega = Math.max(0, -c / b);
    }
  }

  const backEmfV = ke * omega;
  const currentA = vEff > 0 ? Math.max(0, (vEff - backEmfV) / r) : 0;
  const torqueNm = Math.max(0, kt * (currentA - i0));
  const nRevS = omega / twoPi;
  const rpm = nRevS * 60;

  // Advance ratio roll-off for forward flight / axial inflow
  const pitchM = clampFinite(prop.pitchIn, prop.diameterIn * 0.5, 0.2, 100) * 0.0254;
  const jMax = Math.max(0.4, (pitchM / diameterM) * 1.15);
  const advanceRatio = nRevS > 1e-3 ? clampFinite(airspeed / (nRevS * diameterM), 0, 0, 10) : 0;
  const ctEff = ct0 * Math.max(0, 1 - advanceRatio / jMax);

  const thrustN = Math.max(0, ctEff * rho * nRevS * nRevS * Math.pow(diameterM, 4));
  const thrustGrams = (thrustN / GRAVITY_MS2) * 1000;

  const mechanicalPowerW = torqueNm * omega;
  const electricalPowerW = vEff * currentA;
  const copperLossW = currentA * currentA * r;
  // No-load loss accounts for iron/friction loss: backEmf * min(I, I0)
  const noLoadLossW = backEmfV * Math.min(currentA, i0);
  const efficiency = electricalPowerW > 1e-9 ? clampFinite(mechanicalPowerW / electricalPowerW, 0, 0, 1) : 0;
  const thrustPerWattG = electricalPowerW > 1e-9 ? thrustGrams / electricalPowerW : 0;

  const overCurrent = maxCurrentA !== undefined && currentA > maxCurrentA;
  const overPower = maxPowerW !== undefined && electricalPowerW > maxPowerW;

  const motorCount = input.motorCount !== undefined ? Math.max(1, Math.round(clampFinite(input.motorCount, 1, 1, 32))) : 1;
  const thrustToWeight =
    input.vehicleMassKg !== undefined && Number.isFinite(input.vehicleMassKg) && input.vehicleMassKg > 0
      ? (thrustN * motorCount) / (input.vehicleMassKg * GRAVITY_MS2)
      : undefined;

  const esc = input.esc ? evaluateEscHeadroom(input.esc, currentA, throttle, input.ambientTempC) : undefined;

  return {
    throttle,
    effectiveVoltageV: vEff,
    angularSpeedRadS: omega,
    rpm,
    currentA,
    backEmfV,
    torqueNm,
    thrustN,
    thrustGrams,
    mechanicalPowerW,
    copperLossW,
    noLoadLossW,
    electricalPowerW,
    efficiency,
    thrustPerWattG,
    ktNmPerA: kt,
    ct: ctEff,
    cp: cp0,
    advanceRatio,
    overCurrent,
    overPower,
    ...(thrustToWeight !== undefined ? { thrustToWeight } : {}),
    ...(esc ? { esc } : {}),
  };
}

/**
 * Solve the hover throttle and power point for a multirotor vehicle via bisection.
 */
export function solveMultiRotorHover(
  motor: BrushlessMotorSpec,
  prop: PropellerSpec,
  vehicleMassKg: number,
  motorCount: number,
  supplyVoltageV: number,
  opts: { airDensityKgM3?: number; ambientTempC?: number; esc?: EscSpec } = {},
): HoverResult {
  const massKg = clampFinite(vehicleMassKg, 1, 0.01, 1000);
  const count = Math.max(1, Math.round(clampFinite(motorCount, 4, 1, 32)));
  const requiredPerMotorN = (massKg * GRAVITY_MS2) / count;

  const full = solvePropulsion(motor, prop, {
    supplyVoltageV,
    throttle: 1,
    airDensityKgM3: opts.airDensityKgM3,
    ambientTempC: opts.ambientTempC,
    esc: opts.esc,
    motorCount: count,
    vehicleMassKg: massKg,
  });
  const maxThrustToWeight = (full.thrustN * count) / (massKg * GRAVITY_MS2);

  if (full.thrustN < requiredPerMotorN) {
    return {
      hoverThrottle: 1,
      canHover: false,
      maxThrustToWeight,
      perMotor: full,
      totalThrustN: full.thrustN * count,
      totalCurrentA: full.currentA * count,
      totalPowerW: full.electricalPowerW * count,
    };
  }

  let lo = 0;
  let hi = 1;
  let best = full;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) * 0.5;
    const candidate = solvePropulsion(motor, prop, {
      supplyVoltageV,
      throttle: mid,
      airDensityKgM3: opts.airDensityKgM3,
      ambientTempC: opts.ambientTempC,
      esc: opts.esc,
      motorCount: count,
      vehicleMassKg: massKg,
    });
    best = candidate;
    if (candidate.thrustN >= requiredPerMotorN) hi = mid;
    else lo = mid;
  }

  return {
    hoverThrottle: hi,
    canHover: true,
    maxThrustToWeight,
    perMotor: best,
    totalThrustN: best.thrustN * count,
    totalCurrentA: best.currentA * count,
    totalPowerW: best.electricalPowerW * count,
  };
}
