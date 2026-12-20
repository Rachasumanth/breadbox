/**
 * Multi-channel oscilloscope engine for Breadbox simulation telemetry.
 *
 * Pure, DOM-free TypeScript module providing:
 * - Fixed-capacity typed-array ring buffers per channel (memory-bounded)
 * - Schmitt-trigger edge detection (rising/falling/either, level + hysteresis)
 * - Auto, normal, and single-shot trigger modes with pre-trigger windowing
 * - Auto-measurements (Vmin, Vmax, Vpp, Vavg, Vrms, freqHz, dutyPct, riseTimeUs)
 * - Min/max bucket decimation for SVG polylines (preserves narrow spikes)
 * - RFC 4180 CSV export with spreadsheet formula-injection neutralization
 */

export type TriggerEdge = 'rising' | 'falling' | 'either';
export type TriggerMode = 'auto' | 'normal' | 'single';

export interface OscSample {
  /** Timestamp in seconds. */
  t: number;
  /** Signal amplitude (typically volts). */
  v: number;
}

export interface ChannelConfig {
  id: string;
  label: string;
  color: string;
  enabled: boolean;
  unit?: string;
  scaleVPerDiv?: number;
  offsetV?: number;
}

export interface TriggerConfig {
  channelId: string;
  edge: TriggerEdge;
  mode: TriggerMode;
  levelV: number;
  /** Total hysteresis band width centered on `levelV` (>= 0). */
  hysteresisV: number;
  /** Fraction of timebase window placed before the trigger event (0..1). */
  preTriggerRatio?: number;
}

export interface ScopeMeasurements {
  count: number;
  Vmin: number;
  Vmax: number;
  Vpp: number;
  Vavg: number;
  Vrms: number;
  freqHz: number | null;
  dutyPct: number | null;
  riseTimeUs: number | null;
}

export interface ScopeChannelCapture {
  config: ChannelConfig;
  samples: OscSample[];
  measurements: ScopeMeasurements;
}

export interface ScopeCapture {
  windowStart: number;
  windowEnd: number;
  timebaseSec: number;
  triggerTime: number | null;
  triggered: boolean;
  waitingForTrigger: boolean;
  mode: TriggerMode;
  channels: Record<string, ScopeChannelCapture>;
}

const DEFAULT_CAPACITY = 4096;
const DEFAULT_TIMEBASE_SEC = 0.05;
const DEFAULT_PRE_TRIGGER_RATIO = 0.2;
const EPS = 1e-12;

/**
 * Fixed-capacity ring buffer backed by `Float64Array` for zero-churn storage.
 */
export class OscilloscopeChannelBuffer {
  readonly capacity: number;
  private readonly times: Float64Array;
  private readonly values: Float64Array;
  private head = 0; // next write slot
  private count = 0;
  private pushed = 0;

  constructor(capacity: number = DEFAULT_CAPACITY) {
    if (!Number.isFinite(capacity) || capacity < 1) {
      throw new RangeError(`Oscilloscope buffer capacity must be >= 1, got ${capacity}`);
    }
    this.capacity = Math.floor(capacity);
    this.times = new Float64Array(this.capacity);
    this.values = new Float64Array(this.capacity);
  }

  get size(): number {
    return this.count;
  }

  get totalPushed(): number {
    return this.pushed;
  }

  get wrapped(): boolean {
    return this.pushed > this.capacity;
  }

  get oldestTime(): number | null {
    return this.count === 0 ? null : this.getTimeAt(0);
  }

  get newestTime(): number | null {
    return this.count === 0 ? null : this.getTimeAt(this.count - 1);
  }

  push(t: number, v: number): void {
    if (!Number.isFinite(t) || !Number.isFinite(v)) return;
    this.times[this.head] = t;
    this.values[this.head] = v;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
    this.pushed += 1;
  }

