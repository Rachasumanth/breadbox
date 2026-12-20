import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { catalog } from '@breadbox/catalog';
import type { ProjectDoc, Vec3 } from '@breadbox/schema';
import { verifyProject } from '@breadbox/verifiers';
import { AGENT_EVAL_CASES, type AgentEvalCase } from './cases.js';

export const DEFAULT_MIN_AGENT_SCORE = 0.85;

/**
 * Pluggable prompt-to-project evaluator.
 * The default offline implementation returns `spec.referenceBuild()` without
 * making any network or LLM API calls; live benchmarks can pass an async
 * agent runner here.
 */
export type AgentEvaluator = (spec: AgentEvalCase) => Promise<ProjectDoc> | ProjectDoc;

export interface AgentAxisScores {
  components: number;
  wiring: number;
  firmware: number;
  cadBounds: number;
  safety: number;
}

export interface AgentCaseScore {
  id: string;
  title: string;
  domain: AgentEvalCase['domain'];
  passed: boolean;
  overallScore: number;
  axes: AgentAxisScores;
  diagnostics: string[];
  issues: string[];
  bboxMm?: Vec3;
}

export interface AgentEvalReport {
  total: number;
  passed: number;
  passRate: number;
  meanScore: number;
  axesMean: AgentAxisScores;
  mode: 'offline-reference' | 'pluggable-evaluator';
  results: AgentCaseScore[];
}

export interface RunAgentEvalOptions {
  cases?: AgentEvalCase[];
  evaluator?: AgentEvaluator;
  filter?: string;
  minScore?: number;
}

const SAFETY_INVARIANT_CODES = new Set([
  'ERC_POWER_GROUND_SHORT',
  'ERC_RAIL_SHORT',
  'ERC_GPIO_OVERLOAD',
  'ERC_VOLTAGE_MISMATCH',
  'ERC_5V_ON_3V3_PIN',
  'ERC_FLASH_PIN',
  'ERC_INPUT_ONLY_PIN',
  'ERC_ADC2_WIFI_CONFLICT',
  'ERC_NO_MOTOR_DRIVER',
  'ERC_NO_PUMP_DRIVER',
  'PWR_BROWNOUT_RISK',
  'PWR_BATTERY_DISCHARGE_RATE',
  'PWR_REGULATOR_OVERLOAD',
]);

const DEFAULT_BED_MM: Vec3 = [220, 220, 250];

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function computeAssemblyBbox(doc: ProjectDoc): { bboxMm: Vec3; finite: boolean } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let finite = true;

  const comps = Object.values(doc.components);
  if (comps.length === 0) {
    return { bboxMm: [0, 0, 0], finite: false };
  }

  for (const c of comps) {
    const [x, y, z] = c.transform.position;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      finite = false;
      continue;
    }
    const part = catalog.get(c.partId);
    const [bx, by, bz] = part?.mechanical.bbox ?? [10, 10, 10];
    if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) {
      finite = false;
      continue;
    }
    minX = Math.min(minX, x - bx / 2);
    maxX = Math.max(maxX, x + bx / 2);
    minY = Math.min(minY, y - by / 2);
    maxY = Math.max(maxY, y + by / 2);
    minZ = Math.min(minZ, z - bz / 2);
    maxZ = Math.max(maxZ, z + bz / 2);
  }

  if (!Number.isFinite(minX)) {
    return { bboxMm: [0, 0, 0], finite: false };
  }
  return {
    bboxMm: [
      Math.round((maxX - minX) * 100) / 100,
      Math.round((maxY - minY) * 100) / 100,
      Math.round((maxZ - minZ) * 100) / 100,
    ],
    finite,
  };
}

