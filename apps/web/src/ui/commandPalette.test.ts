// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  filterCommands,
  groupCommands,
  recordRecentCommandId,
  scoreCommandMatch,
  scoreFuzzyText,
  type CommandItem,
} from './CommandPalette';
import {
  buildUsageCsv,
  classifyBudgetStatus,
  computePercentile,
  escapeCsvCell,
  summarizeUsageRecords,
  type UsageRecord,
} from './CostDashboard';

const SAMPLE_COMMANDS: CommandItem[] = [
  {
    id: 'sim-run',
    label: 'Run Simulation',
    category: 'Simulation',
    description: 'Start the physics and circuit simulator',
    keywords: ['play', 'start', 'physics'],
    shortcut: ['Cmd', 'R'],
  },
  {
    id: 'sim-reset',
    label: 'Reset Simulation',
    category: 'Simulation',
    description: 'Restore initial state',
    keywords: ['restart', 'clear'],
  },
  {
    id: 'wire-add',
    label: 'Add Wire',
    category: 'Wiring',
    description: 'Connect two pins with a jumper wire',
    keywords: ['connect', 'jumper'],
    shortcut: 'W',
  },
  {
    id: 'export-bom',
    label: 'Export Bill of Materials',
    category: 'Export',
    description: 'Download CSV parts list',
    keywords: ['bom', 'csv', 'parts'],
  },
  {
    id: 'panel-cost',
    label: 'Open Cost Dashboard',
    category: 'Agent',
    description: 'Inspect token spend and budget',
    keywords: ['usage', 'budget', 'spend'],
    disabled: true,
  },
  {
    id: 'project-save',
    label: 'Save Project',
    category: 'Project',
    description: 'Persist current workspace changes',
    shortcut: ['Cmd', 'S'],
  },
];

describe('CommandPalette fuzzy matching & ranking', () => {
  it('ranks exact > prefix > substring > subsequence', () => {
    const exact = scoreFuzzyText('run', 'Run');
    const prefix = scoreFuzzyText('run', 'Run Simulation');
    const sub = scoreFuzzyText('sim', 'Run Simulation');
    const seq = scoreFuzzyText('rsm', 'Run Simulation');

    expect(exact).not.toBeNull();
    expect(prefix).not.toBeNull();
    expect(sub).not.toBeNull();
    expect(seq).not.toBeNull();

    expect(exact!.score).toBeGreaterThan(prefix!.score);
    expect(prefix!.score).toBeGreaterThan(sub!.score);
    expect(sub!.score).toBeGreaterThan(seq!.score);
  });

  it('returns null when query does not match', () => {
    expect(scoreFuzzyText('zzz', 'Run Simulation')).toBeNull();
    expect(scoreCommandMatch(SAMPLE_COMMANDS[0], 'nonexistentxyz')).toBeNull();
  });

  it('handles empty and whitespace queries deterministically', () => {
    const all = filterCommands(SAMPLE_COMMANDS, '   ');
    expect(all.length).toBe(SAMPLE_COMMANDS.length);
    expect(all.every((entry) => entry.score === 0 && !entry.recent)).toBe(true);

    const groups = groupCommands(all, '');
    expect(groups.map((g) => g.category)).toContain('Simulation');
    expect(groups.map((g) => g.category)).not.toContain('Recent');
  });

  it('promotes valid recent IDs safely while ignoring unknown and duplicate IDs', () => {
    const filtered = filterCommands(SAMPLE_COMMANDS, '', {
      recentIds: ['missing-id', 'wire-add', 'wire-add', 'project-save', ''],
    });
    expect(filtered[0].command.id).toBe('wire-add');
    expect(filtered[0].recent).toBe(true);
    expect(filtered[1].command.id).toBe('project-save');
    expect(filtered[1].recent).toBe(true);
    expect(filtered[2].recent).toBe(false);

    const groups = groupCommands(filtered, '');
    expect(groups[0].category).toBe('Recent');
    expect(groups[0].items.map((i) => i.command.id)).toEqual(['wire-add', 'project-save']);
  });

  it('matches keywords, category, description, and multi-token queries', () => {
    expect(filterCommands(SAMPLE_COMMANDS, 'bom')[0].command.id).toBe('export-bom');
    expect(filterCommands(SAMPLE_COMMANDS, 'jumper')[0].command.id).toBe('wire-add');
    expect(filterCommands(SAMPLE_COMMANDS, 'sim start')[0].command.id).toBe('sim-run');
  });

  it('respects includeDisabled, deduplicates commands, and enforces limit', () => {
    const withDupes = [...SAMPLE_COMMANDS, SAMPLE_COMMANDS[0]];
    const noDisabled = filterCommands(withDupes, '', { includeDisabled: false });
    expect(noDisabled.some((c) => c.command.id === 'panel-cost')).toBe(false);
    expect(noDisabled.filter((c) => c.command.id === 'sim-run').length).toBe(1);

    const limited = filterCommands(SAMPLE_COMMANDS, '', { limit: 2 });
    expect(limited.length).toBe(2);
    expect(filterCommands(SAMPLE_COMMANDS, '', { limit: 0 })).toEqual([]);
  });

  it('updates recent ID list as bounded deduplicated MRU', () => {
    const next = recordRecentCommandId(['a', 'b', 'c'], 'b', 3);
    expect(next).toEqual(['b', 'a', 'c']);
    const capped = recordRecentCommandId(next, 'd', 2);
    expect(capped).toEqual(['d', 'b']);
    expect(recordRecentCommandId(['a'], '', 3)).toEqual(['a']);
  });

  it('scores direct label match above weak description match', () => {
    const direct = scoreCommandMatch(SAMPLE_COMMANDS[0], 'Run Simulation');
    const descOnly = scoreCommandMatch(
      { id: 'other', label: 'Workspace Tool', category: 'Misc', description: 'Can run simulation later' },
      'Run Simulation',
    );
    expect(direct).not.toBeNull();
    expect(descOnly).not.toBeNull();
    expect(direct!.score).toBeGreaterThan(descOnly!.score);
  });
});

