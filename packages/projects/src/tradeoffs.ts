import type { ComponentPackage, PartLookup, ProjectDoc } from '@breadbox/schema';
import {
  catalog as defaultCatalog,
  getBoardCapabilities,
  type SimulationRuntime,
} from '@breadbox/catalog';

export interface BomLineItem {
  partId: string;
  qty: number;
  label?: string;
}

export interface TradeoffCandidate {
  id: string;
  name: string;
  description?: string;
  /** Board part ID; if omitted, inferred from the first board in `bom`. */
  boardPartId?: string;
  /** Optional explicit power-source part ID (for documentation/power check). */
  powerPartId?: string;
  bom: readonly BomLineItem[];
  /** Pins reserved/consumed by the architecture (for headroom calculation). */
  requiredPins?: {
    digital?: number;
    pwm?: number;
    adc?: number;
  };
  /** Optional override for peak current draw (mA) if known from bench measurement. */
  peakCurrentOverrideMa?: number;
  /** Optional override for typical current draw (mA). */
  typicalCurrentOverrideMa?: number;
  /** Optional extra mass (g) for chassis, wiring, fasteners. */
  enclosureMassGrams?: number;
  /** Optional extra cost (INR) for PCB, harness, enclosure. */
  extraCostInr?: number;
  tags?: readonly string[];
}

export interface TradeoffWeights {
  cost: number;
  mass: number;
  power: number;
  pinHeadroom: number;
  compute: number;
  wireless: number;
  simSupport: number;
}

export const DEFAULT_TRADEOFF_WEIGHTS: Readonly<TradeoffWeights> = Object.freeze({
  cost: 0.25,
  mass: 0.12,
  power: 0.18,
  pinHeadroom: 0.15,
  compute: 0.10,
  wireless: 0.10,
  simSupport: 0.10,
});

export interface TradeoffConstraints {
  maxCostInr?: number;
  maxMassGrams?: number;
  maxTypicalCurrentMa?: number;
  maxPeakCurrentMa?: number;
  minPinHeadroom?: number;
  minPwmHeadroom?: number;
  minAdcHeadroom?: number;
  requireWifi?: boolean;
  requireBle?: boolean;
  requireCan?: boolean;
  requireEmulation?: boolean;
  requireCompile?: boolean;
  allowedSimulationRuntimes?: readonly SimulationRuntime[];
  logicVoltageV?: number;
  requireFiveVoltTolerant?: boolean;
  /** Disqualify candidates referencing part IDs absent from the catalog (default: true). */
  rejectUnknownParts?: boolean;
}

export interface TradeoffOptions {
  catalog?: PartLookup;
  weights?: Partial<TradeoffWeights>;
  constraints?: TradeoffConstraints;
  /** Conversion rate used only when a part has USD offers and no INR offer (default: 84). */
  fxInrPerUsd?: number;
  /** Safety cap on candidate count (default: 64). */
  maxCandidates?: number;
  /** Safety cap on quantity per BOM line (default: 1000). */
  maxLineQty?: number;
}

export interface TradeoffDisqualification {
  code:
    | 'UNKNOWN_PART'
    | 'MISSING_BOARD'
    | 'INVALID_BOM'
    | 'COST_EXCEEDED'
    | 'MASS_EXCEEDED'
    | 'TYPICAL_POWER_EXCEEDED'
    | 'PEAK_POWER_EXCEEDED'
    | 'PIN_HEADROOM_LOW'
    | 'PWM_HEADROOM_LOW'
    | 'ADC_HEADROOM_LOW'
    | 'WIFI_REQUIRED'
    | 'BLE_REQUIRED'
    | 'CAN_REQUIRED'
    | 'EMULATION_REQUIRED'
    | 'COMPILE_REQUIRED'
    | 'SIM_RUNTIME_DISALLOWED'
    | 'LOGIC_VOLTAGE_MISMATCH'
    | 'FIVE_VOLT_TOLERANCE_REQUIRED';
  message: string;
  actual?: number | string | boolean;
  limit?: number | string | boolean;
}

export interface CandidateMetrics {
  costInr: number;
  massGrams: number;
  typicalCurrentMa: number;
  peakCurrentMa: number;
  nominalVoltageV: number;
  typicalPowerMw: number;
  peakPowerMw: number;
  totalDigitalPins: number;
  totalPwmPins: number;
  totalAdcPins: number;
  digitalHeadroom: number;
  pwmHeadroom: number;
  adcHeadroom: number;
  pinHeadroom: number;
  computeScoreRaw: number;
  wirelessScoreRaw: number;
  simSupportScoreRaw: number;
  hasWifi: boolean;
  hasBle: boolean;
  hasCan: boolean;
  logicVoltageV: number | null;
  fiveVoltTolerant: boolean;
  simulationRuntime: SimulationRuntime | 'unknown';
  compiles: boolean;
  emulates: boolean;
  missingPriceCount: number;
  missingMassCount: number;
  unknownPartIds: string[];
}

