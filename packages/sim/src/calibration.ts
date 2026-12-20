export interface TracePoint {
  /** Timestamp in milliseconds. */
  tMs: number;
  /** Scalar signal value. */
  value: number;
}

export type ChannelKind =
  | 'voltage'
  | 'current'
  | 'pwm'
  | 'angle'
  | 'distance'
  | 'temperature'
  | 'generic';

export interface ChannelTrace {
  channel: string;
  unit?: string;
  kind?: ChannelKind;
  /** Optional nominal load current (A) used to convert voltage sag into an internal resistance delta hint. */
  referenceCurrentA?: number;
  points: TracePoint[];
}

export interface ChannelThresholds {
  maxRmse?: number;
  maxMae?: number;
  maxAbsError?: number;
  minRSquared?: number;
  maxAbsBias?: number;
  maxAbsDriftPerSec?: number;
  minWithinTolerancePct?: number;
  maxAbsLagMs?: number;
  /** Per-sample absolute error threshold used for withinTolerancePct. */
  sampleTolerance?: number;
}

export interface CalibrationOptions {
  /** Estimate lag between measured and simulated traces via bounded cross-correlation. Default: false. */
  estimateLag?: boolean;
  /** Maximum absolute lag search bound in milliseconds. Default: 250. */
  maxLagMs?: number;
  /** Explicit lag step size in milliseconds. Auto-computed when omitted. */
  lagStepMs?: number;
  /** Minimum aligned samples required to mark a comparison valid. Default: 2. */
  minSamples?: number;
  /** Bounds for recommended gain adjustment. Default: [0.5, 2.0]. */
  gainBounds?: [number, number];
  /** Bounds for recommended offset adjustment. Default: [-1000, 1000]. */
  offsetBounds?: [number, number];
  /** Bounds for internal resistance adjustment hint in Ohms. Default: [-5, 5]. */
  resistanceBoundsOhm?: [number, number];
  /** Bounds for efficiency factor hint. Default: [0.1, 1.5]. */
  efficiencyBounds?: [number, number];
  /** Default acceptance thresholds applied to all channels unless overridden. */
  thresholds?: ChannelThresholds;
  /** Channel-specific threshold overrides keyed by channel name. */
  channelThresholds?: Record<string, ChannelThresholds>;
}

export interface ChannelMetrics {
  sampleCount: number;
  overlapStartMs: number;
  overlapEndMs: number;
  rmse: number;
  mae: number;
  maxAbsError: number;
  /** Mean residual (measured - simulated). */
  bias: number;
  /** Coefficient of determination R^2 against aligned simulated trace. */
  rSquared: number;
  /** Linear slope of residual (measured - simulated) over time in units/sec. */
  driftPerSec: number;
  /** Percentage of aligned samples within sampleTolerance (0-100). */
  withinTolerancePct: number;
  /** Absolute sample tolerance used for withinTolerancePct. */
  sampleTolerance: number;
}

export interface CalibrationRecommendation {
  /** Recommended multiplicative gain so gain * simulated + offset ≈ measured. */
  gain: number;
  /** Recommended additive offset so gain * simulated + offset ≈ measured. */
  offset: number;
  /** Estimated latency lag in ms (positive means measured lags simulated). */
  latencyLagMs: number;
  /** Pearson correlation achieved at the estimated lag. */
  lagCorrelation: number;
  /** Optional internal resistance adjustment hint (Ohms) for voltage channels with referenceCurrentA. */
  internalResistanceHintOhm?: number;
  /** Optional multiplicative efficiency hint (e.g., regulator/driver efficiency ratio). */
  efficiencyHint?: number;
  /** Human-readable calibration notes. */
  notes: string[];
}

export interface AlignedSample {
  tMs: number;
  simulated: number;
  measured: number;
  error: number;
}

export type ChannelStatus = 'ok' | 'empty' | 'no_overlap' | 'insufficient_samples';

export interface ChannelDiffReport {
  channel: string;
  unit?: string;
  status: ChannelStatus;
  passed: boolean;
  failures: string[];
  metrics: ChannelMetrics | null;
  recommendation: CalibrationRecommendation;
  aligned: AlignedSample[];
}

