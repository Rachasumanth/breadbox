import { describe, it, expect } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { validateProjectDoc, type ProjectDoc } from '@breadbox/schema';
import {
  DEFAULT_TRADEOFF_WEIGHTS,
  evaluateTradeoffs,
  candidateFromProjectDoc,
  PROJECT_BLUEPRINTS,
  listBlueprints,
  getBlueprint,
  buildBlueprintProject,
  validateAllBlueprints,
  getTemplate,
  rebaseProposal,
  resolveRebaseConflicts,
  diffJson,
  applyJsonPatch,
  ProposalSecurityError,
  assertSafeJsonPointer,
  escapeJsonPointerToken,
  unescapeJsonPointerToken,
  type TradeoffCandidate,
} from './index.js';

function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.getOwnPropertyNames(obj)) {
    deepFreeze((obj as Record<string, unknown>)[key]);
  }
  return obj;
}

describe('tradeoffs explorer (W10-3)', () => {
  const baseCandidates: TradeoffCandidate[] = [
    {
      id: 'uno-basic',
      name: 'Arduino Uno R3 Node',
      bom: [
        { partId: 'arduino-uno-r3', qty: 1 },
        { partId: 'dht22', qty: 1 },
        { partId: 'ssd1306-oled-i2c', qty: 1 },
      ],
      requiredPins: { digital: 4, pwm: 0, adc: 0 },
    },
    {
      id: 'nano-compact',
      name: 'Arduino Nano V3 Compact',
      bom: [
        { partId: 'arduino-nano-v3', qty: 1 },
        { partId: 'dht22', qty: 1 },
        { partId: 'ssd1306-oled-i2c', qty: 1 },
      ],
      requiredPins: { digital: 4, pwm: 0, adc: 0 },
    },
    {
      id: 'esp32-wifi',
      name: 'ESP32 DevKit V1 Wi-Fi Node',
      bom: [
        { partId: 'esp32-devkit-v1', qty: 1 },
        { partId: 'dht22', qty: 1 },
        { partId: 'ssd1306-oled-i2c', qty: 1 },
      ],
      requiredPins: { digital: 4, pwm: 0, adc: 0 },
    },
    {
      id: 'pico-balanced',
      name: 'Raspberry Pi Pico Node',
      bom: [
        { partId: 'raspberry-pi-pico', qty: 1 },
        { partId: 'dht22', qty: 1 },
        { partId: 'ssd1306-oled-i2c', qty: 1 },
      ],
      requiredPins: { digital: 4, pwm: 0, adc: 0 },
    },
  ];

  it('ranks candidates deterministically with normalized scores and Pareto frontier', () => {
    const result = evaluateTradeoffs(baseCandidates);
    expect(result.candidates).toHaveLength(4);
    expect(result.ranking).toHaveLength(4);
    expect(result.recommendedId).toBe(result.ranking[0]);
    expect(result.paretoFrontierIds.length).toBeGreaterThanOrEqual(1);

    const wSum = Object.values(result.weightsUsed).reduce((a, b) => a + b, 0);
    expect(wSum).toBeCloseTo(1, 6);

    for (const c of result.candidates) {
      expect(c.eligible).toBe(true);
      expect(c.weightedScore).toBeGreaterThanOrEqual(0);
      expect(c.weightedScore).toBeLessThanOrEqual(1);
      expect(c.rationale.length).toBeGreaterThan(0);
      for (const s of Object.values(c.normalized)) {
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
      }
    }

    // Re-running with reversed input order yields the exact same ranking
    const reversed = evaluateTradeoffs([...baseCandidates].reverse());
    expect(reversed.ranking).toEqual(result.ranking);
    expect(reversed.paretoFrontierIds.slice().sort()).toEqual(result.paretoFrontierIds.slice().sort());
  });

  it('shifts recommendation when weights prioritize wireless vs cost vs simulation', () => {
    const wifiResult = evaluateTradeoffs(baseCandidates, {
      weights: { cost: 0, mass: 0, power: 0, pinHeadroom: 0, compute: 0.2, wireless: 0.8, simSupport: 0 },
    });
    expect(wifiResult.recommendedId).toBe('esp32-wifi');

    const costResult = evaluateTradeoffs(baseCandidates, {
      weights: { cost: 1, mass: 0, power: 0, pinHeadroom: 0, compute: 0, wireless: 0, simSupport: 0 },
    });
    expect(costResult.recommendedId).toBe('nano-compact');

    const simResult = evaluateTradeoffs(baseCandidates, {
      weights: { cost: 0, mass: 0, power: 0, pinHeadroom: 0, compute: 0, wireless: 0, simSupport: 1 },
    });
    expect(['uno-basic', 'nano-compact']).toContain(simResult.recommendedId);
  });

  it('enforces hard constraints and disqualifies violating candidates cleanly', () => {
    const res = evaluateTradeoffs(baseCandidates, {
      constraints: {
        requireWifi: true,
        maxCostInr: 10_000,
      },
    });
    expect(res.recommendedId).toBe('esp32-wifi');
    const ineligible = res.candidates.filter((c) => !c.eligible);
    expect(ineligible.length).toBe(3);
    for (const bad of ineligible) {
      expect(bad.disqualifications.some((d) => d.code === 'WIFI_REQUIRED')).toBe(true);
      expect(bad.paretoOptimal).toBe(false);
    }

    const impossible = evaluateTradeoffs(baseCandidates, {
      constraints: { maxCostInr: 10 },
    });
    expect(impossible.recommendedId).toBeNull();
    expect(impossible.paretoFrontierIds).toEqual([]);
    expect(impossible.candidates.every((c) => c.disqualifications.some((d) => d.code === 'COST_EXCEEDED'))).toBe(true);
  });

  it('handles unknown parts, missing boards, identical ties, and single candidates honestly', () => {
    const withBad = evaluateTradeoffs([
      { id: 'ghost', name: 'Ghost Part', bom: [{ partId: 'does-not-exist-999', qty: 1 }] },
      { id: 'no-board', name: 'Sensor Only', bom: [{ partId: 'dht22', qty: 1 }] },
      baseCandidates[0],
    ]);
    const ghost = withBad.candidates.find((c) => c.id === 'ghost')!;
    expect(ghost.eligible).toBe(false);
    expect(ghost.disqualifications.some((d) => d.code === 'UNKNOWN_PART')).toBe(true);
    expect(ghost.disqualifications.some((d) => d.code === 'MISSING_BOARD')).toBe(true);
    expect(withBad.recommendedId).toBe('uno-basic');

    // Ties should both remain Pareto-optimal (tie does not dominate tie)
    const tied = evaluateTradeoffs([
      { ...baseCandidates[0], id: 'copy-a', name: 'Copy A' },
      { ...baseCandidates[0], id: 'copy-b', name: 'Copy B' },
    ]);
    expect(tied.paretoFrontierIds.sort()).toEqual(['copy-a', 'copy-b']);
    expect(tied.ranking).toEqual(['copy-a', 'copy-b']);

    // Single candidate
    const single = evaluateTradeoffs([baseCandidates[0]]);
    expect(single.candidates[0].paretoOptimal).toBe(true);
    expect(single.candidates[0].weightedScore).toBe(1);
  });

  it('rejects non-finite, negative, zero-sum weights and out-of-bounds options', () => {
    expect(() => evaluateTradeoffs(baseCandidates, { weights: { cost: -1 } })).toThrow(RangeError);
    expect(() => evaluateTradeoffs(baseCandidates, { weights: { cost: Number.NaN } })).toThrow(RangeError);
    expect(() => evaluateTradeoffs(baseCandidates, { weights: { cost: Number.POSITIVE_INFINITY } })).toThrow(RangeError);
    expect(() =>
      evaluateTradeoffs(baseCandidates, {
        weights: { cost: 0, mass: 0, power: 0, pinHeadroom: 0, compute: 0, wireless: 0, simSupport: 0 },
      }),
    ).toThrow(RangeError);
    expect(() => evaluateTradeoffs(baseCandidates, { maxCandidates: 2 })).toThrow(RangeError);
    expect(evaluateTradeoffs([], { weights: DEFAULT_TRADEOFF_WEIGHTS }).recommendedId).toBeNull();
  });

  it('derives candidates directly from real ProjectDoc templates', () => {
    const unoWeather = getTemplate('weather-station')!;
    const espWeather = getTemplate('esp32-weather-station')!;
    const result = evaluateTradeoffs([
      candidateFromProjectDoc(unoWeather, { id: 'uno-tpl' }),
      candidateFromProjectDoc(espWeather, { id: 'esp-tpl' }),
    ]);
    expect(result.candidates.every((c) => c.eligible)).toBe(true);
    expect(result.candidates.find((c) => c.id === 'uno-tpl')!.boardPartId).toBe('arduino-uno-r3');
    expect(result.candidates.find((c) => c.id === 'esp-tpl')!.boardPartId).toBe('esp32-devkit-v1');
    expect(result.candidates.find((c) => c.id === 'esp-tpl')!.metrics.hasWifi).toBe(true);
  });
});