export interface NormalizedScores {
  cost: number;
  mass: number;
  power: number;
  pinHeadroom: number;
  compute: number;
  wireless: number;
  simSupport: number;
}

export interface EvaluatedCandidate {
  id: string;
  name: string;
  boardPartId: string | null;
  powerPartId: string | null;
  eligible: boolean;
  disqualifications: TradeoffDisqualification[];
  metrics: CandidateMetrics;
  normalized: NormalizedScores;
  weightedScore: number;
  paretoOptimal: boolean;
  dominatedBy: string[];
  rank: number;
  rationale: string[];
}

export interface TradeoffResult {
  candidates: EvaluatedCandidate[];
  ranking: string[];
  paretoFrontierIds: string[];
  recommendedId: string | null;
  weightsUsed: TradeoffWeights;
  warnings: string[];
}

const MAX_CANDIDATES_DEFAULT = 64;
const MAX_LINE_QTY_DEFAULT = 1000;
const DEFAULT_FX_INR_PER_USD = 84;
const EPS = 1e-9;

const SIM_RUNTIME_SCORE: Record<SimulationRuntime, number> = {
  avr8js: 1.0,
  rp2040js: 0.9,
  'esp32-qemu': 0.85,
  'compile-only': 0.45,
  'static-only': 0.15,
};

const WIRELESS_CONNECTIVITY_BONUS: Readonly<Record<string, number>> = {
  'esp-01-wifi': 0.35,
  'hc-05-bluetooth': 0.25,
  'nrf24l01-module': 0.25,
  'lora-sx1278-module': 0.35,
  'sim800l-gsm-module': 0.35,
};

