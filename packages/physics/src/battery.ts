export type BatteryChemistry = 'lipo' | 'liion' | 'nimh' | 'lead_acid' | 'alkaline';

export interface BatteryPackSpec {
  chemistry: BatteryChemistry;
  /** Number of cells in series (e.g. 2 for 2S LiPo, 6 for 12V lead-acid). */
  seriesCells: number;
  /** Number of cells/strings in parallel (default 1). */
  parallelStrings?: number;
  /** Nominal capacity per string in Ah (or total pack Ah if parallelStrings omitted). */
  capacityAh: number;
  /** Single-cell internal resistance at 25 °C, 50% SoC in ohms. */
  cellRintOhm?: number;
  /** Peukert exponent override (chemistry default if omitted). */
  peukertK?: number;
  /** Peukert rating period in hours (default 1 for LiPo/Li-ion, 20 for lead-acid). */
  nominalRateHours?: number;
  /** Minimum per-cell cutoff voltage (V). */
  cutoffCellV?: number;
  /** Max allowed pack temperature in °C before shutdown. */
  maxTempC?: number;
}

export interface WireSpec {
  /** American Wire Gauge (even 6..30 supported). */
  awg: number;
  /** One-way run length in meters (multiplied by 2 for round trip unless `isRoundTrip` is true). */
  lengthM: number;
  /** If true, `lengthM` is already the total round-trip conductor length. */
  isRoundTrip?: boolean;
  /** Conductor temperature in °C (default 20 °C). */
  tempC?: number;
  /** Optional supply voltage to compute percentage drop. */
  sourceVoltageV?: number;
}

export interface WireDropResult {
  awg: number;
  totalLengthM: number;
  resistanceOhmPerM: number;
  resistanceOhm: number;
  voltageDropV: number;
  powerLossW: number;
  dropPercent?: number;
}

export interface BatteryThermalSpec {
  /** Thermal resistance from pack core to ambient (°C/W, default 2.5). */
  thermalResistanceCPerW?: number;
  /** Lumped thermal capacitance (J/°C, default 180). */
  thermalCapacitanceJPerC?: number;
  /** Shutdown temperature threshold (°C, default 60). */
  maxTempC?: number;
  /** Warning temperature threshold (°C, default 50). */
  warnTempC?: number;
}

export interface BatteryThermalResult {
  tempC: number;
  ambientTempC: number;
  riseC: number;
  steadyStateTempC: number;
  timeConstantS: number;
  shutdownMarginC: number;
  isShutdown: boolean;
  status: 'ok' | 'warm' | 'warning' | 'shutdown';
}

export interface BatteryLoadPoint {
  soc: number;
  ocvCellV: number;
  ocvPackV: number;
  internalResistanceOhm: number;
  sagV: number;
  wireDropV: number;
  terminalVoltageV: number;
  loadVoltageV: number;
  currentA: number;
  effectiveCurrentA: number;
  cRate: number;
  deliveredPowerW: number;
  internalLossW: number;
  wireLossW: number;
  totalLossW: number;
  belowCutoff: boolean;
}

export interface DischargeSample {
  tS: number;
  soc: number;
  ocvPackV: number;
  terminalVoltageV: number;
  loadVoltageV: number;
  currentA: number;
  tempC: number;
  shutdownMarginC: number;
  belowCutoff: boolean;
}

export interface DischargeSimulationResult {
  samples: DischargeSample[];
  finalSoc: number;
  finalTempC: number;
  minVoltageV: number;
  maxTempC: number;
  energyDeliveredWh: number;
  energyLostWh: number;
  hitCutoff: boolean;
  hitThermalShutdown: boolean;
  runtimeS: number;
}

const COPPER_TEMP_COEFF_PER_C = 0.00393;

/** Standard annealed copper wire DC resistance at 20 °C (Ω/m) keyed by AWG gauge. */
export const AWG_RESISTANCE_OHM_PER_M_20C: Record<number, number> = {
  6: 0.001296,
  8: 0.002061,
  10: 0.003277,
  12: 0.005211,
  14: 0.008286,
  16: 0.01317,
  18: 0.02095,
  20: 0.03331,
  22: 0.05296,
  24: 0.08422,
  26: 0.1339,
  28: 0.2129,
  30: 0.3386,
};

