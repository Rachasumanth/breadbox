/**
 * Breadbox HIL telemetry protocol.
 *
 * Firmware prints JSON lines prefixed with `@B:` over USB serial:
 *   @B:{"t":1234,"pins":{"D2":1,"D13":0},"adc":{"A0":512}}
 * The parser tolerates partial chunks and ignores ordinary Serial log lines.
 */

export interface TelemetryFrame {
  t: number;
  pins?: Record<string, number>;
  adc?: Record<string, number>;
}

export type TelemetryEvent =
  | { type: 'frame'; frame: TelemetryFrame }
  | { type: 'pin'; t: number; pin: string; value: number }
  | { type: 'adc'; t: number; channel: string; value: number }
  | { type: 'text'; text: string };

export interface ParseResult {
  events: TelemetryEvent[];
  rest: string;
  latest: TelemetryFrame | null;
}

export const TELEMETRY_PREFIX = '@B:';

export function parseTelemetryChunk(chunk: string, carry = '', latest: TelemetryFrame | null = null): ParseResult {
  const events: TelemetryEvent[] = [];
  let buffer = carry + chunk;
  let lastFrame = latest;
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop() ?? '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!line.startsWith(TELEMETRY_PREFIX)) {
      events.push({ type: 'text', text: line });
      continue;
    }
    try {
      const frame = JSON.parse(line.slice(TELEMETRY_PREFIX.length)) as TelemetryFrame;
      if (typeof frame.t !== 'number') continue;
      lastFrame = frame;
      events.push({ type: 'frame', frame });
      for (const [pin, value] of Object.entries(frame.pins ?? {})) {
        events.push({ type: 'pin', t: frame.t, pin, value: Number(value) });
      }
      for (const [channel, value] of Object.entries(frame.adc ?? {})) {
        events.push({ type: 'adc', t: frame.t, channel, value: Number(value) });
      }
    } catch {
      /* malformed telemetry line — ignore */
    }
  }
  return { events, rest: buffer, latest: lastFrame };
}

/** Generate the Arduino helper header that streams Breadbox telemetry over Serial. */
export function buildTelemetryHeader(digitalPins: number[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], analogPins: number[] = [0, 1, 2, 3]): string {
  const pinList = digitalPins.join(',');
  const adcList = analogPins.join(',');
  return `// Breadbox HIL telemetry helper (auto-generated)
#pragma once
static unsigned long _breadboxLastTelemetry = 0;
static void breadboxTelemetryTick() {
  unsigned long now = millis();
  if (now - _breadboxLastTelemetry < 100) return;
  _breadboxLastTelemetry = now;
  const uint8_t pins[] = {${pinList}};
  const uint8_t adcs[] = {${adcList}};
  Serial.print("@B:{\\"t\\":");
  Serial.print(now);
  Serial.print(",\\"pins\\":{");
  for (uint8_t i = 0; i < sizeof(pins); i++) {
    if (i) Serial.print(",");
    Serial.print("\\"D");
    Serial.print(pins[i]);
    Serial.print("\\":");
    Serial.print(digitalRead(pins[i]));
  }
  Serial.print("},\\"adc\\":{");
  for (uint8_t i = 0; i < sizeof(adcs); i++) {
    if (i) Serial.print(",");
    Serial.print("\\"A");
    Serial.print(adcs[i]);
    Serial.print("\\":");
    Serial.print(analogRead(adcs[i]));
  }
  Serial.println("}}");
}
`;
}

/**
 * Instrument a sketch with HIL telemetry: adds `breadbox_telemetry.h`, includes it,
 * calls `breadboxTelemetryTick()` at the start of loop(), and switches Serial to 115200 baud.
 */
