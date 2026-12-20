/**
 * Export the Breadbox verifier bench in a public, shareable format (inspired by omninvent-open Bench).
 *
 * Outputs to .data/bench-export/ (or --out <dir>):
 *   - cases.jsonl        one case per line: { id, base, faulty, step, fault, expectedCodes }
 *   - predictions.jsonl  {"id","faulty","step"} predictions from the deterministic verifier stack
 *   - summary.json       scores (faults caught, controls flagged, per-step breakdown)
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, parse, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BENCH_CASES } from './cases.js';
import { DEFAULT_MAX_FP, DEFAULT_MIN_CATCH, runBench } from './run.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const DEFAULT_OUT_DIR = resolve(REPO_ROOT, '.data/bench-export');

interface ExportCliOptions {
  help: boolean;
  outDir: string;
  strict: boolean;
  deterministic: boolean;
  minCatch: number;
  maxFp: number;
}

const HELP_TEXT = `Usage: tsx bench/export.ts [options]

Export the Breadbox deterministic verifier benchmark cases, predictions, and summary.

Options:
  -h, --help          Show this help message and exit
  --out <dir>         Output directory (default: .data/bench-export)
  --strict            Require 100% fault catch rate and 0% false positives
  --deterministic     Omit wall-clock timestamp (uses SOURCE_DATE_EPOCH if set)
  --min-catch <rate>  Minimum fault catch rate in [0, 1] (default: ${DEFAULT_MIN_CATCH})
  --max-fp <rate>     Maximum false-positive rate in [0, 1] (default: ${DEFAULT_MAX_FP})

Exit codes:
  0  Export written and gates passed (or --help)
  1  Gate regression detected
  2  Invalid CLI usage or arguments
`;

function stepFor(code: string): string {
  if (code.startsWith('PWR_')) return 'power';
  if (code.startsWith('MECH_') || code.startsWith('DFM_') || code.startsWith('PACK_')) return 'mechanical';
  return 'wiring';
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

function resolveOutDir(raw: string): string {
  if (!raw || raw.trim() === '' || raw.includes('\0')) {
    throw new Error('Output directory must be a non-empty valid path.');
  }
  const resolved = resolve(raw);
  if (resolved === parse(resolved).root || resolved === REPO_ROOT) {
    throw new Error(`Refusing to write benchmark export directly into "${resolved}".`);
  }
  return resolved;
}

function writeFileAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath);
  const tmpPath = resolve(dir, `.${filePath.split('/').pop()}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o644 });
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup errors if tmp file was not created
    }
    throw err;
  }
}

function parseArgs(argv: string[]): ExportCliOptions {
  const opts: ExportCliOptions = {
    help: false,
    outDir: DEFAULT_OUT_DIR,
    strict: false,
    deterministic: false,
    minCatch: DEFAULT_MIN_CATCH,
    maxFp: DEFAULT_MAX_FP,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--out') {
      const val = argv[++i];
      if (!val) throw new Error('Missing value for --out');
      opts.outDir = resolveOutDir(val);
    } else if (arg === '--strict') {
      opts.strict = true;
      opts.minCatch = 1;
      opts.maxFp = 0;
    } else if (arg === '--deterministic') {
      opts.deterministic = true;
    } else if (arg === '--min-catch') {
      opts.minCatch = parseRate('--min-catch', argv[++i]);
    } else if (arg === '--max-fp') {
      opts.maxFp = parseRate('--max-fp', argv[++i]);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function getExportedAt(deterministic: boolean): string | undefined {
  if (deterministic) {
    const epoch = process.env.SOURCE_DATE_EPOCH;
    if (epoch && /^\d+$/.test(epoch)) {
      return new Date(Number(epoch) * 1000).toISOString();
    }
    return undefined;
  }
  return new Date().toISOString();
}

function main(): void {
  let opts: ExportCliOptions;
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

  const report = runBench({ cases: BENCH_CASES });
  const caseLines: string[] = [];
  const predLines: string[] = [];
  const byStep: Record<string, { total: number; caught: number }> = {};

  for (let i = 0; i < BENCH_CASES.length; i++) {
    const c = BENCH_CASES[i];
    const r = report.results[i];
    const step = c.faulty ? stepFor(c.expect?.[0] ?? 'ERC') : 'control';
    caseLines.push(
      JSON.stringify({
        id: c.id,
        base: c.base,
        faulty: c.faulty,
        step,
        fault: c.fault ?? null,
        expectedCodes: c.expect ?? [],
      }),
    );
    const predictedFaulty = c.faulty ? r.passed : !r.passed;
    predLines.push(JSON.stringify({ id: c.id, faulty: predictedFaulty, step }));
    if (c.faulty) {
      byStep[step] = byStep[step] ?? { total: 0, caught: 0 };
      byStep[step].total++;
      if (r.passed) byStep[step].caught++;
    }
  }

  mkdirSync(opts.outDir, { recursive: true });
  writeFileAtomic(resolve(opts.outDir, 'cases.jsonl'), caseLines.join('\n') + '\n');
  writeFileAtomic(resolve(opts.outDir, 'predictions.jsonl'), predLines.join('\n') + '\n');

  const exportedAt = getExportedAt(opts.deterministic);
  const summary = {
    ...(exportedAt ? { exportedAt } : {}),
    system: 'breadbox-deterministic-verifiers-v1',
    total: report.total,
    faults: report.faults,
    caught: report.caught,
    catchRate: report.catchRate,
    controls: report.controls,
    flagged: report.falsePositives,
    falsePositiveRate: report.fpRate,
    byStep,
  };
  writeFileAtomic(resolve(opts.outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');

  console.log(`Exported ${report.total} bench cases to ${opts.outDir}`);
  console.log(
    `Faults caught: ${report.caught}/${report.faults} (${(report.catchRate * 100).toFixed(1)}%) | Controls flagged: ${report.falsePositives}/${report.controls} (${(report.fpRate * 100).toFixed(1)}%)`,
  );
  console.log('By step:', JSON.stringify(byStep));

  const ok = report.catchRate >= opts.minCatch && report.fpRate <= opts.maxFp;
  if (!ok) {
    console.error(
      `GATE: FAIL (required catch >= ${(opts.minCatch * 100).toFixed(0)}%, false positives <= ${(opts.maxFp * 100).toFixed(0)}%)`,
    );
    process.exit(1);
  }
}

const isMain = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href === import.meta.url : false;
if (isMain) {
  main();
}
