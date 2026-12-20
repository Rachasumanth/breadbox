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

describe('verifier bench v0', () => {
  const r = runBench();

  it('has deterministic case counts, unique ids, valid bases, and explicit fault expectations', () => {
    expect(() => validateBenchCases(BENCH_CASES)).not.toThrow();
    expect(r.total).toBe(BENCH_CASES.length);
    expect(r.faults + r.controls).toBe(r.total);
    expect(r.total).toBeGreaterThanOrEqual(40);
    expect(r.faults).toBeGreaterThanOrEqual(41);
    expect(r.controls).toBe(TEMPLATES.length + 5);
    for (const c of BENCH_CASES) {
      expect(getTemplate(c.base), `missing template for ${c.id}`).toBeDefined();
    }
    const r2 = runBench();
    expect(r2).toEqual(r);
  });

  it('catches >= 85% of planted faults', () => {
    if (r.catchRate < 0.85) {
      console.error(r.results.filter((x) => x.faulty && !x.passed));
    }
    expect(r.catchRate).toBeGreaterThanOrEqual(0.85);
  });

  it('flags <= 5% of clean controls', () => {
    if (r.fpRate > 0.05) {
      console.error(r.results.filter((x) => !x.faulty && !x.passed));
    }
    expect(r.fpRate).toBeLessThanOrEqual(0.05);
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