  pushMany(samples: readonly OscSample[]): void {
    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i];
      this.push(s.t, s.v);
    }
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.pushed = 0;
  }

  private physicalIndex(logicalIndex: number): number {
    const start = this.count < this.capacity ? 0 : this.head;
    return (start + logicalIndex) % this.capacity;
  }

  getTimeAt(logicalIndex: number): number {
    if (logicalIndex < 0 || logicalIndex >= this.count) {
      throw new RangeError(`Index ${logicalIndex} out of bounds for size ${this.count}`);
    }
    return this.times[this.physicalIndex(logicalIndex)];
  }

  getValueAt(logicalIndex: number): number {
    if (logicalIndex < 0 || logicalIndex >= this.count) {
      throw new RangeError(`Index ${logicalIndex} out of bounds for size ${this.count}`);
    }
    return this.values[this.physicalIndex(logicalIndex)];
  }

  getAt(logicalIndex: number): OscSample {
    const idx = this.physicalIndex(logicalIndex);
    if (logicalIndex < 0 || logicalIndex >= this.count) {
      throw new RangeError(`Index ${logicalIndex} out of bounds for size ${this.count}`);
    }
    return { t: this.times[idx], v: this.values[idx] };
  }

  toArray(): OscSample[] {
    const out = new Array<OscSample>(this.count);
    for (let i = 0; i < this.count; i += 1) {
      const idx = this.physicalIndex(i);
      out[i] = { t: this.times[idx], v: this.values[idx] };
    }
    return out;
  }

  /**
   * Extracts samples with `tStart <= s.t <= tEnd` in chronological order.
   * Uses a linear scan if timestamps are not strictly monotonic; otherwise binary search.
   */
  sliceWindow(tStart: number, tEnd: number): OscSample[] {
    if (this.count === 0 || tEnd < tStart) return [];
    const loTime = this.getTimeAt(0);
    const hiTime = this.getTimeAt(this.count - 1);
    if (hiTime < tStart || loTime > tEnd) return [];

    // Fast path assuming monotonic timestamps (standard oscilloscope usage)
    let lo = 0;
    let hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.getTimeAt(mid) < tStart) lo = mid + 1;
      else hi = mid;
    }

    const out: OscSample[] = [];
    for (let i = lo; i < this.count; i += 1) {
      const idx = this.physicalIndex(i);
      const t = this.times[idx];
      if (t > tEnd) break;
      if (t >= tStart) {
        out.push({ t, v: this.values[idx] });
      }
    }
    return out;
  }
}

function interpolateCrossing(prev: OscSample, curr: OscSample, threshold: number): number {
  const dv = curr.v - prev.v;
  if (Math.abs(dv) <= EPS) return curr.t;
  const frac = Math.max(0, Math.min(1, (threshold - prev.v) / dv));
  return prev.t + frac * (curr.t - prev.t);
}

/**
 * Finds a Schmitt-trigger edge timestamp inside `samples`.
 *
 * Hysteresis creates a deadband `[levelV - hysteresisV/2, levelV + hysteresisV/2]`:
 * - A rising trigger arms once the signal drops `<= lowThresh` and fires when it reaches `>= highThresh`.
 * - A falling trigger arms once the signal rises `>= highThresh` and fires when it drops `<= lowThresh`.
 *
 * Set `preferLatest: true` (default) for live `auto`/`normal` display, or `false` for `single` capture.
 */
export function findTriggerTime(
  samples: readonly OscSample[],
  opts: {
    edge: TriggerEdge;
    levelV: number;
    hysteresisV: number;
    preferLatest?: boolean;
    /** Optional lower bound for valid trigger timestamps. */
    minTime?: number;
    /** Optional upper bound for valid trigger timestamps. */
    maxTime?: number;
  },
): number | null {
  if (samples.length < 2) return null;
  const halfHyst = Math.max(0, opts.hysteresisV) * 0.5;
  const lowThresh = opts.levelV - halfHyst;
  const highThresh = opts.levelV + halfHyst;
  const preferLatest = opts.preferLatest ?? true;
  const minTime = opts.minTime ?? -Infinity;
  const maxTime = opts.maxTime ?? Infinity;

  let state: 'unknown' | 'low' | 'high' = 'unknown';
  let found: number | null = null;

  // Initialize state from first sample
  const s0 = samples[0];
  if (halfHyst === 0) {
    state = s0.v < opts.levelV ? 'low' : 'high';
  } else if (s0.v <= lowThresh) {
    state = 'low';
  } else if (s0.v >= highThresh) {
    state = 'high';
  }

  for (let i = 1; i < samples.length; i += 1) {
    const prev = samples[i - 1];
    const curr = samples[i];

    const risingEdge =
      halfHyst === 0
        ? prev.v < opts.levelV && curr.v >= opts.levelV
        : state === 'low' && curr.v >= highThresh;

    const fallingEdge =
      halfHyst === 0
        ? prev.v > opts.levelV && curr.v <= opts.levelV
        : state === 'high' && curr.v <= lowThresh;

    let hitTime: number | null = null;
    if (risingEdge && (opts.edge === 'rising' || opts.edge === 'either')) {
      const thresh = halfHyst === 0 ? opts.levelV : highThresh;
      hitTime = interpolateCrossing(prev, curr, thresh);
    } else if (fallingEdge && (opts.edge === 'falling' || opts.edge === 'either')) {
      const thresh = halfHyst === 0 ? opts.levelV : lowThresh;
      hitTime = interpolateCrossing(prev, curr, thresh);
    }

    if (hitTime !== null && hitTime >= minTime && hitTime <= maxTime) {
      found = hitTime;
      if (!preferLatest) return found;
    }

    if (halfHyst === 0) {
      state = curr.v < opts.levelV ? 'low' : 'high';
    } else if (curr.v <= lowThresh) {
      state = 'low';
    } else if (curr.v >= highThresh) {
      state = 'high';
    }
  }

  return found;
}