export function instrumentFirmware(files: Record<string, string>, entry: string): Record<string, string> {
  const src = files[entry];
  if (src === undefined) throw new Error(`Entry file "${entry}" not found`);
  if (src.includes('breadbox_telemetry.h')) return files; // already instrumented
  let out = src;
  out = out.replace(/Serial\s*\.\s*begin\s*\(\s*\d+\s*\)/g, 'Serial.begin(115200)');
  const includeLine = '#include "breadbox_telemetry.h"\n';
  // place include after the last leading #include/#define block (or at the top)
  out = includeLine + out;
  out = out.replace(/void\s+loop\s*\(\s*\)\s*\{/, (m) => `${m}\n  breadboxTelemetryTick();`);
  // If the sketch has no Serial.begin at all, add one in setup()
  if (!/Serial\s*\.\s*begin/.test(src)) {
    out = out.replace(/void\s+setup\s*\(\s*\)\s*\{/, (m) => `${m}\n  Serial.begin(115200);`);
  }
  return { ...files, [entry]: out, 'breadbox_telemetry.h': buildTelemetryHeader() };
}

export interface TelemetryComparison {
  matches: boolean;
  diffs: Array<{ key: string; sim: number; real: number }>;
}

/** Compare simulated pin states against the latest HIL telemetry frame. */
export function compareTelemetry(simPins: Record<string, number>, frame: TelemetryFrame | null): TelemetryComparison {
  if (!frame?.pins) return { matches: true, diffs: [] };
  const diffs: TelemetryComparison['diffs'] = [];
  for (const [pin, real] of Object.entries(frame.pins)) {
    if (pin in simPins && simPins[pin] !== real) diffs.push({ key: pin, sim: simPins[pin], real });
  }
  return { matches: diffs.length === 0, diffs };
}

export interface TelemetryLogSummary {
  frames: number;
  textLines: number;
  durationMs: number | null;
  latest: TelemetryFrame | null;
  pinChanges: number;
  adcChannels: string[];
  firstPinValues: Record<string, number>;
  latestPinValues: Record<string, number>;
}

/** Summarize a recorded serial log (e.g. from a pilot bench session or WebSerial capture). */
export function summarizeTelemetryLog(log: string): TelemetryLogSummary {
  // Recorded logs are complete documents: flush a final line even when the user
  // pasted or uploaded a log without a trailing newline.
  const complete = /[\r\n]$/.test(log) ? log : `${log}\n`;
  const parsed = parseTelemetryChunk(complete);
  const frames = parsed.events.filter((e) => e.type === 'frame').map((e) => (e as { type: 'frame'; frame: TelemetryFrame }).frame);
  const latest = parsed.latest;
  const first = frames[0] ?? null;
  const pinChanges = parsed.events.filter((e) => e.type === 'pin').length;
  const adcSet = new Set<string>();
  for (const f of frames) for (const ch of Object.keys(f.adc ?? {})) adcSet.add(ch);
  const durationMs = frames.length >= 2 ? frames[frames.length - 1].t - frames[0].t : null;
  return {
    frames: frames.length,
    textLines: parsed.events.filter((e) => e.type === 'text').length,
    durationMs,
    latest,
    pinChanges,
    adcChannels: [...adcSet].sort(),
    firstPinValues: first?.pins ?? {},
    latestPinValues: latest?.pins ?? {},
  };
}

export type FrameChannelKind = 'pin' | 'adc';
export type FrameChannelStatus = 'match' | 'close' | 'mismatch' | 'sim-only' | 'real-only';

export interface FrameCalibrationThresholds {
  /** Allowed absolute delta for digital pins (0 = exact logic match). */
  pinTolerance: number;
  /** Allowed absolute delta for ADC counts (0..1023). */
  adcTolerance: number;
}

export interface FrameChannelComparison {
  key: string;
  kind: FrameChannelKind;
  sim: number | null;
  real: number | null;
  /** real - sim when both sides are present. */
  delta: number | null;
  status: FrameChannelStatus;
}

export interface FrameCalibrationReport {
  rows: FrameChannelComparison[];
  thresholds: FrameCalibrationThresholds;
  recommendedThresholds: FrameCalibrationThresholds;
  compared: number;
  matched: number;
  mismatched: number;
  passed: boolean;
  notes: string[];
}

export interface FrameCalibrationOptions {
  thresholds?: Partial<FrameCalibrationThresholds>;
  pinTolerance?: number;
  adcTolerance?: number;
}

const DEFAULT_FRAME_PIN_TOLERANCE = 0;
const DEFAULT_FRAME_ADC_TOLERANCE = 25;

function finiteFrameNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Compare the latest simulated MCU pins/ADC snapshot against a real HIL telemetry frame.
 * Digital pins default to exact matching; ADC channels default to a small count tolerance.
 * Channels present on only one side are shown for visibility but do not fail the comparison.
 */
export function compareTelemetryFrames(
  sim: { pins?: Record<string, number>; adc?: Record<string, number> } | null | undefined,
  real: TelemetryFrame | null | undefined,
  options: FrameCalibrationOptions = {},
): FrameCalibrationReport {
  const pinTolerance = Math.max(
    0,
    finiteFrameNumber(options.thresholds?.pinTolerance ?? options.pinTolerance) ?? DEFAULT_FRAME_PIN_TOLERANCE,
  );
  const adcTolerance = Math.max(
    0,
    finiteFrameNumber(options.thresholds?.adcTolerance ?? options.adcTolerance) ?? DEFAULT_FRAME_ADC_TOLERANCE,
  );
  const thresholds: FrameCalibrationThresholds = { pinTolerance, adcTolerance };

  const rows: FrameChannelComparison[] = [];
  const compareGroup = (
    kind: FrameChannelKind,
    simMap: Record<string, number> | undefined,
    realMap: Record<string, number> | undefined,
  ) => {
    const keys = new Set<string>([...Object.keys(simMap ?? {}), ...Object.keys(realMap ?? {})]);
    const tolerance = kind === 'pin' ? pinTolerance : adcTolerance;
    for (const key of keys) {
      const simValue = finiteFrameNumber(simMap?.[key]);
      const realValue = finiteFrameNumber(realMap?.[key]);
      if (simValue === null && realValue === null) continue;
      if (simValue === null) {
        rows.push({ key, kind, sim: null, real: realValue, delta: null, status: 'real-only' });
        continue;
      }
      if (realValue === null) {
        rows.push({ key, kind, sim: simValue, real: null, delta: null, status: 'sim-only' });
        continue;
      }
      const delta = realValue - simValue;
      const absDelta = Math.abs(delta);
      const status: FrameChannelStatus =
        absDelta <= 1e-9 ? 'match' : absDelta <= tolerance + 1e-9 ? 'close' : 'mismatch';
      rows.push({ key, kind, sim: simValue, real: realValue, delta, status });
    }
  };

  compareGroup('pin', sim?.pins, real?.pins);
  compareGroup('adc', sim?.adc, real?.adc);

  const statusRank: Record<FrameChannelStatus, number> = {
    mismatch: 0,
    close: 1,
    match: 2,
    'real-only': 3,
    'sim-only': 4,
  };
  rows.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'pin' ? -1 : 1;
    const rank = statusRank[a.status] - statusRank[b.status];
    if (rank !== 0) return rank;
    return a.key.localeCompare(b.key, undefined, { numeric: true });
  });

  const comparedRows = rows.filter((r) => r.status !== 'sim-only' && r.status !== 'real-only');
  const compared = comparedRows.length;
  const matched = comparedRows.filter((r) => r.status === 'match' || r.status === 'close').length;
  const mismatched = comparedRows.filter((r) => r.status === 'mismatch').length;
  const passed = compared > 0 && mismatched === 0;

  const adcDeltas = rows
    .filter((r) => r.kind === 'adc' && r.delta !== null)
    .map((r) => Math.abs(r.delta as number));
  const maxAdcDelta = adcDeltas.length ? Math.max(...adcDeltas) : 0;
  const recommendedAdcTolerance = adcDeltas.length
    ? Math.min(64, Math.max(10, Math.ceil((maxAdcDelta * 1.5) / 5) * 5))
    : DEFAULT_FRAME_ADC_TOLERANCE;
  const recommendedThresholds: FrameCalibrationThresholds = {
    pinTolerance: 0,
    adcTolerance: recommendedAdcTolerance,
  };

  const notes: string[] = [];
  if (compared === 0) {
    notes.push('No shared pins or ADC channels between the simulated MCU and the HIL frame yet.');
  } else if (mismatched > 0) {
    notes.push(`${mismatched} channel(s) exceed the current tolerance.`);
  } else {
    notes.push(`All ${compared} shared channel(s) are within tolerance.`);
  }
  if (adcDeltas.length > 0) {
    notes.push(`Observed max ADC delta is ${maxAdcDelta} counts; recommended ±${recommendedAdcTolerance} counts.`);
  }

  return {
    rows,
    thresholds,
    recommendedThresholds,
    compared,
    matched,
    mismatched,
    passed,
    notes,
  };
}

