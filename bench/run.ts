import { catalog } from '@breadbox/catalog';
import { verifyProject } from '@breadbox/verifiers';
import { BENCH_CASES } from './cases.js';

export interface BenchResult {
  id: string;
  faulty: boolean;
  passed: boolean;
  expected?: string[];
  actual: string[];
  detail: string;
}

export function runBench() {
  const results: BenchResult[] = [];
  for (const c of BENCH_CASES) {
    const doc = c.build();
    const report = verifyProject(doc, catalog);
    const all = report.diagnostics.map((d) => d.code);
    const actionable = report.diagnostics.filter((d) => d.severity !== 'info');
    let passed: boolean;
    if (c.faulty) {
      const expected = c.expect ?? [];
      const missing = expected.filter((code) => !all.includes(code));
      passed = missing.length === 0 && (c.check ? c.check(doc, all) : true);
      results.push({
        id: c.id,
        faulty: true,
        passed,
        expected,
        actual: all,
        detail: missing.length ? `missing ${missing.join(', ')}` : 'caught',
      });
    } else {
      const flagged = actionable.map((d) => `${d.code}: ${d.message}`);
      passed = flagged.length === 0;
      results.push({
        id: c.id,
        faulty: false,
        passed,
        actual: all,
        detail: flagged.length ? `flagged: ${flagged.join(' | ')}` : 'clean',
      });
    }
  }

  const faults = results.filter((r) => r.faulty);
  const controls = results.filter((r) => !r.faulty);
  const caught = faults.filter((r) => r.passed).length;
  const falsePositives = controls.filter((r) => !r.passed).length;
  const catchRate = faults.length ? caught / faults.length : 0;
  const fpRate = controls.length ? falsePositives / controls.length : 0;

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

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop() ?? '');
if (isMain) {
  const r = runBench();
  console.log(`Breadbox verifier bench v0 — ${r.total} cases (${r.faults} faults, ${r.controls} clean controls)`);
  console.log(`Faults caught:      ${r.caught}/${r.faults} (${(r.catchRate * 100).toFixed(1)}%)`);
  console.log(`Controls flagged:   ${r.falsePositives}/${r.controls} (${(r.fpRate * 100).toFixed(1)}%)`);
  for (const res of r.results.filter((x) => !x.passed)) {
    console.log(`  FAIL ${res.id} (${res.faulty ? 'fault' : 'control'}): ${res.detail} [actual: ${res.actual.join(', ')}]`);
  }
  const ok = r.catchRate >= 0.85 && r.fpRate <= 0.05;
  console.log(ok ? 'GATE: PASS (catch >= 85%, false positives <= 5%)' : 'GATE: FAIL');
  process.exit(ok ? 0 : 1);
}
