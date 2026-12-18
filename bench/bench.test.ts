import { describe, expect, it } from 'vitest';
import { runBench } from './run.js';

describe('verifier bench v0', () => {
  const r = runBench();
  it('has at least 40 cases with both faults and controls', () => {
    expect(r.total).toBeGreaterThanOrEqual(40);
    expect(r.faults).toBeGreaterThanOrEqual(25);
    expect(r.controls).toBeGreaterThanOrEqual(5);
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
});