function assertFiniteNonNegative(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite non-negative number (received ${String(value)})`);
  }
  return value;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function normalizeWeights(partial?: Partial<TradeoffWeights>): TradeoffWeights {
  const merged: TradeoffWeights = {
    cost: assertFiniteNonNegative(partial?.cost ?? DEFAULT_TRADEOFF_WEIGHTS.cost, 'weights.cost'),
    mass: assertFiniteNonNegative(partial?.mass ?? DEFAULT_TRADEOFF_WEIGHTS.mass, 'weights.mass'),
    power: assertFiniteNonNegative(partial?.power ?? DEFAULT_TRADEOFF_WEIGHTS.power, 'weights.power'),
    pinHeadroom: assertFiniteNonNegative(partial?.pinHeadroom ?? DEFAULT_TRADEOFF_WEIGHTS.pinHeadroom, 'weights.pinHeadroom'),
    compute: assertFiniteNonNegative(partial?.compute ?? DEFAULT_TRADEOFF_WEIGHTS.compute, 'weights.compute'),
    wireless: assertFiniteNonNegative(partial?.wireless ?? DEFAULT_TRADEOFF_WEIGHTS.wireless, 'weights.wireless'),
    simSupport: assertFiniteNonNegative(partial?.simSupport ?? DEFAULT_TRADEOFF_WEIGHTS.simSupport, 'weights.simSupport'),
  };

  const sum =
    merged.cost +
    merged.mass +
    merged.power +
    merged.pinHeadroom +
    merged.compute +
    merged.wireless +
    merged.simSupport;

  if (sum <= EPS) {
    throw new RangeError('At least one trade-off weight must be greater than zero.');
  }

  return {
    cost: merged.cost / sum,
    mass: merged.mass / sum,
    power: merged.power / sum,
    pinHeadroom: merged.pinHeadroom / sum,
    compute: merged.compute / sum,
    wireless: merged.wireless / sum,
    simSupport: merged.simSupport / sum,
  };
}

function lowestOfferInr(part: ComponentPackage, fxInrPerUsd: number): number | null {
  let best: number | null = null;
  for (const offer of part.sourcing.offers) {
    if (!Number.isFinite(offer.priceMinor) || offer.priceMinor < 0) continue;
    const major = offer.priceMinor / 100;
    const inr = offer.currency === 'INR' ? major : offer.currency === 'USD' ? major * fxInrPerUsd : null;
    if (inr !== null && (best === null || inr < best)) {
      best = inr;
    }
  }
  return best;
}

function getNumericParam(part: ComponentPackage, key: string): number | null {
  const val = part.behavioral?.params?.[key];
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : null;
}

function estimatePartCurrents(part: ComponentPackage): { typicalMa: number; peakMa: number } {
  const typicalFromField =
    typeof part.electrical.typicalCurrentMa === 'number' && Number.isFinite(part.electrical.typicalCurrentMa) && part.electrical.typicalCurrentMa >= 0
      ? part.electrical.typicalCurrentMa
      : null;
  const typicalFromParam = getNumericParam(part, 'typicalMa') ?? getNumericParam(part, 'idleMa');
  const burstMa = getNumericParam(part, 'burstMa') ?? getNumericParam(part, 'stallMa') ?? getNumericParam(part, 'maxMa');

  const typicalMa = typicalFromField ?? typicalFromParam ?? 0;
  const peakMa = Math.max(typicalMa, burstMa ?? typicalMa);
  return { typicalMa, peakMa };
}

function computeRawCpuScore(boardPart: ComponentPackage | undefined): number {
  if (!boardPart) return 0;
  const profile = getBoardCapabilities(boardPart.id);
  const clockHz = getNumericParam(boardPart, 'clockHz');
  const flashBytes = profile?.flashBytes ?? getNumericParam(boardPart, 'flashBytes') ?? 0;
  const ramBytes = profile?.ramBytes ?? 0;

  // Fallback clock estimates grounded in standard MCU families when catalog omits clockHz
  const familyClockMhz: Record<string, number> = {
    avr: 16,
    esp8266: 80,
    rp2040: 133,
    esp32: 240,
    'renesas-ra': 48,
    bcm27xx: 1500,
  };
  const clockMhz = clockHz !== null && clockHz > 0 ? clockHz / 1_000_000 : (profile ? (familyClockMhz[profile.mcuFamily] ?? 16) : 16);

  // Log-scaled composite across clock (MHz), RAM (bytes), and flash (bytes), clamped to [0, 1]
  const clockNorm = clamp01(Math.log10(Math.max(1, clockMhz)) / Math.log10(2500));
  const ramNorm = ramBytes > 0 ? clamp01(Math.log10(Math.max(1, ramBytes / 1024)) / Math.log10(4 * 1024 * 1024)) : 0.1;
  const flashNorm = flashBytes > 0 ? clamp01(Math.log10(Math.max(1, flashBytes / 1024)) / Math.log10(16 * 1024)) : ramNorm;

  return round(0.4 * clockNorm + 0.35 * ramNorm + 0.25 * flashNorm);
}

function normalizeAgainst(value: number, values: number[], invert: boolean): number {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  if (!Number.isFinite(span) || span <= EPS) {
    return 1;
  }
  const t = clamp01((value - min) / span);
  return round(invert ? 1 - t : t);
}

function dominates(a: CandidateMetrics, b: CandidateMetrics): boolean {
  // Objectives: minimize cost, mass, typicalPowerMw; maximize pinHeadroom, compute, wireless, simSupport.
  const pairs: Array<[number, number, 'min' | 'max']> = [
    [a.costInr, b.costInr, 'min'],
    [a.massGrams, b.massGrams, 'min'],
    [a.typicalPowerMw, b.typicalPowerMw, 'min'],
    [a.pinHeadroom, b.pinHeadroom, 'max'],
    [a.computeScoreRaw, b.computeScoreRaw, 'max'],
    [a.wirelessScoreRaw, b.wirelessScoreRaw, 'max'],
    [a.simSupportScoreRaw, b.simSupportScoreRaw, 'max'],
  ];

  let strictlyBetter = false;
  for (const [av, bv, dir] of pairs) {
    if (dir === 'min') {
      if (av > bv + EPS) return false;
      if (av < bv - EPS) strictlyBetter = true;
    } else {
      if (av < bv - EPS) return false;
      if (av > bv + EPS) strictlyBetter = true;
    }
  }
  return strictlyBetter;
}

function buildRationaleLines(
  candidate: {
    metrics: CandidateMetrics;
    normalized: NormalizedScores;
    weightedScore: number;
    paretoOptimal: boolean;
    dominatedBy: string[];
    disqualifications: TradeoffDisqualification[];
  },
): string[] {
  const lines: string[] = [];
  const { metrics, normalized, paretoOptimal, dominatedBy, disqualifications } = candidate;

  if (disqualifications.length > 0) {
    lines.push(`Disqualified: ${disqualifications.map((d) => d.message).join('; ')}`);
  } else if (paretoOptimal) {
    lines.push('Pareto-optimal across cost, mass, power, pins, compute, wireless, and simulation.');
  } else if (dominatedBy.length > 0) {
    lines.push(`Dominated by ${dominatedBy.slice(0, 3).join(', ')}.`);
  }

  const strengths: string[] = [];
  if (normalized.cost >= 0.85) strengths.push('low cost');
  if (normalized.power >= 0.85) strengths.push('low power');
  if (normalized.mass >= 0.85) strengths.push('lightweight');
  if (normalized.pinHeadroom >= 0.85) strengths.push('high pin headroom');
  if (normalized.compute >= 0.85) strengths.push('high compute');
  if (normalized.wireless >= 0.85 && metrics.wirelessScoreRaw > 0) strengths.push('wireless-ready');
  if (normalized.simSupport >= 0.85) strengths.push(`strong sim (${metrics.simulationRuntime})`);
  if (strengths.length > 0) {
    lines.push(`Strengths: ${strengths.join(', ')}.`);
  }

  const caveats: string[] = [];
  if (metrics.missingPriceCount > 0) caveats.push(`${metrics.missingPriceCount} part(s) missing offer price`);
  if (metrics.missingMassCount > 0) caveats.push(`${metrics.missingMassCount} part(s) missing mass`);
  if (metrics.unknownPartIds.length > 0) caveats.push(`unknown parts: ${metrics.unknownPartIds.join(', ')}`);
  if (metrics.pinHeadroom < 0) caveats.push(`short ${Math.abs(metrics.pinHeadroom)} GPIO pin(s)`);
  if (caveats.length > 0) {
    lines.push(`Caveats: ${caveats.join('; ')}.`);
  }

  return lines;
}

/**
 * Evaluate and compare candidate hardware architectures against catalog specs,
 * weighted objectives, hard constraints, and Pareto dominance.
 */
export function evaluateTradeoffs(
  candidates: readonly TradeoffCandidate[],
  options: TradeoffOptions = {},
): TradeoffResult {
  const cat = options.catalog ?? defaultCatalog;
  const maxCandidates = options.maxCandidates ?? MAX_CANDIDATES_DEFAULT;
  const maxLineQty = options.maxLineQty ?? MAX_LINE_QTY_DEFAULT;
  const fxInrPerUsd = options.fxInrPerUsd ?? DEFAULT_FX_INR_PER_USD;

  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 500) {
    throw new RangeError(`maxCandidates must be an integer in [1, 500] (received ${String(maxCandidates)})`);
  }
  if (!Number.isInteger(maxLineQty) || maxLineQty < 1 || maxLineQty > 100_000) {
    throw new RangeError(`maxLineQty must be an integer in [1, 100000] (received ${String(maxLineQty)})`);
  }
  if (!Number.isFinite(fxInrPerUsd) || fxInrPerUsd <= 0 || fxInrPerUsd > 10_000) {
    throw new RangeError(`fxInrPerUsd must be in (0, 10000] (received ${String(fxInrPerUsd)})`);
  }
  if (candidates.length > maxCandidates) {
    throw new RangeError(`Too many candidates (${candidates.length} > maxCandidates ${maxCandidates}).`);
  }

  const weightsUsed = normalizeWeights(options.weights);
  const constraints = options.constraints ?? {};
  const rejectUnknownParts = constraints.rejectUnknownParts ?? true;
  const warnings: string[] = [];

  if (candidates.length === 0) {
    return {
      candidates: [],
      ranking: [],
      paretoFrontierIds: [],
      recommendedId: null,
      weightsUsed,
      warnings: ['No candidates provided.'],
    };
  }

  const seenIds = new Set<string>();
  const intermediate: Array<{
    id: string;
    name: string;
    boardPartId: string | null;
    powerPartId: string | null;
    metrics: CandidateMetrics;
    disqualifications: TradeoffDisqualification[];
  }> = [];

  for (const cand of candidates) {
    if (!cand.id || typeof cand.id !== 'string') {
      throw new Error('Each candidate must have a non-empty string id.');
    }
    if (seenIds.has(cand.id)) {
      throw new Error(`Duplicate candidate id "${cand.id}".`);
    }
    seenIds.add(cand.id);

    const disqualifications: TradeoffDisqualification[] = [];
    let costInr = assertFiniteNonNegative(cand.extraCostInr ?? 0, `candidate(${cand.id}).extraCostInr`);
    let massGrams = assertFiniteNonNegative(cand.enclosureMassGrams ?? 0, `candidate(${cand.id}).enclosureMassGrams`);
    let typicalCurrentMa = 0;
    let peakCurrentMa = 0;
    let missingPriceCount = 0;
    let missingMassCount = 0;
    const unknownPartIds: string[] = [];
    let wirelessAddon = 0;

    let inferredBoard: ComponentPackage | undefined = cand.boardPartId ? cat.get(cand.boardPartId) : undefined;
    let inferredPowerId: string | null = cand.powerPartId ?? null;

    for (const line of cand.bom) {
      if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > maxLineQty) {
        disqualifications.push({
          code: 'INVALID_BOM',
          message: `Invalid qty ${String(line.qty)} for part "${line.partId}" (must be 1..${maxLineQty})`,
          actual: line.qty,
          limit: maxLineQty,
        });
        continue;
      }

      const part = cat.get(line.partId);
      if (!part) {
        if (!unknownPartIds.includes(line.partId)) unknownPartIds.push(line.partId);
        continue;
      }

      if (!inferredBoard && part.electrical.boardRules) {
        inferredBoard = part;
      }
      if (!inferredPowerId && part.category === 'power') {
        inferredPowerId = part.id;
      }

      const unitPrice = lowestOfferInr(part, fxInrPerUsd);
      if (unitPrice === null) {
        missingPriceCount += line.qty;
      } else {
        costInr += unitPrice * line.qty;
      }

      if (typeof part.mechanical.massGrams === 'number' && Number.isFinite(part.mechanical.massGrams) && part.mechanical.massGrams >= 0) {
        massGrams += part.mechanical.massGrams * line.qty;
      } else {
        missingMassCount += line.qty;
      }

      const currents = estimatePartCurrents(part);
      typicalCurrentMa += currents.typicalMa * line.qty;
      peakCurrentMa += currents.peakMa * line.qty;

      const bonus = WIRELESS_CONNECTIVITY_BONUS[part.id];
      if (bonus) {
        wirelessAddon = Math.max(wirelessAddon, bonus);
      }
    }

    if (unknownPartIds.length > 0 && rejectUnknownParts) {
      disqualifications.push({
        code: 'UNKNOWN_PART',
        message: `Unknown catalog part(s): ${unknownPartIds.join(', ')}`,
        actual: unknownPartIds.join(','),
      });
    }

    if (cand.typicalCurrentOverrideMa !== undefined) {
      typicalCurrentMa = assertFiniteNonNegative(cand.typicalCurrentOverrideMa, `candidate(${cand.id}).typicalCurrentOverrideMa`);
    }
    if (cand.peakCurrentOverrideMa !== undefined) {
      peakCurrentMa = assertFiniteNonNegative(cand.peakCurrentOverrideMa, `candidate(${cand.id}).peakCurrentOverrideMa`);
    }
    peakCurrentMa = Math.max(peakCurrentMa, typicalCurrentMa);

    const boardRules = inferredBoard?.electrical.boardRules;
    const cap = inferredBoard ? getBoardCapabilities(inferredBoard.id) : undefined;
    if (!inferredBoard) {
      disqualifications.push({
        code: 'MISSING_BOARD',
        message: 'No valid controller board found in candidate BOM',
      });
    }

    const reqDigital = assertFiniteNonNegative(cand.requiredPins?.digital ?? 0, `candidate(${cand.id}).requiredPins.digital`);
    const reqPwm = assertFiniteNonNegative(cand.requiredPins?.pwm ?? 0, `candidate(${cand.id}).requiredPins.pwm`);
    const reqAdc = assertFiniteNonNegative(cand.requiredPins?.adc ?? 0, `candidate(${cand.id}).requiredPins.adc`);

    const flashCount = boardRules?.flashPins?.length ?? cap?.flashPins.length ?? 0;
    const totalDigitalPins = Math.max(0, (boardRules?.digitalPins.length ?? 0) - flashCount);
    const totalPwmPins = boardRules?.pwmPins.length ?? cap?.pwmPins.length ?? 0;
    const totalAdcPins = boardRules?.analogPins.length ?? cap?.adcPins.length ?? 0;

    const digitalHeadroom = totalDigitalPins - reqDigital;
    const pwmHeadroom = totalPwmPins - reqPwm;
    const adcHeadroom = totalAdcPins - reqAdc;
    const pinHeadroom = Math.min(digitalHeadroom, totalDigitalPins);

    const logicVoltageV = cap?.logicVoltageV ?? boardRules?.logicVoltage ?? null;
    const fiveVoltTolerant = cap?.fiveVoltTolerant ?? (logicVoltageV === 5);
    const nominalVoltageV = logicVoltageV ?? 5;

    const hasWifi = cap?.wifi ?? false;
    const hasBle = cap?.ble ?? false;
    const hasCan = cap?.can ?? false;
    const wirelessScoreRaw = round(
      clamp01((hasWifi ? 0.5 : 0) + (hasBle ? 0.25 : 0) + (hasCan ? 0.25 : 0) + wirelessAddon),
    );

    const simulationRuntime: SimulationRuntime | 'unknown' = cap?.simulationRuntime ?? 'unknown';
    const simSupportScoreRaw = cap ? SIM_RUNTIME_SCORE[cap.simulationRuntime] : 0;
    const compiles = cap ? cap.simulationRuntime !== 'static-only' : false;
    const emulates = cap
      ? cap.simulationRuntime === 'avr8js' || cap.simulationRuntime === 'rp2040js' || cap.simulationRuntime === 'esp32-qemu'
      : false;

    const metrics: CandidateMetrics = {
      costInr: round(costInr, 2),
      massGrams: round(massGrams, 2),
      typicalCurrentMa: round(typicalCurrentMa, 2),
      peakCurrentMa: round(peakCurrentMa, 2),
      nominalVoltageV,
      typicalPowerMw: round(typicalCurrentMa * nominalVoltageV, 2),
      peakPowerMw: round(peakCurrentMa * nominalVoltageV, 2),
      totalDigitalPins,
      totalPwmPins,
      totalAdcPins,
      digitalHeadroom,
      pwmHeadroom,
      adcHeadroom,
      pinHeadroom,
      computeScoreRaw: computeRawCpuScore(inferredBoard),
      wirelessScoreRaw,
      simSupportScoreRaw,
      hasWifi,
      hasBle,
      hasCan,
      logicVoltageV,
      fiveVoltTolerant,
      simulationRuntime,
      compiles,
      emulates,
      missingPriceCount,
      missingMassCount,
      unknownPartIds,
    };

    // Hard constraints
    if (constraints.maxCostInr !== undefined && metrics.costInr > constraints.maxCostInr + EPS) {
      disqualifications.push({
        code: 'COST_EXCEEDED',
        message: `Cost INR ${metrics.costInr.toFixed(0)} exceeds max ${constraints.maxCostInr.toFixed(0)}`,
        actual: metrics.costInr,
        limit: constraints.maxCostInr,
      });
    }
    if (constraints.maxMassGrams !== undefined && metrics.massGrams > constraints.maxMassGrams + EPS) {
      disqualifications.push({
        code: 'MASS_EXCEEDED',
        message: `Mass ${metrics.massGrams.toFixed(1)} g exceeds max ${constraints.maxMassGrams.toFixed(1)} g`,
        actual: metrics.massGrams,
        limit: constraints.maxMassGrams,
      });
    }
    if (constraints.maxTypicalCurrentMa !== undefined && metrics.typicalCurrentMa > constraints.maxTypicalCurrentMa + EPS) {
      disqualifications.push({
        code: 'TYPICAL_POWER_EXCEEDED',
        message: `Typical current ${metrics.typicalCurrentMa.toFixed(1)} mA exceeds max ${constraints.maxTypicalCurrentMa.toFixed(1)} mA`,
        actual: metrics.typicalCurrentMa,
        limit: constraints.maxTypicalCurrentMa,
      });
    }
    if (constraints.maxPeakCurrentMa !== undefined && metrics.peakCurrentMa > constraints.maxPeakCurrentMa + EPS) {
      disqualifications.push({
        code: 'PEAK_POWER_EXCEEDED',
        message: `Peak current ${metrics.peakCurrentMa.toFixed(1)} mA exceeds max ${constraints.maxPeakCurrentMa.toFixed(1)} mA`,
        actual: metrics.peakCurrentMa,
        limit: constraints.maxPeakCurrentMa,
      });
    }
    if (constraints.minPinHeadroom !== undefined && metrics.pinHeadroom < constraints.minPinHeadroom) {
      disqualifications.push({
        code: 'PIN_HEADROOM_LOW',
        message: `Pin headroom ${metrics.pinHeadroom} below min ${constraints.minPinHeadroom}`,
        actual: metrics.pinHeadroom,
        limit: constraints.minPinHeadroom,
      });
    }
    if (constraints.minPwmHeadroom !== undefined && metrics.pwmHeadroom < constraints.minPwmHeadroom) {
      disqualifications.push({
        code: 'PWM_HEADROOM_LOW',
        message: `PWM headroom ${metrics.pwmHeadroom} below min ${constraints.minPwmHeadroom}`,
        actual: metrics.pwmHeadroom,
        limit: constraints.minPwmHeadroom,
      });
    }
    if (constraints.minAdcHeadroom !== undefined && metrics.adcHeadroom < constraints.minAdcHeadroom) {
      disqualifications.push({
        code: 'ADC_HEADROOM_LOW',
        message: `ADC headroom ${metrics.adcHeadroom} below min ${constraints.minAdcHeadroom}`,
        actual: metrics.adcHeadroom,
        limit: constraints.minAdcHeadroom,
      });
    }
    if (constraints.requireWifi && !metrics.hasWifi && wirelessAddon < 0.35) {
      disqualifications.push({
        code: 'WIFI_REQUIRED',
        message: 'Wi-Fi required but not provided by board/BOM',
        actual: false,
        limit: true,
      });
    }
    if (constraints.requireBle && !metrics.hasBle && !cand.bom.some((b) => b.partId === 'hc-05-bluetooth')) {
      disqualifications.push({
        code: 'BLE_REQUIRED',
        message: 'BLE/Bluetooth required but not provided by board/BOM',
        actual: false,
        limit: true,
      });
    }
    if (constraints.requireCan && !metrics.hasCan) {
      disqualifications.push({
        code: 'CAN_REQUIRED',
        message: 'CAN bus required but not supported by board',
        actual: false,
        limit: true,
      });
    }
    if (constraints.requireEmulation && !metrics.emulates) {
      disqualifications.push({
        code: 'EMULATION_REQUIRED',
        message: `In-browser emulation required (runtime is ${metrics.simulationRuntime})`,
        actual: metrics.simulationRuntime,
        limit: 'emulated',
      });
    }
    if (constraints.requireCompile && !metrics.compiles) {
      disqualifications.push({
        code: 'COMPILE_REQUIRED',
        message: `Firmware compilation required (runtime is ${metrics.simulationRuntime})`,
        actual: metrics.simulationRuntime,
        limit: 'compile-capable',
      });
    }
    if (
      constraints.allowedSimulationRuntimes &&
      (metrics.simulationRuntime === 'unknown' || !constraints.allowedSimulationRuntimes.includes(metrics.simulationRuntime))
    ) {
      disqualifications.push({
        code: 'SIM_RUNTIME_DISALLOWED',
        message: `Runtime ${metrics.simulationRuntime} not in allowed list`,
        actual: metrics.simulationRuntime,
        limit: constraints.allowedSimulationRuntimes.join(','),
      });
    }
    if (
      constraints.logicVoltageV !== undefined &&
      (metrics.logicVoltageV === null || Math.abs(metrics.logicVoltageV - constraints.logicVoltageV) > 0.05)
    ) {
      disqualifications.push({
        code: 'LOGIC_VOLTAGE_MISMATCH',
        message: `Logic voltage ${metrics.logicVoltageV ?? 'unknown'} V != required ${constraints.logicVoltageV} V`,
        actual: metrics.logicVoltageV ?? 'unknown',
        limit: constraints.logicVoltageV,
      });
    }
    if (constraints.requireFiveVoltTolerant && !metrics.fiveVoltTolerant) {
      disqualifications.push({
        code: 'FIVE_VOLT_TOLERANCE_REQUIRED',
        message: '5 V tolerant GPIO required',
        actual: false,
        limit: true,
      });
    }

    if (missingPriceCount > 0) {
      warnings.push(`Candidate "${cand.id}" has ${missingPriceCount} BOM unit(s) without INR/USD pricing.`);
    }
    if (missingMassCount > 0) {
      warnings.push(`Candidate "${cand.id}" has ${missingMassCount} BOM unit(s) without catalog massGrams.`);
    }

    intermediate.push({
      id: cand.id,
      name: cand.name,
      boardPartId: inferredBoard?.id ?? null,
      powerPartId: inferredPowerId,
      metrics,
      disqualifications,
    });
  }

  // Normalize across all evaluated candidates (using eligible set when non-empty for fairer scoring)
  const normBase = intermediate.filter((c) => c.disqualifications.length === 0);
  const pool = normBase.length > 0 ? normBase : intermediate;

  const costRange = pool.map((c) => c.metrics.costInr);
  const massRange = pool.map((c) => c.metrics.massGrams);
  const powerRange = pool.map((c) => c.metrics.typicalPowerMw);
  const pinRange = pool.map((c) => c.metrics.pinHeadroom);
  const computeRange = pool.map((c) => c.metrics.computeScoreRaw);
  const wirelessRange = pool.map((c) => c.metrics.wirelessScoreRaw);
  const simRange = pool.map((c) => c.metrics.simSupportScoreRaw);

  const evaluated: EvaluatedCandidate[] = intermediate.map((item) => {
    const eligible = item.disqualifications.length === 0;
    const normalized: NormalizedScores = {
      cost: normalizeAgainst(item.metrics.costInr, costRange, true),
      mass: normalizeAgainst(item.metrics.massGrams, massRange, true),
      power: normalizeAgainst(item.metrics.typicalPowerMw, powerRange, true),
      pinHeadroom: normalizeAgainst(item.metrics.pinHeadroom, pinRange, false),
      compute: normalizeAgainst(item.metrics.computeScoreRaw, computeRange, false),
      wireless: normalizeAgainst(item.metrics.wirelessScoreRaw, wirelessRange, false),
      simSupport: normalizeAgainst(item.metrics.simSupportScoreRaw, simRange, false),
    };

    const weightedScore = round(
      weightsUsed.cost * normalized.cost +
        weightsUsed.mass * normalized.mass +
        weightsUsed.power * normalized.power +
        weightsUsed.pinHeadroom * normalized.pinHeadroom +
        weightsUsed.compute * normalized.compute +
        weightsUsed.wireless * normalized.wireless +
        weightsUsed.simSupport * normalized.simSupport,
    );

    return {
      id: item.id,
      name: item.name,
      boardPartId: item.boardPartId,
      powerPartId: item.powerPartId,
      eligible,
      disqualifications: item.disqualifications,
      metrics: item.metrics,
      normalized,
      weightedScore,
      paretoOptimal: false,
      dominatedBy: [],
      rank: 0,
      rationale: [],
    };
  });

  // Pareto dominance computed strictly among eligible candidates
  const eligibleCandidates = evaluated.filter((c) => c.eligible);
  for (const a of eligibleCandidates) {
    const doms: string[] = [];
    for (const b of eligibleCandidates) {
      if (a.id === b.id) continue;
      if (dominates(b.metrics, a.metrics)) {
        doms.push(b.id);
      }
    }
    a.dominatedBy = doms.sort();
    a.paretoOptimal = doms.length === 0;
  }

  // Deterministic ranking
  evaluated.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (Math.abs(b.weightedScore - a.weightedScore) > EPS) return b.weightedScore - a.weightedScore;
    if (a.paretoOptimal !== b.paretoOptimal) return a.paretoOptimal ? -1 : 1;
    if (Math.abs(a.metrics.costInr - b.metrics.costInr) > EPS) return a.metrics.costInr - b.metrics.costInr;
    return a.id.localeCompare(b.id);
  });

  evaluated.forEach((cand, idx) => {
    cand.rank = idx + 1;
    cand.rationale = buildRationaleLines(cand);
  });

  const paretoFrontierIds = evaluated.filter((c) => c.eligible && c.paretoOptimal).map((c) => c.id);
  const recommendedId = evaluated.find((c) => c.eligible)?.id ?? null;

  return {
    candidates: evaluated,
    ranking: evaluated.map((c) => c.id),
    paretoFrontierIds,
    recommendedId,
    weightsUsed,
    warnings,
  };
}

/**
 * Helper to derive a TradeoffCandidate directly from an existing ProjectDoc.
 */
export function candidateFromProjectDoc(
  doc: ProjectDoc,
  overrides: Partial<Pick<TradeoffCandidate, 'id' | 'name' | 'description' | 'extraCostInr' | 'enclosureMassGrams' | 'tags'>> = {},
): TradeoffCandidate {
  const counts = new Map<string, number>();
  let boardPartId: string | undefined;
  let powerPartId: string | undefined;
  const boardPinUsage = new Set<string>();

  for (const comp of Object.values(doc.components)) {
    counts.set(comp.partId, (counts.get(comp.partId) ?? 0) + 1);
    const part = defaultCatalog.get(comp.partId);
    if (!boardPartId && part?.electrical.boardRules) {
      boardPartId = comp.partId;
    }
    if (!powerPartId && part?.category === 'power') {
      powerPartId = comp.partId;
    }
  }

  for (const net of Object.values(doc.nets)) {
    if (net.kind === 'power' || net.kind === 'ground') continue;
    for (const ref of net.connections) {
      const comp = doc.components[ref.componentId];
      if (comp && comp.partId === boardPartId) {
        boardPinUsage.add(ref.pinId);
      }
    }
  }

  const bom: BomLineItem[] = [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([partId, qty]) => ({ partId, qty }));

  return {
    id: overrides.id ?? doc.id,
    name: overrides.name ?? doc.meta.name,
    description: overrides.description ?? doc.meta.description,
    boardPartId,
    powerPartId,
    bom,
    requiredPins: { digital: boardPinUsage.size },
    extraCostInr: overrides.extraCostInr,
    enclosureMassGrams: overrides.enclosureMassGrams,
    tags: overrides.tags,
  };
}