interface ChemistryDefaults {
  curve: Array<[number, number]>; // [soc, cellV], strictly non-decreasing
  cellRintOhm: number;
  peukertK: number;
  nominalRateHours: number;
  cutoffCellV: number;
  maxTempC: number;
}

const CHEMISTRY_DEFAULTS: Record<BatteryChemistry, ChemistryDefaults> = {
  lipo: {
    curve: [
      [0.0, 3.0],
      [0.05, 3.55],
      [0.2, 3.7],
      [0.4, 3.78],
      [0.6, 3.85],
      [0.8, 3.98],
      [0.92, 4.1],
      [1.0, 4.2],
    ],
    cellRintOhm: 0.02,
    peukertK: 1.05,
    nominalRateHours: 1,
    cutoffCellV: 3.2,
    maxTempC: 60,
  },
  liion: {
    curve: [
      [0.0, 2.8],
      [0.05, 3.3],
      [0.2, 3.55],
      [0.4, 3.68],
      [0.6, 3.8],
      [0.8, 3.95],
      [0.92, 4.1],
      [1.0, 4.2],
    ],
    cellRintOhm: 0.045,
    peukertK: 1.06,
    nominalRateHours: 5,
    cutoffCellV: 3.0,
    maxTempC: 60,
  },
  nimh: {
    curve: [
      [0.0, 0.9],
      [0.05, 1.12],
      [0.2, 1.2],
      [0.4, 1.23],
      [0.6, 1.26],
      [0.8, 1.3],
      [0.95, 1.36],
      [1.0, 1.42],
    ],
    cellRintOhm: 0.035,
    peukertK: 1.1,
    nominalRateHours: 5,
    cutoffCellV: 1.0,
    maxTempC: 55,
  },
  lead_acid: {
    curve: [
      [0.0, 1.75],
      [0.1, 1.92],
      [0.25, 1.98],
      [0.5, 2.02],
      [0.75, 2.08],
      [0.9, 2.13],
      [1.0, 2.16],
    ],
    cellRintOhm: 0.015,
    peukertK: 1.2,
    nominalRateHours: 20,
    cutoffCellV: 1.75,
    maxTempC: 50,
  },
  alkaline: {
    curve: [
      [0.0, 0.8],
      [0.1, 1.0],
      [0.25, 1.12],
      [0.5, 1.25],
      [0.75, 1.38],
      [0.9, 1.48],
      [1.0, 1.58],
    ],
    cellRintOhm: 0.18,
    peukertK: 1.25,
    nominalRateHours: 20,
    cutoffCellV: 0.9,
    maxTempC: 50,
  },
};

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function getDefaults(chemistry: BatteryChemistry): ChemistryDefaults {
  return CHEMISTRY_DEFAULTS[chemistry] ?? CHEMISTRY_DEFAULTS.lipo;
}

/**
 * Interpolate single-cell open-circuit voltage (OCV) from SoC in `[0, 1]`.
 * Guaranteed monotone non-decreasing across SoC.
 */
export function computeCellOcv(chemistry: BatteryChemistry, soc: number): number {
  const s = clampFinite(soc, 0.5, 0, 1);
  const { curve } = getDefaults(chemistry);
  if (s <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [s1, v1] = curve[i];
    if (s <= s1) {
      const [s0, v0] = curve[i - 1];
      const frac = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
      return v0 + (v1 - v0) * frac;
    }
  }
  return curve[curve.length - 1][1];
}

/** Pack open-circuit voltage for `seriesCells` in series. */
export function computePackOcv(spec: BatteryPackSpec, soc: number): number {
  const series = Math.max(1, Math.round(clampFinite(spec.seriesCells, 1, 1, 200)));
  return computeCellOcv(spec.chemistry, soc) * series;
}

/**
 * Pack internal resistance adjusted for series/parallel topology, low-SoC rise,
 * and Arrhenius-like cold temperature increase.
 */