describe('CostDashboard aggregation, thresholds & CSV safety', () => {
  const BASE_RECORDS: UsageRecord[] = [
    { timestamp: '2026-12-18T10:00:00Z', model: 'model-a', inputTokens: 1000, outputTokens: 500, costUsd: 1.5, latencyMs: 200 },
    { timestamp: '2026-12-18T14:30:00Z', model: 'model-b', inputTokens: 2000, outputTokens: 1000, costUsd: 3.0, latencyMs: 600 },
    { timestamp: '2026-12-19T09:15:00Z', model: 'model-a', inputTokens: 500, outputTokens: 500, costUsd: 0.5, latencyMs: 1000 },
  ];

  it('aggregates totals, models, days, and latency percentiles accurately', () => {
    const summary = summarizeUsageRecords(BASE_RECORDS, 10);
    expect(summary.requests).toBe(3);
    expect(summary.inputTokens).toBe(3500);
    expect(summary.outputTokens).toBe(2000);
    expect(summary.totalTokens).toBe(5500);
    expect(summary.totalCostUsd).toBe(5);
    expect(summary.budgetStatus).toBe('ok');
    expect(summary.budgetUtilizationPct).toBe(50);
    expect(summary.p50LatencyMs).toBe(600);
    expect(summary.p95LatencyMs).toBe(1000);
    expect(summary.skippedInvalidRecords).toBe(0);

    expect(summary.byModel.map((m) => m.model)).toEqual(['model-b', 'model-a']);
    expect(summary.byModel[0].shareOfCost).toBeCloseTo(0.6, 5);
    expect(summary.byModel[1].totalTokens).toBe(2500);

    expect(summary.byDay.map((d) => d.day)).toEqual(['2026-12-18', '2026-12-19']);
    expect(summary.byDay[0].costUsd).toBe(4.5);
    expect(summary.byDay[1].costUsd).toBe(0.5);
  });

  it('classifies budget thresholds at >=80% warning and >=100% critical', () => {
    expect(classifyBudgetStatus(7.99, 10).status).toBe('ok');
    expect(classifyBudgetStatus(8.0, 10).status).toBe('warning');
    expect(classifyBudgetStatus(9.99, 10).status).toBe('warning');
    expect(classifyBudgetStatus(10.0, 10).status).toBe('critical');
    expect(classifyBudgetStatus(14.5, 10).status).toBe('critical');

    expect(classifyBudgetStatus(5, null).status).toBe('unset');
    expect(classifyBudgetStatus(5, 0).status).toBe('unset');
    expect(classifyBudgetStatus(5, -10).status).toBe('unset');
    expect(classifyBudgetStatus(5, Number.NaN).status).toBe('unset');
    expect(classifyBudgetStatus(5, Number.POSITIVE_INFINITY).status).toBe('unset');
  });

  it('guards against non-finite and negative usage fields', () => {
    const dirty: UsageRecord[] = [
      ...BASE_RECORDS,
      { timestamp: '2026-12-19T10:00:00Z', model: 'bad-nan', inputTokens: Number.NaN, outputTokens: 100, costUsd: 1 },
      { timestamp: '2026-12-19T11:00:00Z', model: 'bad-inf', inputTokens: 100, outputTokens: Number.POSITIVE_INFINITY, costUsd: 1 },
      { timestamp: '2026-12-19T12:00:00Z', model: 'bad-neg-cost', inputTokens: 100, outputTokens: 100, costUsd: -0.5 },
      { timestamp: '2026-12-19T13:00:00Z', model: 'bad-neg-tok', inputTokens: -1, outputTokens: 100, costUsd: 0.5 },
      // Valid record with invalid latency should still count spend/tokens while ignoring bad latency
      { timestamp: '2026-12-20', model: 'ok-bad-lat', inputTokens: 100, outputTokens: 100, costUsd: 1, latencyMs: -50 },
    ];

    const summary = summarizeUsageRecords(dirty, 6);
    expect(summary.requests).toBe(4);
    expect(summary.skippedInvalidRecords).toBe(4);
    expect(summary.totalCostUsd).toBe(6);
    expect(summary.budgetStatus).toBe('critical');
    expect(summary.p50LatencyMs).toBe(600);
    expect(Number.isFinite(summary.totalCostUsd)).toBe(true);
  });

  it('handles empty input and computes percentiles safely', () => {
    const empty = summarizeUsageRecords([], 20);
    expect(empty.requests).toBe(0);
    expect(empty.totalCostUsd).toBe(0);
    expect(empty.budgetStatus).toBe('ok');
    expect(empty.p50LatencyMs).toBeNull();
    expect(empty.p95LatencyMs).toBeNull();
    expect(empty.byModel).toEqual([]);
    expect(empty.byDay).toEqual([]);

    expect(computePercentile([], 0.5)).toBeNull();
    expect(computePercentile([Number.NaN, -1], 0.95)).toBeNull();
    expect(computePercentile([10, 20, 30, 40, 100], 0.5)).toBe(30);
    expect(computePercentile([10, 20, 30, 40, 100], 0.95)).toBe(100);
  });

  it('neutralizes CSV formula injection and skips invalid rows', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+cmd|\' /C calc\'!A0')).toBe("'+cmd|' /C calc'!A0");
    expect(escapeCsvCell('-1+1')).toBe("'-1+1");
    expect(escapeCsvCell('@HYPERLINK("http://x")')).toBe('"\'@HYPERLINK(""http://x"")"');
    expect(escapeCsvCell('normal, value')).toBe('"normal, value"');

    const csv = buildUsageCsv([
      { timestamp: '2026-12-20T00:00:00Z', model: '=EVIL()', inputTokens: 10, outputTokens: 20, costUsd: 0.123456, latencyMs: 120 },
      { timestamp: '2026-12-20T00:00:00Z', model: 'drop-me', inputTokens: -5, outputTokens: 20, costUsd: 1 },
    ]);
    const lines = csv.split('\n');
    expect(lines.length).toBe(2);
    expect(lines[1]).toContain("'=EVIL()");
    expect(csv).not.toContain('drop-me');
  });
});