describe('project blueprints library (W10-4)', () => {
  it('ships >= 7 curated blueprints that all build valid ProjectDocs against the real catalog', () => {
    expect(PROJECT_BLUEPRINTS.length).toBeGreaterThanOrEqual(7);
    const ids = PROJECT_BLUEPRINTS.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);

    const validation = validateAllBlueprints(catalog);
    for (const r of validation.results) {
      expect(r.issues, `Blueprint ${r.id} failed validation: ${JSON.stringify(r.issues)}`).toEqual([]);
      expect(r.ok).toBe(true);
    }
    expect(validation.ok).toBe(true);
  });

  it('exposes honest computed BOM costs, masses, catalog IDs, and template reuse metadata', () => {
    for (const bp of PROJECT_BLUEPRINTS) {
      expect(bp.estimatedBomCostInr).toBeGreaterThan(0);
      expect(Number.isFinite(bp.estimatedBomCostInr)).toBe(true);
      expect(bp.estimatedMassGrams).toBeGreaterThan(0);
      expect(bp.skills.length).toBeGreaterThan(0);
      expect(bp.requiredPartIds.length).toBeGreaterThan(0);
      for (const pid of bp.requiredPartIds) {
        expect(catalog.has(pid), `Missing catalog part ${pid} in blueprint ${bp.id}`).toBe(true);
      }
      if (bp.sourceTemplateId) {
        expect(getTemplate(bp.sourceTemplateId)).toBeDefined();
      }
    }

    const rover = getBlueprint('autonomous-rover')!;
    expect(rover.sourceTemplateId).toBe('obstacle-rover');
    const customDoc = buildBlueprintProject('drone-propulsion-bench', {
      id: 'my-bench-1',
      name: 'Lab Bench Rig',
      now: '2026-12-20T00:00:00.000Z',
    });
    expect(customDoc.id).toBe('my-bench-1');
    expect(customDoc.meta.name).toBe('Lab Bench Rig');
    expect(validateProjectDoc(customDoc, (id) => catalog.get(id)).ok).toBe(true);
  });

  it('filters blueprints by category, difficulty, board, cost, skill, and query', () => {
    expect(listBlueprints({ category: 'robotics' }).map((b) => b.id).sort()).toEqual([
      'autonomous-rover',
      'desktop-line-follower',
    ]);
    expect(listBlueprints({ difficulty: 'advanced' }).map((b) => b.id)).toEqual(['drone-propulsion-bench']);
    expect(listBlueprints({ boardPartId: 'esp32-devkit-v1' }).map((b) => b.id).sort()).toEqual([
      'esp32-weather-station',
      'led-status-totem',
    ]);
    expect(listBlueprints({ skill: 'level-shifting' }).map((b) => b.id)).toEqual(['led-status-totem']);
    expect(listBlueprints({ query: 'greenhouse' }).map((b) => b.id)).toEqual(['smart-greenhouse']);
    expect(listBlueprints({ maxCostInr: 1 }).length).toBe(0);
    expect(() => buildBlueprintProject('nonexistent-blueprint')).toThrow();
  });
});