export function computeInternalResistance(spec: BatteryPackSpec, soc: number, tempC = 25): number {
  const defaults = getDefaults(spec.chemistry);
  const series = Math.max(1, Math.round(clampFinite(spec.seriesCells, 1, 1, 200)));
  const parallel = Math.max(1, Math.round(clampFinite(spec.parallelStrings, 1, 1, 100)));
  const baseCellR = clampFinite(spec.cellRintOhm, defaults.cellRintOhm, 1e-4, 50);
  const s = clampFinite(soc, 0.5, 0, 1);
  const t = clampFinite(tempC, 25, -40, 120);

  // Resistance rises gently as SoC approaches empty
  const socFactor = 1 + 0.65 * Math.pow(1 - s, 3);
  // Cold increases electrolyte impedance; warm slightly reduces it
  const tempFactor = t < 25 ? 1 + (25 - t) * 0.025 : Math.max(0.7, 1 - (t - 25) * 0.005);

  return (baseCellR * socFactor * tempFactor * series) / parallel;
}

/**
 * Peukert effective discharge current: `I_eff = I * (I / I_rated)^(k - 1)`.
 * For currents above `I_rated`, effective Ah draw increases above `I`.
 */
export function computePeukertCurrentA(
  currentA: number,
  capacityAh: number,
  peukertK = 1.05,
  nominalRateHours = 1,
): number {
  const i = Math.max(0, clampFinite(currentA, 0, 0, 10_000));
  if (i === 0) return 0;
  const cap = clampFinite(capacityAh, 1, 1e-3, 10_000);
  const k = clampFinite(peukertK, 1.05, 1.0, 1.6);
  const hours = clampFinite(nominalRateHours, 1, 0.1, 100);
  const iRated = Math.max(1e-6, cap / hours);
  return i * Math.pow(i / iRated, k - 1);
}

/**
 * Lookup or interpolate copper wire resistance per meter at 20 °C for any AWG in [6, 30].
 * Uses the exact exponential wire-area relationship when an odd gauge is requested.
 */
export function getCopperResistanceOhmPerM20C(awg: number): number {
  const g = clampFinite(awg, 20, 6, 30);
  const exact = AWG_RESISTANCE_OHM_PER_M_20C[g];
  if (exact !== undefined) return exact;
  // Standard AWG scaling: R(g) = R(12) * 10^((g - 12)/10) * (1.0058... adjusted to match exact table via 92^(2*(g-12)/39))
  return AWG_RESISTANCE_OHM_PER_M_20C[12] * Math.pow(92, (2 * (g - 12)) / 39);
}

/**
 * Compute ohmic wire voltage drop with round-trip length and copper temp coefficient.
 */
export function computeWireDrop(wire: WireSpec, currentA: number): WireDropResult {
  const awg = clampFinite(wire.awg, 20, 6, 30);
  const lengthM = clampFinite(wire.lengthM, 0, 0, 10_000);
  const totalLengthM = wire.isRoundTrip ? lengthM : lengthM * 2;
  const tempC = clampFinite(wire.tempC, 20, -60, 200);
  const i = clampFinite(currentA, 0, 0, 10_000);

  const r20 = getCopperResistanceOhmPerM20C(awg);
  const resistanceOhmPerM = r20 * (1 + COPPER_TEMP_COEFF_PER_C * (tempC - 20));
  const resistanceOhm = resistanceOhmPerM * totalLengthM;
  const voltageDropV = i * resistanceOhm;
  const powerLossW = i * voltageDropV;

  const hasSourceV = wire.sourceVoltageV !== undefined && Number.isFinite(wire.sourceVoltageV) && wire.sourceVoltageV > 0;
  return {
    awg,
    totalLengthM,
    resistanceOhmPerM,
    resistanceOhm,
    voltageDropV,
    powerLossW,
    ...(hasSourceV ? { dropPercent: (voltageDropV / wire.sourceVoltageV!) * 100 } : {}),
  };
}

/**
 * Exact exponential step of a first-order lumped RC thermal model:
 *   `C_th * dT/dt = P_loss - (T - T_amb) / R_th`
 */
