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
  const parsed = parseTelemetryChunk(log);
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