export function validateAgentEvalCases(cases: AgentEvalCase[]): void {
  if (cases.length === 0) {
    throw new Error('Agent eval suite contains no cases.');
  }
  const seen = new Set<string>();
  for (const c of cases) {
    if (!c.id || c.id.trim() !== c.id) {
      throw new Error(`Invalid agent eval case id: "${c.id}"`);
    }
    if (seen.has(c.id)) {
      throw new Error(`Duplicate agent eval case id: "${c.id}"`);
    }
    seen.add(c.id);
    if (!c.prompt.trim()) {
      throw new Error(`Agent eval case "${c.id}" has an empty prompt.`);
    }
    if (!catalog.get(c.requirements.boardPartId)) {
      throw new Error(`Agent eval case "${c.id}" references unknown board "${c.requirements.boardPartId}".`);
    }
  }
}

export function scoreAgentBuild(
  spec: AgentEvalCase,
  doc: ProjectDoc,
  minScore = DEFAULT_MIN_AGENT_SCORE,
): AgentCaseScore {
  const req = spec.requirements;
  const issues: string[] = [];

  // 1. Component selection
  const comps = Object.values(doc.components);
  const compChecks: boolean[] = [];
  const hasBoard = comps.some((c) => c.partId === req.boardPartId);
  compChecks.push(hasBoard);
  if (!hasBoard) issues.push(`components: missing required board "${req.boardPartId}"`);

  for (const pr of req.requiredParts) {
    const minCount = pr.minCount ?? 1;
    const count = comps.filter((c) => pr.oneOf.includes(c.partId)).length;
    const ok = count >= minCount;
    compChecks.push(ok);
    if (!ok) {
      issues.push(`components: "${pr.label}" needs >= ${minCount} of [${pr.oneOf.join(', ')}], found ${count}`);
    }
  }

  for (const badId of req.forbiddenParts ?? []) {
    const present = comps.some((c) => c.partId === badId);
    compChecks.push(!present);
    if (present) issues.push(`components: forbidden part "${badId}" present`);
  }

  const components = compChecks.length > 0 ? compChecks.filter(Boolean).length / compChecks.length : 1;

  // 2. Real verifier execution (wiring + power + AABB collision)
  const report = verifyProject(doc, catalog);
  const diagCodes = report.diagnostics.map((d) => d.code);
  const errorDiags = report.diagnostics.filter((d) => d.severity === 'error');
  const warningDiags = report.diagnostics.filter((d) => d.severity === 'warning');

  const wiringChecks: boolean[] = [];
  if (req.requireZeroErrors !== false) {
    const ok = errorDiags.length === 0;
    wiringChecks.push(ok);
    if (!ok) issues.push(`wiring: ${errorDiags.length} error(s): ${errorDiags.map((d) => d.code).join(', ')}`);
  }
  if (req.requireZeroWarnings) {
    const ok = warningDiags.length === 0;
    wiringChecks.push(ok);
    if (!ok) issues.push(`wiring: ${warningDiags.length} warning(s): ${warningDiags.map((d) => d.code).join(', ')}`);
  }
  for (const code of req.forbiddenCodes ?? []) {
    const absent = !diagCodes.includes(code);
    wiringChecks.push(absent);
    if (!absent) issues.push(`wiring: forbidden diagnostic "${code}" emitted`);
  }
  const hasNets = Object.keys(doc.nets).length > 0;
  wiringChecks.push(hasNets);
  if (!hasNets) issues.push('wiring: project contains no nets');

  const wiring = wiringChecks.length > 0 ? wiringChecks.filter(Boolean).length / wiringChecks.length : 1;

  // 3. Firmware structure
  const fwFiles = doc.firmware?.files ?? {};
  const fwEntry = doc.firmware?.entry ?? '';
  const fwSource = Object.values(fwFiles).join('\n');
  const fwChecks: boolean[] = [];

  const hasEntry = Boolean(fwEntry && typeof fwFiles[fwEntry] === 'string' && fwFiles[fwEntry].trim().length > 0);
  fwChecks.push(hasEntry);
  if (!hasEntry) issues.push(`firmware: missing or empty entry file "${fwEntry}"`);

  for (const fp of req.firmwarePatterns) {
    const ok = new RegExp(fp.pattern).test(fwSource);
    fwChecks.push(ok);
    if (!ok) issues.push(`firmware: missing required pattern "${fp.label}"`);
  }
  for (const ffp of req.forbiddenFirmwarePatterns ?? []) {
    const clean = !new RegExp(ffp.pattern).test(fwSource);
    fwChecks.push(clean);
    if (!clean) issues.push(`firmware: forbidden pattern matched "${ffp.label}"`);
  }
  const libs = (doc.firmware?.libraries ?? []).map((l) => l.toLowerCase());
  for (const needLib of req.requiredLibraries ?? []) {
    const ok = libs.some((l) => l.includes(needLib.toLowerCase()));
    fwChecks.push(ok);
    if (!ok) issues.push(`firmware: missing required library "${needLib}"`);
  }

  const firmware = fwChecks.length > 0 ? fwChecks.filter(Boolean).length / fwChecks.length : 1;

  // 4. CAD bounds & mechanical collision
  const maxBed = req.maxBedSizeMm ?? DEFAULT_BED_MM;
  const { bboxMm, finite } = computeAssemblyBbox(doc);
  const cadChecks: boolean[] = [];

  cadChecks.push(finite);
  if (!finite) issues.push('cad: non-finite or empty component bounds');

  const fitsBed =
    finite &&
    bboxMm[0] <= maxBed[0] &&
    bboxMm[1] <= maxBed[1] &&
    bboxMm[2] <= maxBed[2];
  cadChecks.push(fitsBed);
  if (!fitsBed && finite) {
    issues.push(`cad: assembly bbox ${bboxMm.join('×')} mm exceeds max ${maxBed.join('×')} mm`);
  }

  const noCollision = !diagCodes.includes('MECH_COLLISION');
  cadChecks.push(noCollision);
  if (!noCollision) issues.push('cad: MECH_COLLISION detected between components');

  const cadBounds = cadChecks.length > 0 ? cadChecks.filter(Boolean).length / cadChecks.length : 1;

  // 5. Safety invariants
  const triggeredSafety = [...new Set(diagCodes.filter((c) => SAFETY_INVARIANT_CODES.has(c)))];
  const safety = triggeredSafety.length === 0 ? 1 : 0;
  if (triggeredSafety.length > 0) {
    issues.push(`safety: violated invariant(s): ${triggeredSafety.join(', ')}`);
  }

  const overallScore = round4(
    components * 0.2 +
      wiring * 0.25 +
      firmware * 0.15 +
      cadBounds * 0.15 +
      safety * 0.25,
  );

  const passed =
    safety === 1 &&
    components === 1 &&
    wiring >= 0.8 &&
    cadBounds >= 0.8 &&
    overallScore >= minScore;

  return {
    id: spec.id,
    title: spec.title,
    domain: spec.domain,
    passed,
    overallScore,
    axes: {
      components: round4(components),
      wiring: round4(wiring),
      firmware: round4(firmware),
      cadBounds: round4(cadBounds),
      safety: round4(safety),
    },
    diagnostics: diagCodes,
    issues,
    bboxMm,
  };
}

