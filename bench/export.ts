/**
 * Export the Breadbox verifier bench in a public, shareable format (inspired by omninvent-open Bench).
 *
 * Outputs to .data/bench-export/:
 *   - cases.jsonl        one case per line: { id, base, faulty, step, fault, expectedCodes }
 *   - predictions.jsonl  {"id","faulty","step"} predictions from the deterministic verifier stack
 *   - summary.json       scores (faults caught, controls flagged, per-step breakdown)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { catalog } from '@breadbox/catalog';
import { verifyProject } from '@breadbox/verifiers';
import { BENCH_CASES } from './cases.js';

const outDir = resolve(import.meta.dirname, '../.data/bench-export');
mkdirSync(outDir, { recursive: true });

function stepFor(code: string): string {
  if (code.startsWith('PWR_')) return 'power';
  if (code.startsWith('MECH_') || code.startsWith('DFM_')) return 'mechanical';
  return 'wiring';
}

const caseLines: string[] = [];
const predLines: string[] = [];
const byStep: Record<string, { total: number; caught: number }> = {};
let faults = 0;
let caught = 0;
let controls = 0;
let flagged = 0;

for (const c of BENCH_CASES) {
  const doc = c.build();
  const report = verifyProject(doc, catalog);
  const codes = report.diagnostics.map((d) => d.code);
  const actionable = report.diagnostics.filter((d) => d.severity !== 'info');
  const step = c.faulty ? stepFor(c.expect?.[0] ?? 'ERC') : 'control';
  caseLines.push(JSON.stringify({ id: c.id, base: c.base, faulty: c.faulty, step, fault: c.fault ?? null, expectedCodes: c.expect ?? [] }));
  const predictedFaulty = c.faulty ? (c.expect ?? []).every((code) => codes.includes(code)) : actionable.length > 0;
  predLines.push(JSON.stringify({ id: c.id, faulty: predictedFaulty, step }));
  if (c.faulty) {
    faults++;
    const hit = (c.expect ?? []).every((code) => codes.includes(code));
    if (hit) caught++;
    byStep[step] = byStep[step] ?? { total: 0, caught: 0 };
    byStep[step].total++;
    if (hit) byStep[step].caught++;
  } else {
    controls++;
    if (actionable.length > 0) flagged++;
  }
}

writeFileSync(resolve(outDir, 'cases.jsonl'), caseLines.join('\n') + '\n');
writeFileSync(resolve(outDir, 'predictions.jsonl'), predLines.join('\n') + '\n');
const summary = {
  exportedAt: new Date().toISOString(),
  system: 'breadbox-deterministic-verifiers-v0',
  total: BENCH_CASES.length,
  faults,
  caught,
  catchRate: faults ? caught / faults : 0,
  controls,
  flagged,
  falsePositiveRate: controls ? flagged / controls : 0,
  byStep,
};
writeFileSync(resolve(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`Exported ${BENCH_CASES.length} bench cases to ${outDir}`);
console.log(`Faults caught: ${caught}/${faults} (${(summary.catchRate * 100).toFixed(1)}%) | Controls flagged: ${flagged}/${controls} (${(summary.falsePositiveRate * 100).toFixed(1)}%)`);
console.log('By step:', JSON.stringify(byStep));
