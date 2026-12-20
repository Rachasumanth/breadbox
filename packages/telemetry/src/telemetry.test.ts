import { describe, expect, it } from 'vitest';
import { compareTelemetryFrames, replayTelemetryLog, summarizeTelemetryLog } from './index.js';

describe('telemetry log summary (HIL replay)', () => {
  it('summarizes frames, duration, pin changes and ADC channels from a recorded log', () => {
    const log = [
      'Booting...',
      '@B:{"t":100,"pins":{"D2":0,"D13":1},"adc":{"A0":300}}',
      'some log line',
      '@B:{"t":200,"pins":{"D2":1,"D13":0},"adc":{"A0":512,"A1":10}}',
      '@B:{"t":300,"pins":{"D2":1,"D13":1},"adc":{"A0":600}}',
      '',
    ].join('\r\n');
    const s = summarizeTelemetryLog(log);
    expect(s.frames).toBe(3);
    expect(s.textLines).toBe(2);
    expect(s.durationMs).toBe(200);
    expect(s.pinChanges).toBe(6);
    expect(s.adcChannels).toEqual(['A0', 'A1']);
    expect(s.firstPinValues).toEqual({ D2: 0, D13: 1 });
    expect(s.latestPinValues).toEqual({ D2: 1, D13: 1 });
    expect(s.latest?.t).toBe(300);
  });

  it('handles logs with no telemetry frames', () => {
    const s = summarizeTelemetryLog('just serial text\r\nno frames here\r\n');
    expect(s.frames).toBe(0);
    expect(s.latest).toBeNull();
    expect(s.durationMs).toBeNull();
  });
});

describe('frame-level HIL calibration (sim vs real)', () => {
  it('reports per-channel sim/real/delta/status for pins and ADC and recommends thresholds', () => {
    const report = compareTelemetryFrames(
      { pins: { D2: 1, D13: 0, D5: 1 }, adc: { A0: 512, A1: 100 } },
      { t: 100, pins: { D2: 1, D13: 1 }, adc: { A0: 520, A1: 300 } },
    );
    const byKey = Object.fromEntries(report.rows.map((r) => [`${r.kind}:${r.key}`, r]));
    expect(byKey['pin:D2']).toMatchObject({ sim: 1, real: 1, delta: 0, status: 'match' });
    expect(byKey['pin:D13']).toMatchObject({ sim: 0, real: 1, delta: 1, status: 'mismatch' });
    expect(byKey['pin:D5']).toMatchObject({ sim: 1, real: null, delta: null, status: 'sim-only' });
    expect(byKey['adc:A0']).toMatchObject({ sim: 512, real: 520, delta: 8, status: 'close' });
    expect(byKey['adc:A1']).toMatchObject({ sim: 100, real: 300, delta: 200, status: 'mismatch' });
    expect(report.compared).toBe(4);
    expect(report.matched).toBe(2);
    expect(report.mismatched).toBe(2);
    expect(report.passed).toBe(false);
    expect(report.recommendedThresholds.pinTolerance).toBe(0);
    expect(report.recommendedThresholds.adcTolerance).toBe(64);
    // Pins sort before ADC channels; mismatches/close/match come before single-sided rows
    expect(report.rows.map((r) => r.key)).toEqual(['D13', 'D2', 'D5', 'A1', 'A0']);
  });

  it('handles a missing HIL frame and passes when shared channels are within tolerance', () => {
    const waiting = compareTelemetryFrames({ pins: { D2: 1 }, adc: { A0: 500 } }, null);
    expect(waiting.compared).toBe(0);
    expect(waiting.passed).toBe(false);
    expect(waiting.rows.every((r) => r.status === 'sim-only')).toBe(true);

    const ok = compareTelemetryFrames(
      { pins: { D2: 1 }, adc: { A0: 512 } },
      { t: 1, pins: { D2: 1 }, adc: { A0: 520 } },
      { adcTolerance: 10 },
    );
    expect(ok.passed).toBe(true);
    expect(ok.rows.find((r) => r.key === 'A0')?.status).toBe('close');
  });
});

describe('in-app HIL replay/assertion runner', () => {
  const log = [
    'Booting...',
    '@B:{"t":100,"pins":{"D2":0,"D13":1},"adc":{"A0":300}}',
    '@B:{"t":200,"pins":{"D2":1,"D13":1},"adc":{"A0":512}}',
  ].join('\n');

  it('reports PASS with frame count when no expectation is supplied', () => {
    const r = replayTelemetryLog(log, '');
    expect(r.passed).toBe(true);
    expect(r.summary.frames).toBe(2);
    expect(r.comparison).toBeNull();
  });

  it('asserts expected pin values against the latest frame', () => {
    const pass = replayTelemetryLog(log, '{"D2":1,"D13":1}');
    expect(pass.passed).toBe(true);
    expect(pass.comparison?.matches).toBe(true);

    const fail = replayTelemetryLog(log, '{"D2":0}');
    expect(fail.passed).toBe(false);
    expect(fail.comparison?.diffs[0]).toMatchObject({ key: 'D2', sim: 0, real: 1 });
  });

  it('fails cleanly for logs without frames or invalid expectation JSON', () => {
    const empty = replayTelemetryLog('just text\n');
    expect(empty.passed).toBe(false);
    expect(empty.error).toContain('No @B: telemetry frames found');

    const bad = replayTelemetryLog(log, '{not json}');
    expect(bad.passed).toBe(false);
    expect(bad.error).toContain('could not be parsed');
  });
});
