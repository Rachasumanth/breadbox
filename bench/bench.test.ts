import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { TEMPLATES, getTemplate } from '@breadbox/projects';
import { describe, expect, it } from 'vitest';
import { BENCH_CASES } from './cases.js';
import { runBench, validateBenchCases } from './run.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const TSX_BIN = resolve(REPO_ROOT, 'node_modules/.bin/tsx');

function runCli(script: string, args: string[]) {
  return spawnSync(TSX_BIN, [resolve(import.meta.dirname, script), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
}

const ORIGINAL_54_CASE_IDS = [
  'control-line-follower',
  'control-obstacle-rover',
  'control-weather-station',
  'control-plant-waterer',
  'control-smart-dustbin',
  'control-esp32-weather-station',
  'control-pico-blink-button',
  'control-esp32-blink-button',
  'control-weather-no-buzzer',
  'control-plant-no-button',
  'control-dustbin-no-oled',
  'control-linefollower-no-caster',
  'erc-missing-ground-ir',
  'erc-missing-ground-buzzer',
  'erc-missing-ground-battery',
  'erc-gpio-motor-direct',
  'erc-gpio-sensor-power',
  'erc-pwm-l298n-ena',
  'erc-pwm-servo',
  'erc-i2c-sda-wrong-pin',
  'erc-i2c-scl-wrong-pin',
  'erc-i2c-short',
  'erc-i2c-address-collision',
  'erc-analog-on-digital',
  'erc-unconnected-power',
  'erc-led-no-resistor',
  'erc-output-conflict',
  'erc-board-pin-short',
  'erc-uart-conflict',
  'erc-multiple-sources',
  'erc-no-motor-driver',
  'erc-no-pump-driver',
  'erc-voltage-mismatch-5v-on-3v3',
  'erc-vin-range-4aa',
  'erc-unknown-part',
  'erc-pin-in-two-nets',
  'erc-wire-not-in-net',
  'pwr-9v-pp3-rover',
  'pwr-9v-pp3-obstacle',
  'pwr-cap-recommended',
  'pwr-motors-on-usb-rail',
  'pwr-pump-on-usb-rail',
  'pwr-9v-pp3-weather',
  'erc-esp32-strapping-gpio12',
  'erc-esp32-input-only',
  'erc-esp32-flash-pin',
  'erc-esp32-adc2-wifi-conflict',
  'erc-5v-on-3v3-pin',
  'pwr-esp32-3v3-overload',
  'mech-collision-motor-driver',
  'mech-collision-oled-uno',
  'mech-collision-ultrasonic-uno',
  'mech-collision-oled-servo',
  'mech-collision-lcd-uno',
];

describe('verifier bench v1 (>= 120 cases)', () => {
  const r = runBench();

  it('has deterministic >= 120 case counts, unique ids, valid bases, and explicit fault expectations', () => {
    expect(() => validateBenchCases(BENCH_CASES)).not.toThrow();
    expect(r.total).toBe(BENCH_CASES.length);
    expect(r.faults + r.controls).toBe(r.total);
    expect(r.total).toBeGreaterThanOrEqual(120);
    expect(r.faults).toBeGreaterThanOrEqual(100);
    expect(r.controls).toBeGreaterThanOrEqual(TEMPLATES.length + 10);
    const idSet = new Set(BENCH_CASES.map((c) => c.id));
    for (const origId of ORIGINAL_54_CASE_IDS) {
      expect(idSet.has(origId), `missing original case id ${origId}`).toBe(true);
    }
    for (const c of BENCH_CASES) {
      expect(getTemplate(c.base), `missing template for ${c.id}`).toBeDefined();
    }
    const r2 = runBench();
    expect(r2).toEqual(r);
  });

  it('covers wiring, power, AABB collision, and real @breadbox/cad DFM/packing domains', () => {
    const cadCases = BENCH_CASES.filter((c) => c.suite === 'cad');
    expect(cadCases.length).toBeGreaterThanOrEqual(10);
    const allExpected = new Set(BENCH_CASES.flatMap((c) => c.expect ?? []));
    for (const requiredCode of [
      'ERC_POWER_GROUND_SHORT',
      'ERC_RAIL_SHORT',
      'ERC_STRAPPING_PIN',
      'ERC_INPUT_ONLY_PIN',
      'ERC_FLASH_PIN',
      'ERC_ADC2_WIFI_CONFLICT',
      'ERC_I2C_INCOMPLETE',
      'ERC_I2C_ADDRESS_COLLISION',
      'ERC_UART_CONFLICT',
      'ERC_LED_NO_RESISTOR',
      'ERC_VOLTAGE_MISMATCH',
      'PWR_BROWNOUT_RISK',
      'PWR_BATTERY_DISCHARGE_RATE',
      'PWR_REGULATOR_OVERLOAD',
      'MECH_COLLISION',
      'DFM_FLOATING_SHELL',
      'DFM_NOT_ON_BED',
      'DFM_OVERHANG',
      'DFM_BED_TOO_BIG',
      'PACK_OUT_OF_BED',
      'PACK_HEIGHT_EXCEEDED',
    ]) {
      expect(allExpected.has(requiredCode), `missing benchmark coverage for ${requiredCode}`).toBe(true);
    }
  });

  it('catches 100% of planted faults', () => {
    if (r.catchRate < 1) {
      console.error(r.results.filter((x) => x.faulty && !x.passed));
    }
    expect(r.catchRate).toBe(1);
  });

  it('flags 0% of clean controls', () => {
    if (r.fpRate > 0) {
      console.error(r.results.filter((x) => !x.faulty && !x.passed));
    }
    expect(r.fpRate).toBe(0);
  });

  it('rejects duplicate ids and vacuous fault cases', () => {
    const sample = BENCH_CASES[0];
    expect(() => validateBenchCases([sample, sample])).toThrow(/Duplicate/);
    expect(() =>
      validateBenchCases([
        {
          id: 'vacuous-fault',
          base: 'weather-station',
          faulty: true,
          expect: [],
          build: () => structuredClone(TEMPLATES[0]),
        },
      ]),
    ).toThrow(/expected code/);
  });

  it('supports accurate CLI flags, help, and strict exit codes in run.ts', () => {
    const help = runCli('run.ts', ['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('Usage: tsx bench/run.ts');

    const json = runCli('run.ts', ['--json', '--strict']);
    expect(json.status).toBe(0);
    const parsed = JSON.parse(json.stdout) as { total: number; gate: { pass: boolean; strict: boolean } };
    expect(parsed.total).toBe(r.total);
    expect(parsed.gate).toMatchObject({ pass: true, strict: true });

    const badFlag = runCli('run.ts', ['--nope']);
    expect(badFlag.status).toBe(2);
    expect(badFlag.stderr).toContain('Unknown option');

    const badRate = runCli('run.ts', ['--min-catch', '1.5']);
    expect(badRate.status).toBe(2);

    const noMatch = runCli('run.ts', ['--filter', 'definitely-does-not-exist']);
    expect(noMatch.status).toBe(1);
  });

  it('writes complete, newline-terminated files safely in export.ts', () => {
    const help = runCli('export.ts', ['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('Usage: tsx bench/export.ts');

    const badFlag = runCli('export.ts', ['--unknown-flag']);
    expect(badFlag.status).toBe(2);

    const tmpDir = mkdtempSync(resolve(tmpdir(), 'breadbox-bench-export-'));
    try {
      const res = runCli('export.ts', ['--out', tmpDir, '--deterministic', '--strict']);
      expect(res.status).toBe(0);

      const files = readdirSync(tmpDir).sort();
      expect(files).toEqual(['cases.jsonl', 'predictions.jsonl', 'summary.json']);

      const casesRaw = readFileSync(resolve(tmpDir, 'cases.jsonl'), 'utf8');
      const predsRaw = readFileSync(resolve(tmpDir, 'predictions.jsonl'), 'utf8');
      const summaryRaw = readFileSync(resolve(tmpDir, 'summary.json'), 'utf8');

      expect(casesRaw.endsWith('\n')).toBe(true);
      expect(predsRaw.endsWith('\n')).toBe(true);
      expect(summaryRaw.endsWith('\n')).toBe(true);

      expect(casesRaw.trim().split('\n')).toHaveLength(r.total);
      expect(predsRaw.trim().split('\n')).toHaveLength(r.total);
      const summary = JSON.parse(summaryRaw) as { total: number; faults: number; controls: number; exportedAt?: string };
      expect(summary.total).toBe(r.total);
      expect(summary.faults).toBe(r.faults);
      expect(summary.controls).toBe(r.controls);
      expect(summary.exportedAt).toBeUndefined();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