export interface TelemetryReplayResult {
  summary: TelemetryLogSummary;
  expected: Record<string, number> | null;
  comparison: TelemetryComparison | null;
  passed: boolean;
  error: string | null;
}

/**
 * Replay a recorded HIL serial log, optionally asserting the latest frame against expected pin values.
 * Mirrors `scripts/hil-replay.ts` so the CLI and the in-app runner agree on PASS/FAIL.
 */
export function replayTelemetryLog(
  log: string,
  expected?: Record<string, number> | string | null,
): TelemetryReplayResult {
  const summary = summarizeTelemetryLog(log ?? '');
  let expectedPins: Record<string, number> | null = null;
  let error: string | null = null;

  if (typeof expected === 'string') {
    const trimmed = expected.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          expectedPins = {};
          for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
            const n = Number(value);
            if (!Number.isFinite(n)) {
              error = `Expected value for "${key}" must be a number.`;
              expectedPins = null;
              break;
            }
            expectedPins[key] = n;
          }
        } else {
          error = 'Expected JSON must be an object like {"D2":1,"D13":1}.';
        }
      } catch {
        error = 'Expected JSON could not be parsed.';
      }
    }
  } else if (expected) {
    expectedPins = { ...expected };
  }

  if (summary.frames === 0) {
    return {
      summary,
      expected: expectedPins,
      comparison: null,
      passed: false,
      error:
        error ??
        'No @B: telemetry frames found. Make sure the firmware includes breadbox_telemetry.h and Serial is at 115200 baud.',
    };
  }
  if (error) {
    return { summary, expected: expectedPins, comparison: null, passed: false, error };
  }
  const comparison = expectedPins ? compareTelemetry(expectedPins, summary.latest) : null;
  return {
    summary,
    expected: expectedPins,
    comparison,
    passed: comparison ? comparison.matches : true,
    error: null,
  };
}