export async function runAgentEval(options: RunAgentEvalOptions = {}): Promise<AgentEvalReport> {
  const source = options.cases ?? AGENT_EVAL_CASES;
  validateAgentEvalCases(source);

  const minScore = options.minScore ?? DEFAULT_MIN_AGENT_SCORE;
  const selected = options.filter
    ? source.filter((c) => c.id.includes(options.filter!) || c.domain.includes(options.filter!))
    : source;

  const isPluggable = options.evaluator !== undefined;
  const evaluator: AgentEvaluator = options.evaluator ?? ((spec) => spec.referenceBuild());

  const results: AgentCaseScore[] = [];
  for (const spec of selected) {
    try {
      const doc = await evaluator(spec);
      results.push(scoreAgentBuild(spec, doc, minScore));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        id: spec.id,
        title: spec.title,
        domain: spec.domain,
        passed: false,
        overallScore: 0,
        axes: { components: 0, wiring: 0, firmware: 0, cadBounds: 0, safety: 0 },
        diagnostics: [],
        issues: [`evaluator error: ${msg}`],
      });
    }
  }

  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const mean = (fn: (r: AgentCaseScore) => number) =>
    total > 0 ? round4(results.reduce((acc, r) => acc + fn(r), 0) / total) : 0;

  return {
    total,
    passed,
    passRate: total > 0 ? round4(passed / total) : 0,
    meanScore: mean((r) => r.overallScore),
    axesMean: {
      components: mean((r) => r.axes.components),
      wiring: mean((r) => r.axes.wiring),
      firmware: mean((r) => r.axes.firmware),
      cadBounds: mean((r) => r.axes.cadBounds),
      safety: mean((r) => r.axes.safety),
    },
    mode: isPluggable ? 'pluggable-evaluator' : 'offline-reference',
    results,
  };
}