describe('3-way proposal rebase engine (W10-4)', () => {
  it('round-trips RFC 6902 pointer escaping and diff/apply cleanly', () => {
    expect(unescapeJsonPointerToken(escapeJsonPointerToken('a/b~c'))).toBe('a/b~c');
    const a = { 'x/y': { 'm~n': 1 }, arr: [1, 2, 3] };
    const b = { 'x/y': { 'm~n': 2, added: true }, arr: [1, 4] };
    const ops = diffJson(a, b);
    expect(applyJsonPatch(a, ops)).toEqual(b);
  });

  it('merges non-conflicting component, wire, firmware, and CAD edits without mutating inputs', () => {
    const base: ProjectDoc = structuredClone(buildBlueprintProject('weather-station'));
    const current: ProjectDoc = structuredClone(base);
    const incoming: ProjectDoc = structuredClone(base);

    // Ours edits component label + adds a wire color
    current.components.dht.label = 'Outdoor DHT22';
    current.wires['dht-data-w1'].color = '#22aa55';

    // Incoming moves oled position + updates firmware + adds CAD entry
    incoming.components.oled.transform.position = [80, -40, 0];
    incoming.firmware.files['notes.txt'] = 'Calibrated offset +0.5C';
    incoming.build = { cad: [{ id: 'case-1', kind: 'box', w: 90, h: 60 }] };

    // Freeze inputs to prove strict immutability
    deepFreeze(base);
    deepFreeze(current);
    deepFreeze(incoming);

    const res = rebaseProposal(base, current, incoming);
    expect(res.ok).toBe(true);
    expect(res.conflicts).toEqual([]);
    expect(res.unresolvedCount).toBe(0);
    expect(res.merged.components.dht.label).toBe('Outdoor DHT22');
    expect(res.merged.wires['dht-data-w1'].color).toBe('#22aa55');
    expect(res.merged.components.oled.transform.position).toEqual([80, -40, 0]);
    expect(res.merged.firmware.files['notes.txt']).toBe('Calibrated offset +0.5C');
    expect(res.merged.build?.cad).toEqual([{ id: 'case-1', kind: 'box', w: 90, h: 60 }]);

    // Applying emitted RFC 6902 ops onto current reproduces merged exactly
    expect(applyJsonPatch(current, res.appliedFromIncoming)).toEqual(res.merged);
  });

  it('detects both_modified, delete_vs_modify, and add_mismatch conflicts with exact paths', () => {
    const base = deepFreeze({
      components: {
        uno: { label: 'Uno', pos: [0, 0, 0] },
        buzzer: { label: 'Buzzer', pos: [10, 0, 0] },
      },
      meta: { name: 'Base' },
    });
    const current = deepFreeze({
      components: {
        uno: { label: 'Uno RevA', pos: [0, 0, 0] },
        sensor: { label: 'DHT11' },
      },
      meta: { name: 'Base' },
    });
    const incoming = deepFreeze({
      components: {
        uno: { label: 'Uno RevB', pos: [0, 0, 0] },
        buzzer: { label: 'Loud Buzzer', pos: [10, 0, 0] },
        sensor: { label: 'DHT22' },
      },
      meta: { name: 'Base' },
    });

    const res = rebaseProposal(base, current, incoming);
    expect(res.ok).toBe(false);
    expect(res.unresolvedCount).toBe(3);

    const byPath = new Map(res.conflicts.map((c) => [c.path, c]));
    expect(byPath.get('/components/uno/label')).toMatchObject({
      kind: 'both_modified',
      baseValue: 'Uno',
      oursValue: 'Uno RevA',
      theirsValue: 'Uno RevB',
      resolved: false,
    });
    expect(byPath.get('/components/buzzer')).toMatchObject({
      kind: 'delete_vs_modify',
      deletedBy: 'ours',
      resolved: false,
    });
    expect(byPath.get('/components/sensor')).toMatchObject({
      kind: 'add_mismatch',
      hasBase: false,
      oursValue: { label: 'DHT11' },
      theirsValue: { label: 'DHT22' },
      resolved: false,
    });
  });

  it('supports explicit ours, theirs, and manual resolutions (including manual delete)', () => {
    const base = { a: 1, b: 2, c: 3 };
    const current = { a: 10, b: 20, c: 30 };
    const incoming = { a: 100, b: 200, c: 300 };

    const oursRes = rebaseProposal(base, current, incoming, { defaultResolution: 'ours' });
    expect(oursRes.ok).toBe(true);
    expect(oursRes.merged).toEqual(current);

    const theirsRes = rebaseProposal(base, current, incoming, { defaultResolution: 'theirs' });
    expect(theirsRes.ok).toBe(true);
    expect(theirsRes.merged).toEqual(incoming);

    const manualRes = resolveRebaseConflicts(base, current, incoming, {
      '/a': { choice: 'ours' },
      '/b': { choice: 'theirs' },
      '/c': { choice: 'manual', value: 999 },
    });
    expect(manualRes.ok).toBe(true);
    expect(manualRes.merged).toEqual({ a: 10, b: 200, c: 999 });
    expect(manualRes.stats.resolvedConflicts).toBe(3);

    const manualDelete = resolveRebaseConflicts(base, current, incoming, {
      '/a': { choice: 'ours' },
      '/b': { choice: 'theirs' },
      '/c': { choice: 'manual', delete: true },
    });
    expect(manualDelete.ok).toBe(true);
    expect(manualDelete.merged).toEqual({ a: 10, b: 200 });
  });

  it('auto-converges identical edits/deletions without raising false conflicts', () => {
    const base = { a: 1, b: 2, arr: ['x'] };
    const current = { a: 2, arr: ['x', 'y'], onlyOurs: true };
    const incoming = { a: 2, arr: ['x', 'y'], onlyTheirs: true };
    const res = rebaseProposal(base, current, incoming);
    expect(res.ok).toBe(true);
    expect(res.conflicts).toEqual([]);
    expect(res.merged).toEqual({ a: 2, arr: ['x', 'y'], onlyOurs: true, onlyTheirs: true });
    expect(res.stats.autoConverged).toBe(3);
    expect(res.stats.cleanMerges).toBe(1);
  });

  it('blocks prototype-pollution keys across pointers, patches, and input objects', () => {
    for (const bad of ['/__proto__/polluted', '/constructor/prototype/polluted', '/a/prototype/b']) {
      expect(() => assertSafeJsonPointer(bad)).toThrow(ProposalSecurityError);
      expect(() => applyJsonPatch({}, [{ op: 'add', path: bad, value: true }])).toThrow(ProposalSecurityError);
    }

    const polluted = JSON.parse('{"__proto__":{"polluted":true},"safe":1}');
    expect(() => rebaseProposal({}, {}, polluted)).toThrow(ProposalSecurityError);
    expect(() => diffJson({}, polluted)).toThrow(ProposalSecurityError);
    expect(() =>
      rebaseProposal({ a: 1 }, { a: 2 }, { a: 3 }, { resolutions: { '/__proto__/x': { choice: 'ours' } } }),
    ).toThrow(ProposalSecurityError);

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