export function stepBatteryThermal(
  currentTempC: number,
  powerLossW: number,
  ambientTempC: number,
  dtS: number,
  thermal: BatteryThermalSpec = {},
): BatteryThermalResult {
  const t0 = clampFinite(currentTempC, ambientTempC, -60, 250);
  const pLoss = Math.max(0, clampFinite(powerLossW, 0, 0, 100_000));
  const tAmb = clampFinite(ambientTempC, 25, -60, 150);
  const dt = Math.max(0, clampFinite(dtS, 0, 0, 100_000));

  const rTh = clampFinite(thermal.thermalResistanceCPerW, 2.5, 0.05, 100);
  const cTh = clampFinite(thermal.thermalCapacitanceJPerC, 180, 1, 100_000);
  const maxTempC = clampFinite(thermal.maxTempC, 60, 20, 180);
  const warnTempC = clampFinite(thermal.warnTempC, maxTempC - 10, 10, maxTempC);

  const tau = rTh * cTh;
  const steadyStateTempC = tAmb + pLoss * rTh;
  const tempC = dt > 0 ? steadyStateTempC + (t0 - steadyStateTempC) * Math.exp(-dt / tau) : t0;
  const riseC = tempC - tAmb;
  const shutdownMarginC = maxTempC - tempC;
  const isShutdown = tempC >= maxTempC;

  let status: BatteryThermalResult['status'] = 'ok';
  if (isShutdown) status = 'shutdown';
  else if (tempC >= warnTempC) status = 'warning';
  else if (riseC >= 10) status = 'warm';

  return {
    tempC,
    ambientTempC: tAmb,
    riseC,
    steadyStateTempC,
    timeConstantS: tau,
    shutdownMarginC,
    isShutdown,
    status,
  };
}

/**
 * Evaluate instantaneous battery terminal & load voltage, sag, wire loss, and power balance.
 */
export function computeBatteryLoadPoint(
  spec: BatteryPackSpec,
  soc: number,
  currentA: number,
  ambientTempC = 25,
  wire?: WireSpec,
  cellTempC?: number,
): BatteryLoadPoint {
  const defaults = getDefaults(spec.chemistry);
  const s = clampFinite(soc, 0.5, 0, 1);
  const i = Math.max(0, clampFinite(currentA, 0, 0, 10_000));
  const series = Math.max(1, Math.round(clampFinite(spec.seriesCells, 1, 1, 200)));
  const parallel = Math.max(1, Math.round(clampFinite(spec.parallelStrings, 1, 1, 100)));
  const totalCapAh = clampFinite(spec.capacityAh, 1, 1e-3, 10_000) * parallel;
  const peukertK = spec.peukertK ?? defaults.peukertK;
  const nominalRateHours = spec.nominalRateHours ?? defaults.nominalRateHours;
  const cutoffPackV = clampFinite(spec.cutoffCellV, defaults.cutoffCellV, 0.2, 5.0) * series;

  const ocvCellV = computeCellOcv(spec.chemistry, s);
  const ocvPackV = ocvCellV * series;
  const rInt = computeInternalResistance(spec, s, cellTempC ?? ambientTempC);
  const sagV = i * rInt;
  const terminalVoltageV = Math.max(0, ocvPackV - sagV);

  const wireDrop = wire ? computeWireDrop({ ...wire, sourceVoltageV: terminalVoltageV }, i) : undefined;
  const wireDropV = wireDrop?.voltageDropV ?? 0;
  const loadVoltageV = Math.max(0, terminalVoltageV - wireDropV);

  const effectiveCurrentA = computePeukertCurrentA(i, totalCapAh, peukertK, nominalRateHours);
  const cRate = totalCapAh > 0 ? i / totalCapAh : 0;
  const deliveredPowerW = loadVoltageV * i;
  const internalLossW = i * i * rInt;
  const wireLossW = wireDrop?.powerLossW ?? 0;
  const totalLossW = internalLossW + wireLossW;

  return {
    soc: s,
    ocvCellV,
    ocvPackV,
    internalResistanceOhm: rInt,
    sagV,
    wireDropV,
    terminalVoltageV,
    loadVoltageV,
    currentA: i,
    effectiveCurrentA,
    cRate,
    deliveredPowerW,
    internalLossW,
    wireLossW,
    totalLossW,
    belowCutoff: terminalVoltageV <= cutoffPackV,
  };
}

