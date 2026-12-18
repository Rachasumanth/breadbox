import { describe, expect, it } from 'vitest';
import { summarizeTelemetryLog } from './index.js';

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