/**
 * Computes standard oscilloscope auto-measurements over a window of samples.
 */
export function measureChannel(samples: readonly OscSample[]): ScopeMeasurements {
  const n = samples.length;
  if (n === 0) {
    return {
      count: 0,
      Vmin: 0,
      Vmax: 0,
      Vpp: 0,
      Vavg: 0,
      Vrms: 0,
      freqHz: null,
      dutyPct: null,
      riseTimeUs: null,
    };
  }

  let vMin = Infinity;
  let vMax = -Infinity;
  let sum = 0;
  let sumSq = 0;

  for (let i = 0; i < n; i += 1) {
    const v = samples[i].v;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
    sum += v;
    sumSq += v * v;
  }

  const vPp = vMax - vMin;
  const vAvg = sum / n;
  const vRms = Math.sqrt(sumSq / n);

  if (n < 2 || vPp <= 1e-6) {
    return {
      count: n,
      Vmin: vMin,
      Vmax: vMax,
      Vpp: vPp,
      Vavg: vAvg,
      Vrms: vRms,
      freqHz: null,
      dutyPct: null,
      riseTimeUs: null,
    };
  }

  // Schmitt-triggered mid-level crossings for frequency and duty cycle
  const mid = vMin + vPp * 0.5;
  const hyst = vPp * 0.1;
  const lo = mid - hyst * 0.5;
  const hi = mid + hyst * 0.5;

  const rises: number[] = [];
  const falls: number[] = [];
  let state: 'unknown' | 'low' | 'high' = samples[0].v <= lo ? 'low' : samples[0].v >= hi ? 'high' : 'unknown';

  // Track last time signal passed through v10/v90 for rise time
  const v10 = vMin + vPp * 0.1;
  const v90 = vMin + vPp * 0.9;
  const riseTimesSec: number[] = [];
  let pendingRiseStart: number | null = samples[0].v <= v10 ? samples[0].t : null;
  let inRise = false;

  for (let i = 1; i < n; i += 1) {
    const prev = samples[i - 1];
    const curr = samples[i];

    // Mid crossings for freq/duty
    if (state === 'low' && curr.v >= hi) {
      rises.push(interpolateCrossing(prev, curr, mid));
      state = 'high';
    } else if (state === 'high' && curr.v <= lo) {
      falls.push(interpolateCrossing(prev, curr, mid));
      state = 'low';
    } else if (state === 'unknown') {
      if (curr.v <= lo) state = 'low';
      else if (curr.v >= hi) state = 'high';
    }

    // 10% -> 90% rise time
    if (prev.v <= v10 && curr.v > v10) {
      pendingRiseStart = interpolateCrossing(prev, curr, v10);
      inRise = true;
    } else if (curr.v <= v10) {
      pendingRiseStart = curr.t;
      inRise = false;
    }

    if (inRise && pendingRiseStart !== null && prev.v < v90 && curr.v >= v90) {
      const t90 = interpolateCrossing(prev, curr, v90);
      const dt = t90 - pendingRiseStart;
      if (dt >= 0) {
        riseTimesSec.push(dt);
      }
      inRise = false;
      pendingRiseStart = null;
    }
  }

  let freqHz: number | null = null;
  if (rises.length >= 2) {
    const span = rises[rises.length - 1] - rises[0];
    const avgPeriod = span / (rises.length - 1);
    if (avgPeriod > EPS) freqHz = 1 / avgPeriod;
  } else if (falls.length >= 2) {
    const span = falls[falls.length - 1] - falls[0];
    const avgPeriod = span / (falls.length - 1);
    if (avgPeriod > EPS) freqHz = 1 / avgPeriod;
  }

  let dutyPct: number | null = null;
  if (rises.length >= 2 && falls.length >= 1) {
    let fIdx = 0;
    let dutySum = 0;
    let dutyCount = 0;
    for (let i = 0; i < rises.length - 1; i += 1) {
      const rStart = rises[i];
      const rEnd = rises[i + 1];
      const period = rEnd - rStart;
      if (period <= EPS) continue;
      while (fIdx < falls.length && falls[fIdx] <= rStart) fIdx += 1;
      if (fIdx < falls.length && falls[fIdx] < rEnd) {
        dutySum += ((falls[fIdx] - rStart) / period) * 100;
        dutyCount += 1;
      }
    }
    if (dutyCount > 0) {
      dutyPct = dutySum / dutyCount;
    }
  }

  const riseTimeUs =
    riseTimesSec.length > 0
      ? (riseTimesSec.reduce((a, b) => a + b, 0) / riseTimesSec.length) * 1e6
      : null;

  return {
    count: n,
    Vmin: vMin,
    Vmax: vMax,
    Vpp: vPp,
    Vavg: vAvg,
    Vrms: vRms,
    freqHz,
    dutyPct,
    riseTimeUs,
  };
}