export interface CalibrationReport {
  passed: boolean;
  totalChannels: number;
  evaluatedChannels: number;
  passedChannels: number;
  failedChannels: number;
  channels: ChannelDiffReport[];
}

const EPS = 1e-12;
const DEFAULT_SAMPLE_TOLERANCE = 0.05;
const DEFAULT_MAX_LAG_MS = 250;
const MAX_LAG_STEPS = 200;
const MAX_CORR_SAMPLES = 256;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (min > max) return value;
  return Math.max(min, Math.min(max, value));
}

function cleanTrace(points: TracePoint[]): TracePoint[] {
  const finite = points.filter(
    (p) => Number.isFinite(p.tMs) && Number.isFinite(p.value),
  );
  if (finite.length === 0) return [];
  finite.sort((a, b) => a.tMs - b.tMs);

  // Deduplicate identical timestamps by averaging their values.
  const merged: TracePoint[] = [];
  let i = 0;
  while (i < finite.length) {
    const t = finite[i].tMs;
    let sum = finite[i].value;
    let count = 1;
    i++;
    while (i < finite.length && finite[i].tMs === t) {
      sum += finite[i].value;
      count++;
      i++;
    }
    merged.push({ tMs: t, value: sum / count });
  }
  return merged;
}

function interpolateAt(trace: TracePoint[], tMs: number): number {
  const n = trace.length;
  if (n === 0) return NaN;
  if (n === 1 || tMs <= trace[0].tMs) return trace[0].value;
  if (tMs >= trace[n - 1].tMs) return trace[n - 1].value;

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (trace[mid].tMs <= tMs) lo = mid;
    else hi = mid;
  }
  const p0 = trace[lo];
  const p1 = trace[hi];
  const dt = p1.tMs - p0.tMs;
  if (dt <= 0) return p0.value;
  const alpha = (tMs - p0.tMs) / dt;
  return p0.value + alpha * (p1.value - p0.value);
}

function medianStepMs(trace: TracePoint[]): number {
  if (trace.length < 2) return 0;
  const steps: number[] = [];
  for (let i = 1; i < trace.length; i++) {
    const dt = trace[i].tMs - trace[i - 1].tMs;
    if (dt > 0) steps.push(dt);
  }
  if (steps.length === 0) return 0;
  steps.sort((a, b) => a - b);
  return steps[Math.floor(steps.length / 2)];
}

function pearsonCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }
  if (varA <= EPS || varB <= EPS) return 0;
  return cov / Math.sqrt(varA * varB);
}

