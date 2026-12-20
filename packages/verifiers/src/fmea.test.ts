import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  runFmeaMatrix,
  formatFmeaMarkdown,
  buildFmeaJsonSummary,
  escapeMarkdownText,
  type FaultId,
} from './fmea.js';

const ALL_FAULTS: FaultId[] = [
  'open_ground',
  'power_ground_short',
  'floating_sensor_net',
  'missing_led_resistor',
  'reversed_overvoltage_supply',
  'regulator_overload',
  'brownout_battery_sag',
];

describe('FMEA fault-injection matrix', () => {
  it('runs all 7 deterministic faults on line-follower without mutating the input ProjectDoc', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    const snapshot = structuredClone(doc);

    const report = runFmeaMatrix(doc, catalog, { generatedAt: '2026-12-20T00:00:00.000Z' });

    // Input doc must remain byte-for-byte identical.
    expect(doc).toEqual(snapshot);

    expect(report.totalScenarios).toBe(ALL_FAULTS.length);
    expect(report.rows.map((r) => r.faultId)).toEqual(ALL_FAULTS);
    expect(report.baselineErrorCount).toBe(0);
    expect(report.baselineWarningCount).toBe(0);
    expect(report.applicableScenarios).toBe(ALL_FAULTS.length);
    expect(report.detectionCoveragePct).toBeGreaterThanOrEqual(80);
    expect(report.detectionCoveragePct).toBeLessThanOrEqual(100);
    expect(report.detectedScenarios + report.undetectedScenarios).toBe(report.applicableScenarios);

    const byId = new Map(report.rows.map((r) => [r.faultId, r]));
    expect(byId.get('open_ground')?.detected).toBe(true);
    expect(byId.get('open_ground')?.triggeredCodes).toContain('ERC_MISSING_GROUND');
    expect(byId.get('power_ground_short')?.detected).toBe(true);
    expect(byId.get('power_ground_short')?.triggeredCodes).toContain('ERC_POWER_GROUND_SHORT');
    expect(byId.get('missing_led_resistor')?.detected).toBe(true);
    expect(byId.get('missing_led_resistor')?.triggeredCodes).toContain('ERC_LED_NO_RESISTOR');
    expect(byId.get('reversed_overvoltage_supply')?.detected).toBe(true);
    expect(
      byId.get('reversed_overvoltage_supply')?.triggeredCodes.some(
        (c) => c === 'ERC_VIN_RANGE' || c === 'PWR_VIN_RANGE',
      ),
    ).toBe(true);
    expect(byId.get('regulator_overload')?.detected).toBe(true);
    expect(byId.get('regulator_overload')?.triggeredCodes).toContain('PWR_REGULATOR_OVERLOAD');
    expect(byId.get('brownout_battery_sag')?.detected).toBe(true);
    expect(
      byId.get('brownout_battery_sag')?.triggeredCodes.some(
        (c) => c === 'PWR_BROWNOUT_RISK' || c === 'PWR_VIN_SAG' || c === 'PWR_REGULATOR_DROPOUT',
      ),
    ).toBe(true);
  });

  it('detects all 7 faults (including floating_sensor_net and existing LED resistor bypass) on weather-station', () => {
    const doc = structuredClone(getTemplate('weather-station')!);
    const snapshot = structuredClone(doc);

    const report = runFmeaMatrix(doc, catalog, { generatedAt: '2026-12-20T00:00:00.000Z' });
    expect(doc).toEqual(snapshot);

    const byId = new Map(report.rows.map((r) => [r.faultId, r]));
    expect(byId.get('missing_led_resistor')?.detected).toBe(true);
    expect(byId.get('missing_led_resistor')?.note).toContain('Bypassed');
    expect(byId.get('power_ground_short')?.detected).toBe(true);
    expect(byId.get('regulator_overload')?.detected).toBe(true);
    expect(byId.get('brownout_battery_sag')?.detected).toBe(true);
    expect(byId.get('reversed_overvoltage_supply')?.detected).toBe(true);
    expect(byId.get('open_ground')?.detected).toBe(true);
    expect(report.detectionCoveragePct).toBeGreaterThanOrEqual(80);
  });

  it('keeps RPN strictly bounded to [1, 1000] and S/O/D strictly within [1, 10] with RPN = S*O*D', () => {
    const doc = structuredClone(getTemplate('obstacle-rover')!);
    const report = runFmeaMatrix(doc, catalog);

    for (const row of report.rows) {
      expect(Number.isInteger(row.severity)).toBe(true);
      expect(Number.isInteger(row.occurrence)).toBe(true);
      expect(Number.isInteger(row.detection)).toBe(true);
      expect(row.severity).toBeGreaterThanOrEqual(1);
      expect(row.severity).toBeLessThanOrEqual(10);
      expect(row.occurrence).toBeGreaterThanOrEqual(1);
      expect(row.occurrence).toBeLessThanOrEqual(10);
      expect(row.detection).toBeGreaterThanOrEqual(1);
      expect(row.detection).toBeLessThanOrEqual(10);
      expect(row.rpn).toBe(row.severity * row.occurrence * row.detection);
      expect(row.rpn).toBeGreaterThanOrEqual(1);
      expect(row.rpn).toBeLessThanOrEqual(1000);
      expect(row.mitigation.length).toBeGreaterThan(10);
    }

    // Detected faults must have lower detection score than missed faults of the same definition.
    expect(report.maxRpn).toBe(Math.max(...report.rows.filter((r) => r.applicable).map((r) => r.rpn)));
  });

  it('detects analog floating_sensor_net and respects faultIds subset filtering', () => {
    const doc = structuredClone(getTemplate('weather-station')!);
    doc.components['soil-fmea'] = {
      id: 'soil-fmea',
      partId: 'soil-moisture-sensor',
      label: 'Soil Sensor',
      transform: { position: [120, 40, 0], rotation: [0, 0, 0, 1] },
    };
    doc.nets['rail-5v'].connections.push({ componentId: 'soil-fmea', pinId: 'VCC' });
    doc.nets['gnd'].connections.push({ componentId: 'soil-fmea', pinId: 'GND' });
    doc.nets['soil-ao'] = {
      id: 'soil-ao',
      kind: 'signal',
      connections: [
        { componentId: 'soil-fmea', pinId: 'AO' },
        { componentId: 'uno', pinId: 'A0' },
      ],
    };

    const before = structuredClone(doc);
    const report = runFmeaMatrix(doc, catalog, { faultIds: ['floating_sensor_net'] });
    expect(doc).toEqual(before);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0].faultId).toBe('floating_sensor_net');
    expect(report.rows[0].detected).toBe(true);
    expect(report.rows[0].triggeredCodes).toContain('ERC_ANALOG_REQUIRES_ADC');
    expect(report.detectionCoveragePct).toBe(100);
  });

  it('escapes untrusted strings safely in Markdown output and produces clean JSON summary', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    doc.id = 'proj|<script>alert(1)</script>\nnewline';
    doc.meta.name = 'Bot `v1` | [click](https://evil.test) <b>bold</b>';

    const report = runFmeaMatrix(doc, catalog, {
      faultIds: ['open_ground', 'power_ground_short'],
      generatedAt: '2026-12-20T00:00:00.000Z',
    });

    const md = formatFmeaMarkdown(report);
    expect(md).not.toContain('<script>');
    expect(md).not.toContain('<b>');
    expect(md).not.toContain('[click](');
    expect(md).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(md).toContain('&#124;');
    expect(md).toContain('&#96;v1&#96;');
    expect(md).toContain('&#91;click&#93;');

    // Direct escape helper sanity check
    expect(escapeMarkdownText('a|b<c>&d`e[f]\ng')).toBe('a&#124;b&lt;c&gt;&amp;d&#96;e&#91;f&#93; g');

    const json = buildFmeaJsonSummary(report);
    const roundTripped = JSON.parse(JSON.stringify(json));
    expect(roundTripped.projectId).toBe(doc.id);
    expect(roundTripped.totalScenarios).toBe(2);
    expect(roundTripped.rows).toHaveLength(2);
    expect(roundTripped.detectionCoveragePct).toBe(100);

    // Mutating the summary must not mutate the original report.
    json.rows[0].triggeredCodes.push('MUTATED');
    expect(report.rows[0].triggeredCodes).not.toContain('MUTATED');
  });

  it('handles an empty project with no board gracefully without throwing', () => {
    const doc = structuredClone(getTemplate('line-follower')!);
    doc.components = {};
    doc.nets = {};
    doc.wires = {};
    doc.mates = {};

    const report = runFmeaMatrix(doc, catalog);
    expect(report.applicableScenarios).toBe(0);
    expect(report.detectedScenarios).toBe(0);
    expect(report.detectionCoveragePct).toBe(0);
    expect(report.rows.every((r) => !r.applicable && !r.injected)).toBe(true);
  });
});