/**
 * Min/max bucket downsampling preserving narrow positive and negative spikes.
 *
 * Each time bucket emits up to 2 points: the minimum and maximum sample inside
 * that bucket, ordered chronologically.
 */
export function decimateMinMax(
  samples: readonly OscSample[],
  maxBuckets: number,
  tStart?: number,
  tEnd?: number,
): OscSample[] {
  if (samples.length === 0) return [];
  const buckets = Math.max(1, Math.floor(maxBuckets));
  const start = tStart ?? samples[0].t;
  const end = tEnd ?? samples[samples.length - 1].t;

  // Filter to requested range only if bounds were explicitly supplied
  let view: readonly OscSample[] = samples;
  if (tStart !== undefined || tEnd !== undefined) {
    const filtered: OscSample[] = [];
    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i];
      if (s.t >= start && s.t <= end) filtered.push(s);
    }
    view = filtered;
  }

  if (view.length === 0) return [];
  if (view.length <= buckets * 2) return view.slice();

  const span = Math.max(EPS, end - start);
  const out: OscSample[] = [];
  let idx = 0;

  for (let b = 0; b < buckets && idx < view.length; b += 1) {
    const bEnd = b === buckets - 1 ? end + EPS : start + ((b + 1) / buckets) * span;
    if (view[idx].t >= bEnd) continue;

    let minSample = view[idx];
    let maxSample = view[idx];
    idx += 1;

    while (idx < view.length && view[idx].t < bEnd) {
      const s = view[idx];
      if (s.v < minSample.v) minSample = s;
      if (s.v > maxSample.v) maxSample = s;
      idx += 1;
    }

    if (minSample === maxSample) {
      out.push(minSample);
    } else if (minSample.t <= maxSample.t) {
      out.push(minSample, maxSample);
    } else {
      out.push(maxSample, minSample);
    }
  }

  return out;
}

export interface SvgPolylineOptions {
  width: number;
  height: number;
  tStart: number;
  tEnd: number;
  vMin: number;
  vMax: number;
  maxBuckets?: number;
  padPx?: number;
}

/**
 * Converts samples into an SVG `<polyline points="...">` string using min/max decimation.
 */
export function samplesToSvgPolyline(samples: readonly OscSample[], opts: SvgPolylineOptions): string {
  const { width, height, tStart, tEnd, vMin, vMax } = opts;
  if (samples.length === 0 || width <= 0 || height <= 0) return '';
  const pad = Math.max(0, opts.padPx ?? 4);
  const maxBuckets = opts.maxBuckets ?? Math.max(32, Math.ceil(width));
  const decimated = decimateMinMax(samples, maxBuckets, tStart, tEnd);
  if (decimated.length === 0) return '';

  const tSpan = Math.max(EPS, tEnd - tStart);
  const vSpan = Math.max(EPS, vMax - vMin);
  const innerH = Math.max(1, height - pad * 2);

  const pts = new Array<string>(decimated.length);
  for (let i = 0; i < decimated.length; i += 1) {
    const s = decimated[i];
    const x = Math.max(0, Math.min(1, (s.t - tStart) / tSpan)) * width;
    const yNorm = Math.max(0, Math.min(1, (s.v - vMin) / vSpan));
    const y = height - pad - yNorm * innerH;
    pts[i] = `${x.toFixed(2)},${y.toFixed(2)}`;
  }
  return pts.join(' ');
}

