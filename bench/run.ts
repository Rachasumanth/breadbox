import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { catalog } from '@breadbox/catalog';
import type { Diagnostic } from '@breadbox/schema';
import { verifyProject } from '@breadbox/verifiers';
import { BENCH_CASES, type BenchCase } from './cases.js';

export const DEFAULT_MIN_CATCH = 0.85;
export const DEFAULT_MAX_FP = 0.05;

export interface BenchResult {
  id: string;
  faulty: boolean;
  passed: boolean;
  expected?: string[];
  actual: string[];
  detail: string;
}

export interface BenchReport {
  total: number;
  faults: number;
  controls: number;
  caught: number;
  falsePositives: number;
  catchRate: number;
  fpRate: number;
  results: BenchResult[];
}

export interface RunBenchOptions {
  cases?: BenchCase[];
  filter?: string;
}

interface CliOptions {
  help: boolean;
  json: boolean;
  strict: boolean;
  minCatch: number;
  maxFp: number;
  filter?: string;
}

const HELP_TEXT = `Usage: tsx bench/run.ts [options]

Run the Breadbox deterministic verifier benchmark suite and enforce regression gates.

Options:
  -h, --help             Show this help message and exit
  --json                 Output machine-readable JSON report
  --strict               Require 100% fault catch rate and 0% false positives
  --min-catch <rate>     Minimum fault catch rate in [0, 1] (default: ${DEFAULT_MIN_CATCH})
  --max-fp <rate>        Maximum false-positive rate in [0, 1] (default: ${DEFAULT_MAX_FP})
  --filter <substring>   Run only cases whose id or base contains <substring>

Exit codes:
  0  All gates passed (or --help)
  1  Gate regression or no cases matched --filter
  2  Invalid CLI usage or arguments
`;

export function validateBenchCases(cases: BenchCase[]): void {
  if (cases.length === 0) {
    throw new Error('Benchmark suite contains no cases.');
  }
  const seen = new Set<string>();
  for (const c of cases) {
    if (!c.id || c.id.trim() !== c.id) {
      throw new Error(`Invalid benchmark case id: "${c.id}"`);
    }
    if (seen.has(c.id)) {
      throw new Error(`Duplicate benchmark case id: "${c.id}"`);
    }
    seen.add(c.id);
    if (!c.base) {
      throw new Error(`Benchmark case "${c.id}" is missing a base template id.`);
    }
    if (c.faulty && (!c.expect || c.expect.length === 0) && !c.check) {
      throw new Error(`Fault benchmark case "${c.id}" must declare at least one expected code or a check predicate.`);
    }
  }
}

export function runBench(options: RunBenchOptions = {}): BenchReport {
  const source = options.cases ?? BENCH_CASES;
  validateBenchCases(source);

  const selected = options.filter
    ? source.filter((c) => c.id.includes(options.filter!) || c.base.includes(options.filter!))
    : source;

  const results: BenchResult[] = [];
  for (const c of selected) {
    try {
      const doc = c.build();
      const diagnostics: Diagnostic[] = c.verify ? c.verify(doc) : verifyProject(doc, catalog).diagnostics;
      const all = diagnostics.map((d) => d.code);
      const actionable = diagnostics.filter((d) => d.severity !== 'info');
      if (c.faulty) {
        const expected = c.expect ?? [];
        const missing = expected.filter((code) => !all.includes(code));
        const checkOk = c.check ? Boolean(c.check(doc, all)) : true;
        const passed = missing.length === 0 && checkOk;
        const reasons: string[] = [];
        if (missing.length > 0) reasons.push(`missing ${missing.join(', ')}`);
        if (!checkOk) reasons.push('custom check failed');
        results.push({
          id: c.id,
          faulty: true,
          passed,
          expected,
          actual: all,
          detail: reasons.length > 0 ? reasons.join('; ') : 'caught',
        });
      } else {
        const flagged = actionable.map((d) => `${d.code}: ${d.message}`);
        const passed = flagged.length === 0;
        results.push({
          id: c.id,
          faulty: false,
          passed,
          actual: all,
          detail: flagged.length > 0 ? `flagged: ${flagged.join(' | ')}` : 'clean',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        id: c.id,
        faulty: c.faulty,
        passed: false,
        ...(c.faulty ? { expected: c.expect ?? [] } : {}),
        actual: [],
        detail: `error: ${msg}`,
      });
    }
  }

  const faults = results.filter((r) => r.faulty);
  const controls = results.filter((r) => !r.faulty);
  const caught = faults.filter((r) => r.passed).length;
  const falsePositives = controls.filter((r) => !r.passed).length;
  const catchRate = faults.length > 0 ? caught / faults.length : 0;
  const fpRate = controls.length > 0 ? falsePositives / controls.length : 0;

  return {
    total: results.length,
    faults: faults.length,
    controls: controls.length,
    caught,
    falsePositives,
    catchRate,
    fpRate,
    results,
  };
}

function parseRate(flag: string, raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') {
    throw new Error(`Missing value for ${flag}`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`Invalid value for ${flag}: "${raw}" (expected a number between 0 and 1)`);
  }
  return value;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    help: false,
    json: false,
    strict: false,
    minCatch: DEFAULT_MIN_CATCH,
    maxFp: DEFAULT_MAX_FP,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--strict') {
      opts.strict = true;
      opts.minCatch = 1;
      opts.maxFp = 0;
    } else if (arg === '--min-catch') {
      opts.minCatch = parseRate('--min-catch', argv[++i]);
    } else if (arg === '--max-fp') {
      opts.maxFp = parseRate('--max-fp', argv[++i]);
    } else if (arg === '--filter') {
      const val = argv[++i];
      if (!val) throw new Error('Missing value for --filter');
      opts.filter = val;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function main(): void {
  let opts: CliOptions;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${msg}\nRun with --help for usage.`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(HELP_TEXT.trimEnd());
    process.exit(0);
  }

  const r = runBench({ filter: opts.filter });
  if (r.total === 0) {
    console.error(`No benchmark cases matched filter "${opts.filter}".`);
    process.exit(1);
  }

  const faultGateOk = r.faults === 0 || r.catchRate >= opts.minCatch;
  const controlGateOk = r.controls === 0 || r.fpRate <= opts.maxFp;
  const ok = faultGateOk && controlGateOk;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ...r,
          gate: {
            pass: ok,
            strict: opts.strict,
            minCatch: opts.minCatch,
            maxFp: opts.maxFp,
          },
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`Breadbox verifier bench v0 — ${r.total} cases (${r.faults} faults, ${r.controls} clean controls)`);
    console.log(`Faults caught:      ${r.caught}/${r.faults} (${(r.catchRate * 100).toFixed(1)}%)`);
    console.log(`Controls flagged:   ${r.falsePositives}/${r.controls} (${(r.fpRate * 100).toFixed(1)}%)`);
    for (const res of r.results.filter((x) => !x.passed)) {
      console.log(`  FAIL ${res.id} (${res.faulty ? 'fault' : 'control'}): ${res.detail} [actual: ${res.actual.join(', ')}]`);
    }
    const minPct = (opts.minCatch * 100).toFixed(0);
    const maxPct = (opts.maxFp * 100).toFixed(0);
    console.log(
      ok
        ? `GATE: PASS (catch >= ${minPct}%, false positives <= ${maxPct}%)`
        : `GATE: FAIL (required catch >= ${minPct}%, false positives <= ${maxPct}%)`,
    );
  }

  process.exit(ok ? 0 : 1);
}

const isMain = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href === import.meta.url : false;
if (isMain) {
  main();
}
