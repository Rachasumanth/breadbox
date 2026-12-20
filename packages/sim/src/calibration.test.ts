import { describe, expect, it } from 'vitest';
import { analyzeChannelTrace, compareHilTraces, type ChannelTrace } from './calibration.js';

function makePoints(
  startMs: number,
  endMs: number,
  stepMs: number,
  fn: (tMs: number) => number,
) {
  const pts: Array<{ tMs: number; value: number }> = [];
  for (let t = startMs; t <= endMs; t += stepMs) {
    pts.push({ tMs: t, value: fn(t) });
  }
  return pts;
}

describe('sim-to-real calibration & HIL trace diff analyzer', () => {
  it('returns zero error and R^2 = 1 for identical traces', () => {
    const points = makePoints(0, 1000, 20, (t) => 2.5 + 1.5 * Math.sin((2 * Math.PI * t) / 400));
    const sim: ChannelTrace = { channel: 'motor_v', unit: 'V', kind: 'voltage', points };
    const meas: ChannelTrace = { channel: 'motor_v', unit: 'V', kind: 'voltage', points: [...points] };

    const report = analyzeChannelTrace(sim, meas, {
      thresholds: { maxRmse: 0.01, minRSquared: 0.999, minWithinTolerancePct: 100 },
    });

    expect(report.status).toBe('ok');
    expect(report.passed).toBe(true);
    expect(report.failures).toEqual([]);
    expect(report.metrics).not.toBeNull();
    expect(report.metrics!.rmse).toBeCloseTo(0, 12);
    expect(report.metrics!.mae).toBeCloseTo(0, 12);
    expect(report.metrics!.maxAbsError).toBeCloseTo(0, 12);
    expect(report.metrics!.bias).toBeCloseTo(0, 12);
    expect(report.metrics!.rSquared).toBeCloseTo(1, 12);
    expect(report.metrics!.driftPerSec).toBeCloseTo(0, 12);
    expect(report.metrics!.withinTolerancePct).toBe(100);
    expect(report.recommendation.gain).toBeCloseTo(1, 10);
    expect(report.recommendation.offset).toBeCloseTo(0, 10);
    expect(report.recommendation.latencyLagMs).toBe(0);
  });

  it('recovers positive latency lag via bounded cross-correlation', () => {
    const lagMs = 30;
    const wave = (t: number) => {
      // Smooth localized Gaussian pulse + harmonic so lag peak is unambiguous
      const p1 = Math.exp(-((t - 300) ** 2) / (2 * 35 ** 2));
      const p2 = 0.6 * Math.exp(-((t - 650) ** 2) / (2 * 25 ** 2));
      return 1.0 + 3.0 * p1 + 2.5 * p2;
    };

    const sim: ChannelTrace = {
      channel: 'servo_angle',
      unit: 'deg',
      points: makePoints(0, 1000, 5, (t) => wave(t)),
    };
    const meas: ChannelTrace = {
      channel: 'servo_angle',
      unit: 'deg',
      points: makePoints(0, 1000, 5, (t) => wave(t - lagMs)),
    };

    const report = analyzeChannelTrace(sim, meas, {
      estimateLag: true,
      maxLagMs: 100,
      lagStepMs: 5,
      thresholds: { maxRmse: 0.05, minRSquared: 0.99 },
    });

    expect(report.status).toBe('ok');
    expect(report.passed).toBe(true);
    expect(report.recommendation.latencyLagMs).toBeCloseTo(lagMs, 1);
    expect(report.recommendation.lagCorrelation).toBeGreaterThan(0.999);
    expect(report.metrics!.rmse).toBeCloseTo(0, 4);
  });

  it('recovers negative lag when measured leads simulated', () => {
    const leadMs = -20;
    const wave = (t: number) => Math.exp(-((t - 400) ** 2) / (2 * 40 ** 2));
    const sim: ChannelTrace = {
      channel: 'ir_sig',
      points: makePoints(0, 800, 5, (t) => wave(t)),
    };
    const meas: ChannelTrace = {
      channel: 'ir_sig',
      points: makePoints(0, 800, 5, (t) => wave(t - leadMs)),
    };

    const report = analyzeChannelTrace(sim, meas, { estimateLag: true, maxLagMs: 80, lagStepMs: 5 });
    expect(report.recommendation.latencyLagMs).toBeCloseTo(leadMs, 1);
    expect(report.metrics!.rmse).toBeCloseTo(0, 4);
  });

  it('estimates gain, offset, drift, and internal resistance hint accurately', () => {
    const trueGain = 1.25;
    const trueOffset = -0.35;
    const sim: ChannelTrace = {
      channel: 'rail_5v',
      unit: 'V',
      kind: 'voltage',
      referenceCurrentA: 1.0,
      points: makePoints(0, 1000, 10, (t) => 3.5 + 1.2 * Math.sin((2 * Math.PI * t) / 500)),
    };
    const meas: ChannelTrace = {
      channel: 'rail_5v',
      unit: 'V',
      kind: 'voltage',
      referenceCurrentA: 1.0,
      points: sim.points.map((p) => ({
        tMs: p.tMs,
        value: trueGain * p.value + trueOffset,
      })),
    };

    const report = analyzeChannelTrace(sim, meas, {
      gainBounds: [0.5, 2.0],
      offsetBounds: [-10, 10],
    });

    expect(report.status).toBe('ok');
    expect(report.recommendation.gain).toBeCloseTo(trueGain, 6);
    expect(report.recommendation.offset).toBeCloseTo(trueOffset, 6);
    expect(report.recommendation.internalResistanceHintOhm).toBeDefined();
    expect(report.recommendation.efficiencyHint).toBeDefined();

    // Linear drift detection: 0.5 V/s residual ramp
    const driftingMeas: ChannelTrace = {
      channel: 'rail_5v',
      unit: 'V',
      kind: 'voltage',
      referenceCurrentA: 0.5,
      points: sim.points.map((p) => ({
        tMs: p.tMs,
        value: p.value - 0.5 * (p.tMs / 1000),
      })),
    };
    const driftReport = analyzeChannelTrace(sim, driftingMeas, {
      thresholds: { maxAbsDriftPerSec: 0.1 },
    });
    expect(driftReport.passed).toBe(false);
    expect(driftReport.metrics!.driftPerSec).toBeCloseTo(-0.5, 4);
    expect(driftReport.failures.some((f) => f.includes('driftPerSec'))).toBe(true);
    expect(driftReport.recommendation.internalResistanceHintOhm!).toBeGreaterThan(0);
  });

  it('bounds excessive gain/offset recommendations safely', () => {
    const sim: ChannelTrace = {
      channel: 'sensor_x',
      points: makePoints(0, 100, 10, (t) => t / 100),
    };
    const meas: ChannelTrace = {
      channel: 'sensor_x',
      points: sim.points.map((p) => ({ tMs: p.tMs, value: p.value * 10 + 5000 })),
    };

    const report = analyzeChannelTrace(sim, meas, {
      gainBounds: [0.5, 2.0],
      offsetBounds: [-100, 100],
    });

    expect(report.recommendation.gain).toBe(2.0);
    expect(report.recommendation.offset).toBe(100);
    expect(report.recommendation.notes.length).toBeGreaterThanOrEqual(2);
  });

  it('handles NaN, Infinity, unsorted/duplicate timestamps, empty traces, and disjoint ranges cleanly', () => {
    // Empty trace
    const emptyRes = analyzeChannelTrace(
      { channel: 'a', points: [] },
      { channel: 'a', points: [{ tMs: 0, value: 1 }, { tMs: 10, value: 2 }] },
    );
    expect(emptyRes.status).toBe('empty');
    expect(emptyRes.passed).toBe(false);
    expect(emptyRes.metrics).toBeNull();

    // All-NaN / Infinity trace
    const nanOnlyRes = analyzeChannelTrace(
      {
        channel: 'a',
        points: [
          { tMs: NaN, value: 1 },
          { tMs: 10, value: Infinity },
          { tMs: 20, value: -Infinity },
        ],
      },
      { channel: 'a', points: [{ tMs: 0, value: 1 }, { tMs: 10, value: 2 }] },
    );
    expect(nanOnlyRes.status).toBe('empty');
    expect(nanOnlyRes.passed).toBe(false);

    // Disjoint time domains
    const disjointRes = analyzeChannelTrace(
      { channel: 'a', points: [{ tMs: 0, value: 1 }, { tMs: 100, value: 2 }] },
      { channel: 'a', points: [{ tMs: 200, value: 1 }, { tMs: 300, value: 2 }] },
    );
    expect(disjointRes.status).toBe('no_overlap');
    expect(disjointRes.passed).toBe(false);
    expect(disjointRes.metrics).toBeNull();

    // Mixed NaN + unsorted + duplicate timestamps still align cleanly
    const messySim: ChannelTrace = {
      channel: 'mixed',
      points: [
        { tMs: 100, value: 2 },
        { tMs: 0, value: 0 },
        { tMs: 50, value: 1 },
        { tMs: 50, value: 1 },
        { tMs: 75, value: NaN },
      ],
    };
    const messyMeas: ChannelTrace = {
      channel: 'mixed',
      points: [
        { tMs: 25, value: 0.5 },
        { tMs: 75, value: 1.5 },
        { tMs: 100, value: 2 },
        { tMs: 0, value: 0 },
        { tMs: Infinity, value: 99 },
      ],
    };
    const messyRes = analyzeChannelTrace(messySim, messyMeas);
    expect(messyRes.status).toBe('ok');
    expect(messyRes.metrics!.rmse).toBeCloseTo(0, 12);
    expect(Number.isFinite(messyRes.metrics!.rSquared)).toBe(true);
  });

  it('compares multi-channel HIL trace sets and reports missing measured channels', () => {
    const sim: ChannelTrace[] = [
      { channel: 'vbat', unit: 'V', kind: 'voltage', points: makePoints(0, 200, 20, () => 7.4) },
      { channel: 'i_motor', unit: 'A', kind: 'current', points: makePoints(0, 200, 20, () => 0.8) },
    ];
    const meas: ChannelTrace[] = [
      { channel: 'vbat', unit: 'V', kind: 'voltage', points: makePoints(0, 200, 20, () => 7.38) },
    ];

    const report = compareHilTraces(sim, meas, { thresholds: { maxRmse: 0.05 } });
    expect(report.totalChannels).toBe(2);
    expect(report.evaluatedChannels).toBe(1);
    expect(report.passedChannels).toBe(1);
    expect(report.failedChannels).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.channels[0].passed).toBe(true);
    expect(report.channels[1].status).toBe('empty');
  });
});