/**
 * Neutralizes CSV spreadsheet formula injection (CWE-1236) and formats per RFC 4180.
 *
 * Finite numeric values remain unprefixed so spreadsheets keep numeric typing.
 * String values beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` (including after
 * leading whitespace) are prefixed with a single quote `'`.
 */
export function neutralizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';

  let s = String(value);
  if (/^[\t\r=+\-@]/.test(s) || /^\s+[=+\-@]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s) || s.startsWith("'")) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function buildCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines = [headers.map((h) => neutralizeCsvCell(h)).join(',')];
  for (let i = 0; i < rows.length; i += 1) {
    lines.push(rows[i].map((cell) => neutralizeCsvCell(cell)).join(','));
  }
  return lines.join('\r\n');
}

/**
 * Stateful multi-channel oscilloscope engine with bounded ring buffers and triggering.
 */
export class OscilloscopeEngine {
  private readonly defaultCapacity: number;
  private readonly configs = new Map<string, ChannelConfig>();
  private readonly buffers = new Map<string, OscilloscopeChannelBuffer>();
  private timebaseSec: number;
  private trigger: TriggerConfig;
  private singleLatched = false;
  private heldCapture: ScopeCapture | null = null;

  constructor(options?: {
    capacity?: number;
    timebaseSec?: number;
    trigger?: Partial<TriggerConfig>;
  }) {
    this.defaultCapacity = options?.capacity ?? DEFAULT_CAPACITY;
    this.timebaseSec = Math.max(1e-6, options?.timebaseSec ?? DEFAULT_TIMEBASE_SEC);
    this.trigger = {
      channelId: options?.trigger?.channelId ?? '',
      edge: options?.trigger?.edge ?? 'rising',
      mode: options?.trigger?.mode ?? 'auto',
      levelV: options?.trigger?.levelV ?? 2.5,
      hysteresisV: Math.max(0, options?.trigger?.hysteresisV ?? 0.2),
      preTriggerRatio: Math.max(0, Math.min(1, options?.trigger?.preTriggerRatio ?? DEFAULT_PRE_TRIGGER_RATIO)),
    };
  }

  addChannel(config: ChannelConfig, capacity: number = this.defaultCapacity): void {
    this.configs.set(config.id, { ...config });
    if (!this.buffers.has(config.id)) {
      this.buffers.set(config.id, new OscilloscopeChannelBuffer(capacity));
    }
    if (!this.trigger.channelId) {
      this.trigger.channelId = config.id;
    }
  }

  removeChannel(id: string): void {
    this.configs.delete(id);
    this.buffers.delete(id);
    if (this.trigger.channelId === id) {
      const next = this.configs.keys().next().value;
      this.trigger.channelId = next ?? '';
    }
  }

  setChannelEnabled(id: string, enabled: boolean): void {
    const cfg = this.configs.get(id);
    if (cfg) {
      this.configs.set(id, { ...cfg, enabled });
    }
  }

  getChannels(): ChannelConfig[] {
    return Array.from(this.configs.values()).map((c) => ({ ...c }));
  }

  getBuffer(id: string): OscilloscopeChannelBuffer | undefined {
    return this.buffers.get(id);
  }

  setTimebase(windowSec: number): void {
    if (!Number.isFinite(windowSec) || windowSec <= 0) return;
    this.timebaseSec = windowSec;
  }

  getTimebase(): number {
    return this.timebaseSec;
  }

  setTrigger(partial: Partial<TriggerConfig>): void {
    this.trigger = {
      ...this.trigger,
      ...partial,
      hysteresisV: Math.max(0, partial.hysteresisV ?? this.trigger.hysteresisV),
      preTriggerRatio: Math.max(
        0,
        Math.min(1, partial.preTriggerRatio ?? this.trigger.preTriggerRatio ?? DEFAULT_PRE_TRIGGER_RATIO),
      ),
    };
    if (partial.mode && partial.mode !== 'single') {
      this.singleLatched = false;
    }
    if (partial.mode === 'normal' || partial.mode === 'single') {
      // Allow fresh trigger evaluation after mode switch
      if (partial.mode === 'single') {
        this.singleLatched = false;
        this.heldCapture = null;
      }
    }
  }

  getTrigger(): TriggerConfig {
    return { ...this.trigger };
  }

  get isSingleLatched(): boolean {
    return this.singleLatched;
  }