/**
 * Simulate constant-current battery discharge with coupled Peukert SoC depletion,
 * ohmic wire drop, and lumped RC thermal rise.
 */
export function simulateBatteryDischarge(
  spec: BatteryPackSpec,
  currentA: number,
  durationS: number,
  dtS = 1,
  opts: {
    initialSoc?: number;
    ambientTempC?: number;
    wire?: WireSpec;
    thermal?: BatteryThermalSpec;
    maxSamples?: number;
  } = {},
): DischargeSimulationResult {
  const defaults = getDefaults(spec.chemistry);
  const parallel = Math.max(1, Math.round(clampFinite(spec.parallelStrings, 1, 1, 100)));
  const totalCapAs = clampFinite(spec.capacityAh, 1, 1e-3, 10_000) * parallel * 3600;
  const duration = Math.max(0, clampFinite(durationS, 60, 0, 100_000));
  const step = Math.max(0.05, clampFinite(dtS, 1, 0.05, 3600));
  const ambientTempC = clampFinite(opts.ambientTempC, 25, -60, 120);
  const maxSamples = Math.max(2, Math.round(clampFinite(opts.maxSamples, 1000, 2, 10_000)));
  const thermalSpec: BatteryThermalSpec = {
    maxTempC: spec.maxTempC ?? defaults.maxTempC,
    ...opts.thermal,
  };

  let soc = clampFinite(opts.initialSoc, 1, 0, 1);
  let tempC = ambientTempC;
  let tS = 0;
  let energyDeliveredWh = 0;
  let energyLostWh = 0;
  let minVoltageV = Number.POSITIVE_INFINITY;
  let maxTempC = tempC;
  let hitCutoff = false;
  let hitThermalShutdown = false;

  const samples: DischargeSample[] = [];
  const totalSteps = Math.ceil(duration / step);
  const sampleStride = Math.max(1, Math.ceil(totalSteps / maxSamples));

  for (let idx = 0; idx <= totalSteps; idx++) {
    const dt = idx === 0 ? 0 : Math.min(step, duration - tS);
    if (idx > 0) tS += dt;

    const load = computeBatteryLoadPoint(spec, soc, currentA, ambientTempC, opts.wire, tempC);
    const thermal = stepBatteryThermal(tempC, load.internalLossW, ambientTempC, dt, thermalSpec);
    tempC = thermal.tempC;

    if (idx > 0 && dt > 0) {
      energyDeliveredWh += (load.deliveredPowerW * dt) / 3600;
      energyLostWh += (load.totalLossW * dt) / 3600;
      soc = Math.max(0, soc - (load.effectiveCurrentA * dt) / totalCapAs);
    }

    minVoltageV = Math.min(minVoltageV, load.loadVoltageV);
    maxTempC = Math.max(maxTempC, tempC);

    if (load.belowCutoff) hitCutoff = true;
    if (thermal.isShutdown) hitThermalShutdown = true;

    if (idx % sampleStride === 0 || idx === totalSteps || hitCutoff || hitThermalShutdown || soc <= 0) {
      samples.push({
        tS,
        soc,
        ocvPackV: load.ocvPackV,
        terminalVoltageV: load.terminalVoltageV,
        loadVoltageV: load.loadVoltageV,
        currentA: load.currentA,
        tempC,
        shutdownMarginC: thermal.shutdownMarginC,
        belowCutoff: load.belowCutoff,
      });
    }

    if (hitCutoff || hitThermalShutdown || soc <= 0) break;
  }

  return {
    samples,
    finalSoc: soc,
    finalTempC: tempC,
    minVoltageV: Number.isFinite(minVoltageV) ? minVoltageV : 0,
    maxTempC,
    energyDeliveredWh,
    energyLostWh,
    hitCutoff,
    hitThermalShutdown,
    runtimeS: tS,
  };
}