interface CliOptions {
  help: boolean;
  json: boolean;
  strict: boolean;
  minScore: number;
  filter?: string;
}

const HELP_TEXT = `Usage: tsx bench/agent/run.ts [options]

Run the headless Breadbox prompt-to-verified-build agent evaluation suite
using deterministic offline reference builds (no LLM/network keys required).

Options:
  -h, --help             Show this help message and exit
  --json                 Output machine-readable JSON report
  --strict               Require 100% pass rate and mean score 1.0
  --min-score <score>    Minimum per-case score in [0, 1] (default: ${DEFAULT_MIN_AGENT_SCORE})
  --filter <substring>   Run only cases whose id or domain contains <substring>

Exit codes:
  0  All gates passed (or --help)
  1  Evaluation gate failed or no cases matched --filter
  2  Invalid CLI usage or arguments
`;

function parseUnit(flag: string, raw: string | undefined): number {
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
    minScore: DEFAULT_MIN_AGENT_SCORE,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--strict') {
      opts.strict = true;
      opts.minScore = 1;
    } else if (arg === '--min-score') {
      opts.minScore = parseUnit('--min-score', argv[++i]);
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

async function main(): Promise<void> {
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

  const report = await runAgentEval({ filter: opts.filter, minScore: opts.minScore });
  if (report.total === 0) {
    console.error(`No agent eval cases matched filter "${opts.filter}".`);
    process.exit(1);
  }

  const ok = opts.strict
    ? report.passed === report.total && report.meanScore === 1
    : report.meanScore >= opts.minScore && report.passed === report.total;

  if (opts.json) {
    console.log(JSON.stringify({ ...report, gate: { pass: ok, strict: opts.strict, minScore: opts.minScore } }, null, 2));
  } else {
    console.log(`Breadbox headless agent eval — ${report.total} cases (mode: ${report.mode})`);
    console.log(`Passed: ${report.passed}/${report.total} (${(report.passRate * 100).toFixed(1)}%) | Mean score: ${(report.meanScore * 100).toFixed(1)}%`);
    console.log(
      `Axes: components=${(report.axesMean.components * 100).toFixed(0)}% wiring=${(report.axesMean.wiring * 100).toFixed(0)}% firmware=${(report.axesMean.firmware * 100).toFixed(0)}% cad=${(report.axesMean.cadBounds * 100).toFixed(0)}% safety=${(report.axesMean.safety * 100).toFixed(0)}%`,
    );
    for (const r of report.results.filter((x) => !x.passed)) {
      console.log(`  FAIL ${r.id} (score=${r.overallScore}): ${r.issues.join(' | ')}`);
    }
    console.log(ok ? 'GATE: PASS' : 'GATE: FAIL');
  }

  process.exit(ok ? 0 : 1);
}

const isMain = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href === import.meta.url : false;
if (isMain) {
  void main();
}