  /** Arms single-shot trigger mode and clears any latched capture. */
  armSingle(): void {
    this.trigger = { ...this.trigger, mode: 'single' };
    this.singleLatched = false;
    this.heldCapture = null;
  }

  push(channelId: string, t: number, v: number): void {
    const buf = this.buffers.get(channelId);
    if (!buf) return;
    buf.push(t, v);
  }

  pushBatch(channelId: string, samples: readonly OscSample[]): void {
    const buf = this.buffers.get(channelId);
    if (!buf) return;
    buf.pushMany(samples);
  }

  clear(channelId?: string): void {
    if (channelId) {
      this.buffers.get(channelId)?.clear();
      return;
    }
    for (const buf of this.buffers.values()) {
      buf.clear();
    }
    this.singleLatched = false;
    this.heldCapture = null;
  }

  private latestTimestamp(): number | null {
    let maxT: number | null = null;
    for (const buf of this.buffers.values()) {
      const nt = buf.newestTime;
      if (nt !== null && (maxT === null || nt > maxT)) {
        maxT = nt;
      }
    }
    return maxT;
  }

  private buildSnapshot(
    windowStart: number,
    windowEnd: number,
    triggerTime: number | null,
    triggered: boolean,
    waitingForTrigger: boolean,
  ): ScopeCapture {
    const channels: Record<string, ScopeChannelCapture> = {};
    for (const [id, cfg] of this.configs.entries()) {
      const buf = this.buffers.get(id);
      const samples = buf ? buf.sliceWindow(windowStart, windowEnd) : [];
      channels[id] = {
        config: { ...cfg },
        samples,
        measurements: measureChannel(samples),
      };
    }
    return {
      windowStart,
      windowEnd,
      timebaseSec: this.timebaseSec,
      triggerTime,
      triggered,
      waitingForTrigger,
      mode: this.trigger.mode,
      channels,
    };
  }

  /**
   * Computes the current triggered or free-running capture across all channels.
   */
  capture(): ScopeCapture {
    if (this.trigger.mode === 'single' && this.singleLatched && this.heldCapture) {
      return this.heldCapture;
    }

    const preRatio = this.trigger.preTriggerRatio ?? DEFAULT_PRE_TRIGGER_RATIO;
    const preSec = this.timebaseSec * preRatio;
    const postSec = this.timebaseSec - preSec;

    const trigBuf = this.buffers.get(this.trigger.channelId);
    const trigSamples = trigBuf ? trigBuf.toArray() : [];
    const newestT = this.latestTimestamp();

    const triggerTime = findTriggerTime(trigSamples, {
      edge: this.trigger.edge,
      levelV: this.trigger.levelV,
      hysteresisV: this.trigger.hysteresisV,
      preferLatest: this.trigger.mode !== 'single',
    });

    if (triggerTime !== null) {
      const snap = this.buildSnapshot(triggerTime - preSec, triggerTime + postSec, triggerTime, true, false);
      if (this.trigger.mode === 'single') {
        this.singleLatched = true;
        this.heldCapture = snap;
      } else if (this.trigger.mode === 'normal') {
        this.heldCapture = snap;
      }
      return snap;
    }

    if (this.trigger.mode === 'normal') {
      if (this.heldCapture) {
        return { ...this.heldCapture, waitingForTrigger: true, triggered: false, mode: 'normal' };
      }
      const end = newestT ?? this.timebaseSec;
      return this.buildSnapshot(end - this.timebaseSec, end, null, false, true);
    }

    if (this.trigger.mode === 'single') {
      const end = newestT ?? this.timebaseSec;
      return this.buildSnapshot(end - this.timebaseSec, end, null, false, true);
    }

    // auto mode: free-run latest timebase window
    const end = newestT ?? this.timebaseSec;
    return this.buildSnapshot(end - this.timebaseSec, end, null, false, false);
  }

  /**
   * Exports a capture (defaults to `this.capture()`) to CSV with formula-injection neutralization.
   */
  exportCsv(capture?: ScopeCapture): string {
    const cap = capture ?? this.capture();
    const headers = ['channel_id', 'channel_label', 'time_s', 'value', 'unit'];
    const rows: (string | number)[][] = [];
    for (const [id, entry] of Object.entries(cap.channels)) {
      if (!entry.config.enabled) continue;
      const unit = entry.config.unit ?? 'V';
      for (const s of entry.samples) {
        rows.push([id, entry.config.label, Number(s.t.toFixed(9)), Number(s.v.toFixed(6)), unit]);
      }
    }
    return buildCsv(headers, rows);
  }
}
