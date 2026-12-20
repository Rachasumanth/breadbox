import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { compileDigitalTwin, type DigitalTwinManifest } from '@breadbox/digital-twin';
import { getTemplate } from '@breadbox/projects';
import {
  buildSurvivalCertificateSvg,
  formatSurvivalCertificateJson,
  mulberry32,
  normalizeMonteCarloOptions,
  runMonteCarloSurvival,
} from './monteCarlo';

function makeHealthyRover(): DigitalTwinManifest {
  const doc = getTemplate('obstacle-rover');
  if (!doc) throw new Error('obstacle-rover template missing');
  return compileDigitalTwin(doc, catalog, { generatedAt: '2026-01-01T00:00:00.000Z' });
}

function makeBrokenRover(healthy: DigitalTwinManifest): DigitalTwinManifest {
  const broken = structuredClone(healthy);
  const logicNetId = broken.electrical.board?.mainRailNetId;
  if (!logicNetId) throw new Error('logic rail missing on obstacle-rover');
  for (const m of broken.robot.motors) {
    m.supplyNetId = logicNetId;
  }
  for (const d of broken.electrical.drivers) {
    d.supplyNetId = logicNetId;
  }
  return broken;
}

describe('monteCarlo survival sweep', () => {
  it('mulberry32 PRNG is deterministic for the same seed', () => {
    const a = mulberry32(123456);
    const b = mulberry32(123456);
    const c = mulberry32(654321);
    const seqA = Array.from({ length: 8 }, () => a());
    const seqB = Array.from({ length: 8 }, () => b());
    const seqC = Array.from({ length: 8 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('clamps out-of-range options and swaps inverted ranges', () => {
    const lo = normalizeMonteCarloOptions({
      trials: 2,
      socRange: [1.5, -0.4],
      rintScaleRange: [0.1, 12],
      frictionScaleRange: [4, -1],
      torqueScaleRange: [0, 9],
      massScaleRange: [0.1, 10],
      noiseStdM: -2,
      scenarioDurationS: 0.05,
    });
    expect(lo.trials).toBe(10);
    expect(lo.socRange).toEqual([0, 1]);
    expect(lo.rintScaleRange).toEqual([0.5, 5]);
    expect(lo.frictionScaleRange).toEqual([0.1, 3]);
    expect(lo.torqueScaleRange).toEqual([0.2, 2.5]);
    expect(lo.massScaleRange).toEqual([0.5, 3]);
    expect(lo.noiseStdM).toBe(0);
    expect(lo.scenarioDurationS).toBe(0.5);

    const hi = normalizeMonteCarloOptions({
      trials: 9999,
      noiseStdM: 5,
      scenarioDurationS: 99,
      seed: -5,
    });
    expect(hi.trials).toBe(500);
    expect(hi.noiseStdM).toBe(0.5);
    expect(hi.scenarioDurationS).toBe(30);
    expect(hi.seed).toBe((-5) >>> 0);
  });

  it('produces identical SurvivalCertificate results with a fixed seed', () => {
    const healthy = makeHealthyRover();
    const cert1 = runMonteCarloSurvival(healthy, { trials: 60, seed: 2026 });
    const cert2 = runMonteCarloSurvival(healthy, { trials: 60, seed: 2026 });

    expect(cert1.seed).toBe(2026);
    expect(cert1.trials).toBe(60);
    expect(cert1.survivalCount).toBe(cert2.survivalCount);
    expect(cert1.brownoutCount).toBe(cert2.brownoutCount);
    expect(cert1.collisionCount).toBe(cert2.collisionCount);
    expect(cert1.survivalPct).toBe(cert2.survivalPct);
    expect(cert1.worstRailV).toBe(cert2.worstRailV);
    expect(cert1.peakCurrentA).toBe(cert2.peakCurrentA);
    expect(cert1.brownoutSocThreshold).toBe(cert2.brownoutSocThreshold);
    expect(cert1.sensitivities).toEqual(cert2.sensitivities);
    expect(cert1.histogram).toEqual(cert2.histogram);
    expect(cert1.sampleFailures).toEqual(cert2.sampleFailures);
    expect(cert1.recommendation).toBe(cert2.recommendation);
  });

  it('distinguishes broken rover (motors on logic rail) from healthy rover', () => {
    const healthy = makeHealthyRover();
    const broken = makeBrokenRover(healthy);

    const healthyCert = runMonteCarloSurvival(healthy, { trials: 80, seed: 42 });
    const brokenCert = runMonteCarloSurvival(broken, { trials: 80, seed: 42 });

    // Broken rover should fail heavily due to brownouts on the 5V logic rail
    expect(brokenCert.survivalPct).toBeLessThan(40);
    expect(brokenCert.brownoutCount).toBeGreaterThan(brokenCert.collisionCount);
    expect(brokenCert.brownoutCount).toBeGreaterThanOrEqual(brokenCert.trials * 0.6);
    expect(brokenCert.worstRailV).toBeLessThan(brokenCert.brownoutV);
    expect(brokenCert.recommendation.toLowerCase()).toContain('logic rail');
    expect(brokenCert.sampleFailures.length).toBeGreaterThan(0);
    expect(brokenCert.sampleFailures.length).toBeLessThanOrEqual(5);

    // Healthy rover must outperform the broken rover by a large margin
    expect(healthyCert.survivalPct).toBeGreaterThan(brokenCert.survivalPct + 40);
    expect(healthyCert.worstRailV).toBeGreaterThan(brokenCert.worstRailV);
  });

  it('does not penalize rovers without ultrasonic sensors for virtual wall collisions', () => {
    const doc = getTemplate('line-follower');
    if (!doc) throw new Error('line-follower template missing');
    const healthy = compileDigitalTwin(doc, catalog, { generatedAt: '2026-01-01T00:00:00.000Z' });
    const broken = makeBrokenRover(healthy);

    const healthyCert = runMonteCarloSurvival(healthy, { trials: 40, seed: 9 });
    const brokenCert = runMonteCarloSurvival(broken, { trials: 40, seed: 9 });

    expect(healthyCert.collisionCount).toBe(0);
    expect(healthyCert.survivalPct).toBeGreaterThan(brokenCert.survivalPct + 40);
    expect(brokenCert.brownoutCount).toBeGreaterThan(0);
  });

  it('builds valid SVG badge and round-trippable JSON exports', () => {
    const healthy = makeHealthyRover();
    const cert = runMonteCarloSurvival(healthy, { trials: 40, seed: 7 });
    const rawCert = { ...cert, projectName: 'Rover <Test> & "V1"' };

    const svg = buildSurvivalCertificateSvg(rawCert);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
    expect(svg).toContain(`${cert.survivalPct.toFixed(1)}%`);
    expect(svg).toContain('Rover &lt;Test&gt; &amp; &quot;V1&quot;');
    expect(svg).not.toContain('Rover <Test>');

    const json = formatSurvivalCertificateJson(cert);
    const parsed = JSON.parse(json);
    expect(parsed.seed).toBe(7);
    expect(parsed.trials).toBe(40);
    expect(parsed.histogram).toHaveLength(cert.histogram.length);
    expect(parsed.sensitivities.length).toBe(6);
    // Sensitivities sorted by descending |correlation|
    for (let i = 1; i < parsed.sensitivities.length; i++) {
      expect(Math.abs(parsed.sensitivities[i - 1].correlation)).toBeGreaterThanOrEqual(
        Math.abs(parsed.sensitivities[i].correlation) - 1e-6,
      );
    }
  });

  it('reports nonzero peakCurrentA from rail loads when battery plusNetId is null', () => {
    const healthy = makeHealthyRover();
    const unattached = makeBrokenRover(healthy);
    unattached.electrical.sources = unattached.electrical.sources.map((s) => ({
      ...s,
      plusNetId: null,
    }));

    const cert = runMonteCarloSurvival(unattached, { trials: 25, seed: 11 });
    expect(cert.noSourceModeled).toBe(false);
    expect(cert.peakCurrentA).toBeGreaterThan(0.2);
    expect(cert.brownoutCount).toBeGreaterThan(0);
    expect(cert.worstRailV).toBeLessThan(cert.brownoutV);
  });

  it('flags zero-source manifests without USB regulator as noSourceModeled (not false brownout)', () => {
    const doc = getTemplate('weather-station');
    if (!doc) throw new Error('weather-station template missing');
    const manifest = compileDigitalTwin(doc, catalog, { generatedAt: '2026-01-01T00:00:00.000Z' });
    manifest.electrical.sources = [];
    manifest.electrical.regulators = [];

    const cert = runMonteCarloSurvival(manifest, { trials: 20, seed: 19 });
    expect(cert.usbOnly).toBe(true);
    expect(cert.noSourceModeled).toBe(true);
    expect(cert.brownoutCount).toBe(0);
    expect(cert.survivalPct).toBe(100);
    expect(cert.recommendation.toLowerCase()).toContain('usb');
    expect(buildSurvivalCertificateSvg(cert)).toContain('USB / NO SRC');
  });
});
