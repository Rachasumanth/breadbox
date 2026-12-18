import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { instrumentFirmware, parseTelemetryChunk, compareTelemetry } from '@breadbox/telemetry';
import { compileFirmware } from './compile.js';
import { AvrSimulator } from './runtime.js';

describe('HIL telemetry protocol + firmware instrumentation', () => {
  it('parses streamed @B: JSON frames and ignores ordinary log lines', () => {
    const chunk1 = 'Line follower ready\r\n@B:{"t":100,"pins":{"D2":1,"D13":0},"adc":{"A0":512}}\r\n@B:{"t":200,"pins":{"D2":0,';
    const r1 = parseTelemetryChunk(chunk1);
    expect(r1.events.filter((e) => e.type === 'frame').length).toBe(1);
    expect(r1.events.some((e) => e.type === 'text' && e.text === 'Line follower ready')).toBe(true);
    expect(r1.events.some((e) => e.type === 'pin' && e.pin === 'D2' && e.value === 1)).toBe(true);
    expect(r1.events.some((e) => e.type === 'adc' && e.channel === 'A0' && e.value === 512)).toBe(true);
    expect(r1.latest?.t).toBe(100);
    expect(r1.rest).toBe('@B:{"t":200,"pins":{"D2":0,');

    const r2 = parseTelemetryChunk('"D13":1}}\n', r1.rest, r1.latest);
    expect(r2.latest?.t).toBe(200);
    expect(r2.latest?.pins?.D13).toBe(1);
    expect(r2.events.some((e) => e.type === 'pin' && e.pin === 'D13' && e.value === 1)).toBe(true);
  });

  it('instruments a sketch, compiles it, and streams valid telemetry from the simulated MCU', async () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    const files = instrumentFirmware(doc.firmware.files, doc.firmware.entry);
    expect(files['breadbox_telemetry.h']).toContain('breadboxTelemetryTick');
    expect(files[doc.firmware.entry]).toContain('#include "breadbox_telemetry.h"');
    expect(files[doc.firmware.entry]).toContain('breadboxTelemetryTick();');
    expect(files[doc.firmware.entry]).toContain('Serial.begin(115200)');

    const compiled = await compileFirmware({ board: doc.firmware.board, files, entry: doc.firmware.entry });
    expect(compiled.success, compiled.diagnostics.map((d) => d.message).join('\n')).toBe(true);
    const hex = Buffer.from(compiled.hexBase64!, 'base64').toString('utf8');
    const sim = new AvrSimulator(doc, catalog, hex);
    sim.runMs(400);
    sim.setDigitalInput('ir-left', 'OUT', 1);
    sim.setDigitalInput('ir-right', 'OUT', 1);
    sim.runMs(300);

    const parsed = parseTelemetryChunk(sim.readSerial());
    const frames = parsed.events.filter((e) => e.type === 'frame');
    expect(frames.length).toBeGreaterThanOrEqual(3);
    const latest = parsed.latest!;
    expect(latest.pins?.D2).toBe(1);
    expect(latest.pins?.D3).toBe(1);
    expect(typeof latest.adc?.A0).toBe('number');
    // The simulated pin state matches the telemetry frame (self-consistency of the protocol)
    const cmp = compareTelemetry({ D2: 1, D3: 1, D13: 0 }, latest);
    expect(cmp.matches).toBe(true);
    expect(compareTelemetry({ D2: 0 }, latest).diffs[0].key).toBe('D2');
  }, 30_000);
});