function estimateLagByCrossCorrelation(
  sim: TracePoint[],
  meas: TracePoint[],
  maxLagMs: number,
  explicitStepMs: number | undefined,
  minSamples: number,
): { lagMs: number; correlation: number } {
  const bound = Math.max(0, Number.isFinite(maxLagMs) ? maxLagMs : DEFAULT_MAX_LAG_MS);
  if (bound <= 0 || sim.length < 2 || meas.length < 2) {
    return { lagMs: 0, correlation: 0 };
  }

  const simStep = medianStepMs(sim);
  const measStep = medianStepMs(meas);
  const naturalStep = Math.min(
    simStep > 0 ? simStep : Infinity,
    measStep > 0 ? measStep : Infinity,
  );
  let stepMs =
    explicitStepMs && Number.isFinite(explicitStepMs) && explicitStepMs > 0
      ? explicitStepMs
      : Number.isFinite(naturalStep)
        ? naturalStep
        : bound / 20;

  if ((2 * bound) / stepMs > MAX_LAG_STEPS) {
    stepMs = (2 * bound) / MAX_LAG_STEPS;
  }
  if (stepMs <= 0) return { lagMs: 0, correlation: 0 };

  const simStart = sim[0].tMs;
  const simEnd = sim[sim.length - 1].tMs;
  const measStart = meas[0].tMs;
  const measEnd = meas[meas.length - 1].tMs;

  const evalCorr = (lagMs: number): number | null => {
    const start = Math.max(simStart + lagMs, measStart);
    const end = Math.min(simEnd + lagMs, measEnd);
    if (end <= start) return null;
    const span = end - start;
    const sampleDt = Math.max(stepMs, span / MAX_CORR_SAMPLES);
    const count = Math.floor(span / sampleDt) + 1;
    if (count < Math.max(3, minSamples)) return null;

    const simVals: number[] = [];
    const measVals: number[] = [];
    for (let i = 0; i < count; i++) {
      const t = i === count - 1 ? end : start + i * sampleDt;
      simVals.push(interpolateAt(sim, t - lagMs));
      measVals.push(interpolateAt(meas, t));
    }
    return pearsonCorrelation(simVals, measVals);
  };

  let bestLag = 0;
  const zeroCorr = evalCorr(0);
  let bestCorr = zeroCorr ?? -Infinity;

  const steps = Math.floor(bound / stepMs);
  for (let k = -steps; k <= steps; k++) {
    if (k === 0) continue;
    const lag = Math.round(k * stepMs * 1e6) / 1e6;
    const corr = evalCorr(lag);
    if (corr === null || !Number.isFinite(corr)) continue;
    if (
      corr > bestCorr + 1e-6 ||
      (Math.abs(corr - bestCorr) <= 1e-6 && Math.abs(lag) < Math.abs(bestLag))
    ) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (!Number.isFinite(bestCorr)) {
    return { lagMs: 0, correlation: 0 };
  }
  return { lagMs: bestLag, correlation: bestCorr };
}

function alignTraces(
  sim: TracePoint[],
  meas: TracePoint[],
  lagMs: number,
): AlignedSample[] {
  if (sim.length === 0 || meas.length === 0) return [];
  const start = Math.max(sim[0].tMs + lagMs, meas[0].tMs);
  const end = Math.min(sim[sim.length - 1].tMs + lagMs, meas[meas.length - 1].tMs);
  if (end < start) return [];

  const timestamps: number[] = [];
  for (const p of meas) {
    if (p.tMs >= start && p.tMs <= end) timestamps.push(p.tMs);
  }
  for (const p of sim) {
    const shifted = p.tMs + lagMs;
    if (shifted >= start && shifted <= end) timestamps.push(shifted);
  }
  timestamps.sort((a, b) => a - b);

  const uniqueTs: number[] = [];
  for (const t of timestamps) {
    if (uniqueTs.length === 0 || Math.abs(t - uniqueTs[uniqueTs.length - 1]) > 1e-9) {
      uniqueTs.push(t);
    }
  }

  return uniqueTs.map((tMs) => {
    const simulated = interpolateAt(sim, tMs - lagMs);
    const measured = interpolateAt(meas, tMs);
    return {
      tMs,
      simulated,
      measured,
      error: measured - simulated,
    };
  });
}

function computeDriftPerSec(aligned: AlignedSample[]): number {
  const n = aligned.length;
  if (n < 2) return 0;
  const t0 = aligned[0].tMs;
  let sumT = 0;
  let sumE = 0;
  for (const s of aligned) {
    sumT += (s.tMs - t0) / 1000;
    sumE += s.error;
  }
  const meanT = sumT / n;
  const meanE = sumE / n;
  let num = 0;
  let den = 0;
  for (const s of aligned) {
    const dt = (s.tMs - t0) / 1000 - meanT;
    num += dt * (s.error - meanE);
    den += dt * dt;
  }
  return den <= EPS ? 0 : num / den;
}

function isVoltageLike(trace: ChannelTrace): boolean {
  if (trace.kind === 'voltage') return true;
  if (trace.unit && /^m?v$/i.test(trace.unit.trim())) return true;
  return /\b(volt|voltage|vbat|vcc|vin|rail|5v|3v3)\b/i.test(trace.channel);
}

function isCurrentOrPowerLike(trace: ChannelTrace): boolean {
  if (trace.kind === 'current') return true;
  if (trace.unit && /^(m?a|m?w)$/i.test(trace.unit.trim())) return true;
  return /\b(curr|current|amp|power|watt)\b/i.test(trace.channel);
}

/**
 * Aligns simulated and measured traces for a single channel, computes error metrics,
 * recommends bounded calibration adjustments, and validates acceptance thresholds.
 */
export function analyzeChannelTrace(
  simulated: ChannelTrace,
  measured: ChannelTrace,
  options: CalibrationOptions = {},
): ChannelDiffReport {
  const simClean = cleanTrace(simulated.points);
  const measClean = cleanTrace(measured.points);
  const thresholds: ChannelThresholds = {
    ...options.thresholds,
    ...(options.channelThresholds?.[simulated.channel] ?? {}),
  };
  const minSamples = Math.max(1, Math.floor(options.minSamples ?? 2));
  const [gainMin, gainMax] = options.gainBounds ?? [0.5, 2.0];
  const [offsetMin, offsetMax] = options.offsetBounds ?? [-1000, 1000];
  const [rMin, rMax] = options.resistanceBoundsOhm ?? [-5, 5];
  const [effMin, effMax] = options.efficiencyBounds ?? [0.1, 1.5];

  const baseRec: CalibrationRecommendation = {
    gain: 1,
    offset: 0,
    latencyLagMs: 0,
    lagCorrelation: 0,
    notes: [],
  };

  if (simClean.length === 0 || measClean.length === 0) {
    const reason =
      simClean.length === 0 && measClean.length === 0
        ? 'Both simulated and measured traces have no finite samples.'
        : simClean.length === 0
          ? 'Simulated trace has no finite samples.'
          : 'Measured trace has no finite samples.';
    return {
      channel: simulated.channel,
      unit: simulated.unit ?? measured.unit,
      status: 'empty',
      passed: false,
      failures: [reason],
      metrics: null,
      recommendation: { ...baseRec, notes: [reason] },
      aligned: [],
    };
  }

  let lagMs = 0;
  let lagCorrelation = 0;
  if (options.estimateLag) {
    const est = estimateLagByCrossCorrelation(
      simClean,
      measClean,
      options.maxLagMs ?? DEFAULT_MAX_LAG_MS,
      options.lagStepMs,
      minSamples,
    );
    lagMs = est.lagMs;
    lagCorrelation = est.correlation;
  }

  const aligned = alignTraces(simClean, measClean, lagMs);
  if (aligned.length === 0) {
    const reason = 'Simulated and measured traces have no overlapping time domain.';
    return {
      channel: simulated.channel,
      unit: simulated.unit ?? measured.unit,
      status: 'no_overlap',
      passed: false,
      failures: [reason],
      metrics: null,
      recommendation: { ...baseRec, notes: [reason] },
      aligned: [],
    };
  }

  if (aligned.length < minSamples) {
    const reason = `Only ${aligned.length} overlapping sample(s); need at least ${minSamples}.`;
    return {
      channel: simulated.channel,
      unit: simulated.unit ?? measured.unit,
      status: 'insufficient_samples',
      passed: false,
      failures: [reason],
      metrics: null,
      recommendation: { ...baseRec, notes: [reason] },
      aligned,
    };
  }

  const n = aligned.length;
  const sampleTolerance =
    thresholds.sampleTolerance !== undefined &&
    Number.isFinite(thresholds.sampleTolerance) &&
    thresholds.sampleTolerance >= 0
      ? thresholds.sampleTolerance
      : DEFAULT_SAMPLE_TOLERANCE;

  let sumSim = 0;
  let sumMeas = 0;
  let sumErr = 0;
  let sumAbsErr = 0;
  let sumSqErr = 0;
  let maxAbsError = 0;
  let withinCount = 0;

  for (const s of aligned) {
    const absErr = Math.abs(s.error);
    sumSim += s.simulated;
    sumMeas += s.measured;
    sumErr += s.error;
    sumAbsErr += absErr;
    sumSqErr += s.error * s.error;
    if (absErr > maxAbsError) maxAbsError = absErr;
    if (absErr <= sampleTolerance + EPS) withinCount++;
  }

  const meanSim = sumSim / n;
  const meanMeas = sumMeas / n;
  const bias = sumErr / n;
  const mae = sumAbsErr / n;
  const rmse = Math.sqrt(sumSqErr / n);
  const withinTolerancePct = (withinCount / n) * 100;
  const driftPerSec = computeDriftPerSec(aligned);

  let ssTot = 0;
  let varSim = 0;
  let cov = 0;
  for (const s of aligned) {
    const ds = s.simulated - meanSim;
    const dm = s.measured - meanMeas;
    ssTot += dm * dm;
    varSim += ds * ds;
    cov += ds * dm;
  }

  let rSquared: number;
  if (ssTot <= EPS) {
    rSquared = sumSqErr <= EPS ? 1 : 0;
  } else {
    rSquared = Math.max(0, 1 - sumSqErr / ssTot);
  }

  if (!options.estimateLag && varSim > EPS && ssTot > EPS) {
    lagCorrelation = cov / Math.sqrt(varSim * ssTot);
  }

  const metrics: ChannelMetrics = {
    sampleCount: n,
    overlapStartMs: aligned[0].tMs,
    overlapEndMs: aligned[n - 1].tMs,
    rmse,
    mae,
    maxAbsError,
    bias,
    rSquared,
    driftPerSec,
    withinTolerancePct,
    sampleTolerance,
  };

  // Bounded OLS gain/offset adjustment: measured ≈ gain * simulated + offset
  const rawGain = varSim > EPS ? cov / varSim : 1;
  const gain = clamp(rawGain, gainMin, gainMax);
  const rawOffset = meanMeas - gain * meanSim;
  const offset = clamp(rawOffset, offsetMin, offsetMax);

  const notes: string[] = [];
  if (Math.abs(gain - rawGain) > 1e-6) {
    notes.push(`Gain clamped from ${rawGain.toFixed(3)} to [${gainMin}, ${gainMax}].`);
  }
  if (Math.abs(offset - rawOffset) > 1e-6) {
    notes.push(`Offset clamped from ${rawOffset.toFixed(3)} to [${offsetMin}, ${offsetMax}].`);
  }
  if (Math.abs(lagMs) > 0) {
    notes.push(
      lagMs > 0
        ? `Measured trace lags simulated by ~${lagMs.toFixed(2)} ms (r=${lagCorrelation.toFixed(3)}).`
        : `Measured trace leads simulated by ~${Math.abs(lagMs).toFixed(2)} ms (r=${lagCorrelation.toFixed(3)}).`,
    );
  }

  let internalResistanceHintOhm: number | undefined;
  let efficiencyHint: number | undefined;
  const refCurrent = measured.referenceCurrentA ?? simulated.referenceCurrentA;
  const voltageChannel = isVoltageLike(simulated) || isVoltageLike(measured);
  const currentChannel = isCurrentOrPowerLike(simulated) || isCurrentOrPowerLike(measured);

  if (voltageChannel) {
    if (refCurrent !== undefined && Number.isFinite(refCurrent) && refCurrent > EPS) {
      // Negative voltage bias (measured < simulated) implies higher real internal resistance: ΔR = -bias / I.
      const rawDeltaR = -bias / refCurrent;
      internalResistanceHintOhm = clamp(rawDeltaR, rMin, rMax);
      notes.push(
        `Voltage bias ${bias.toFixed(3)} V at ${refCurrent.toFixed(2)} A suggests R_int adjustment of ${internalResistanceHintOhm.toFixed(3)} Ω.`,
      );
    }
    if (Math.abs(meanSim) > 0.1) {
      efficiencyHint = clamp(meanMeas / meanSim, effMin, effMax);
    }
  } else if (currentChannel && Math.abs(meanSim) > EPS) {
    efficiencyHint = clamp(meanMeas / meanSim, effMin, effMax);
    notes.push(
      `Current/power ratio suggests efficiency/load multiplier of ${efficiencyHint.toFixed(3)}.`,
    );
  }

  const recommendation: CalibrationRecommendation = {
    gain,
    offset,
    latencyLagMs: lagMs,
    lagCorrelation,
    ...(internalResistanceHintOhm !== undefined ? { internalResistanceHintOhm } : {}),
    ...(efficiencyHint !== undefined ? { efficiencyHint } : {}),
    notes,
  };

  // Acceptance threshold checks
  const failures: string[] = [];
  if (thresholds.maxRmse !== undefined && rmse > thresholds.maxRmse) {
    failures.push(`RMSE ${rmse.toFixed(4)} exceeds max ${thresholds.maxRmse}.`);
  }
  if (thresholds.maxMae !== undefined && mae > thresholds.maxMae) {
    failures.push(`MAE ${mae.toFixed(4)} exceeds max ${thresholds.maxMae}.`);
  }
  if (thresholds.maxAbsError !== undefined && maxAbsError > thresholds.maxAbsError) {
    failures.push(`maxAbsError ${maxAbsError.toFixed(4)} exceeds max ${thresholds.maxAbsError}.`);
  }
  if (thresholds.minRSquared !== undefined && rSquared < thresholds.minRSquared) {
    failures.push(`R^2 ${rSquared.toFixed(4)} is below min ${thresholds.minRSquared}.`);
  }
  if (thresholds.maxAbsBias !== undefined && Math.abs(bias) > thresholds.maxAbsBias) {
    failures.push(`|bias| ${Math.abs(bias).toFixed(4)} exceeds max ${thresholds.maxAbsBias}.`);
  }
  if (
    thresholds.maxAbsDriftPerSec !== undefined &&
    Math.abs(driftPerSec) > thresholds.maxAbsDriftPerSec
  ) {
    failures.push(
      `|driftPerSec| ${Math.abs(driftPerSec).toFixed(4)} exceeds max ${thresholds.maxAbsDriftPerSec}.`,
    );
  }
  if (
    thresholds.minWithinTolerancePct !== undefined &&
    withinTolerancePct < thresholds.minWithinTolerancePct
  ) {
    failures.push(
      `withinTolerancePct ${withinTolerancePct.toFixed(1)}% is below min ${thresholds.minWithinTolerancePct}%.`,
    );
  }
  if (thresholds.maxAbsLagMs !== undefined && Math.abs(lagMs) > thresholds.maxAbsLagMs) {
    failures.push(`|lagMs| ${Math.abs(lagMs).toFixed(2)} exceeds max ${thresholds.maxAbsLagMs}.`);
  }

  return {
    channel: simulated.channel,
    unit: simulated.unit ?? measured.unit,
    status: 'ok',
    passed: failures.length === 0,
    failures,
    metrics,
    recommendation,
    aligned,
  };
}

/**
 * Compares matched channels across simulated and measured HIL trace sets.
 */
export function compareHilTraces(
  simulated: ChannelTrace[],
  measured: ChannelTrace[],
  options: CalibrationOptions = {},
): CalibrationReport {
  const measByChannel = new Map<string, ChannelTrace>();
  for (const m of measured) measByChannel.set(m.channel, m);

  const channels: ChannelDiffReport[] = [];
  for (const sim of simulated) {
    const meas = measByChannel.get(sim.channel);
    if (!meas) {
      channels.push({
        channel: sim.channel,
        unit: sim.unit,
        status: 'empty',
        passed: false,
        failures: [`No measured trace found for channel "${sim.channel}".`],
        metrics: null,
        recommendation: {
          gain: 1,
          offset: 0,
          latencyLagMs: 0,
          lagCorrelation: 0,
          notes: ['Missing measured channel trace.'],
        },
        aligned: [],
      });
      continue;
    }
    channels.push(analyzeChannelTrace(sim, meas, options));
  }

  const evaluatedChannels = channels.filter((c) => c.status === 'ok').length;
  const passedChannels = channels.filter((c) => c.passed).length;
  const failedChannels = channels.length - passedChannels;

  return {
    passed: failedChannels === 0 && channels.length > 0,
    totalChannels: channels.length,
    evaluatedChannels,
    passedChannels,
    failedChannels,
    channels,
  };
}
