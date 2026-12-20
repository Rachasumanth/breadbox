// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useMemo, useState } from 'react';
import { Icon } from './icons';
import { Spinner, StatusDot } from './controls';

export interface UsageRecord {
  id?: string;
  /** ISO timestamp or YYYY-MM-DD day string. */
  timestamp: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs?: number;
}

export interface ModelUsageSummary {
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  shareOfCost: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface DailyUsageSummary {
  day: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
}

export type BudgetStatus = 'ok' | 'warning' | 'critical' | 'unset';

export interface UsageSummary {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  budgetUsd: number | null;
  budgetUtilization: number | null;
  budgetUtilizationPct: number | null;
  budgetStatus: BudgetStatus;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  byModel: ModelUsageSummary[];
  byDay: DailyUsageSummary[];
  skippedInvalidRecords: number;
}

export interface CostDashboardProps {
  records: readonly UsageRecord[];
  budgetUsd?: number | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  title?: string;
  subtitle?: string;
  exportFilename?: string;
  onExported?: (filename: string, rowCount: number) => void;
}

export const BUDGET_WARNING_THRESHOLD = 0.8;
export const BUDGET_CRITICAL_THRESHOLD = 1.0;

function toNonNegativeFinite(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0) return null;
  return value;
}

function normalizeDay(timestamp: string): string {
  if (typeof timestamp !== 'string') return 'unknown';
  const trimmed = timestamp.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const isoMatch = /^(\d{4}-\d{2}-\d{2})[T\s]/.exec(trimmed);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return 'unknown';
  return parsed.toISOString().slice(0, 10);
}

/** Nearest-rank percentile for a sorted ascending array of finite numbers. */
export function computePercentile(values: readonly number[], percentile: number): number | null {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const p = Math.min(1, Math.max(0, Number.isFinite(percentile) ? percentile : 0));
  const rank = Math.max(0, Math.min(clean.length - 1, Math.ceil(p * clean.length) - 1));
  return Math.round(clean[rank] * 100) / 100;
}

/** Evaluates budget status strictly at >=80% (warning) and >=100% (critical). */
export function classifyBudgetStatus(totalCostUsd: number, budgetUsd?: number | null): {
  budgetUsd: number | null;
  utilization: number | null;
  utilizationPct: number | null;
  status: BudgetStatus;
} {
  const safeCost = typeof totalCostUsd === 'number' && Number.isFinite(totalCostUsd) && totalCostUsd >= 0 ? totalCostUsd : 0;
  const safeBudget =
    typeof budgetUsd === 'number' && Number.isFinite(budgetUsd) && budgetUsd > 0 ? budgetUsd : null;

  if (safeBudget === null) {
    return { budgetUsd: null, utilization: null, utilizationPct: null, status: 'unset' };
  }

  const utilization = safeCost / safeBudget;
  const utilizationPct = Math.round(utilization * 1000) / 10;

  let status: BudgetStatus = 'ok';
  if (utilization >= BUDGET_CRITICAL_THRESHOLD) status = 'critical';
  else if (utilization >= BUDGET_WARNING_THRESHOLD) status = 'warning';

  return { budgetUsd: safeBudget, utilization, utilizationPct, status };
}

/**
 * Pure usage aggregation helper.
 * Guards against non-finite (NaN/Infinity) and negative values by skipping
 * invalid records (or clamping optional invalid latency) so totals never poison.
 */
export function summarizeUsageRecords(
  records: readonly UsageRecord[],
  budgetUsd?: number | null,
): UsageSummary {
  const modelMap = new Map<
    string,
    {
      requests: number;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
      latencies: number[];
    }
  >();
  const dayMap = new Map<
    string,
    {
      requests: number;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
    }
  >();
  const allLatencies: number[] = [];

  let requests = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalCostUsd = 0;
  let skippedInvalidRecords = 0;

  for (const rec of records) {
    if (!rec || typeof rec !== 'object') {
      skippedInvalidRecords += 1;
      continue;
    }
    const inTok = toNonNegativeFinite(rec.inputTokens);
    const outTok = toNonNegativeFinite(rec.outputTokens);
    const cost = toNonNegativeFinite(rec.costUsd);
    if (inTok === null || outTok === null || cost === null) {
      skippedInvalidRecords += 1;
      continue;
    }

    const model = typeof rec.model === 'string' && rec.model.trim() ? rec.model.trim() : 'unknown';
    const day = normalizeDay(rec.timestamp);
    const latency = rec.latencyMs !== undefined ? toNonNegativeFinite(rec.latencyMs) : null;

    requests += 1;
    inputTokens += inTok;
    outputTokens += outTok;
    totalCostUsd += cost;
    if (latency !== null) allLatencies.push(latency);

    let m = modelMap.get(model);
    if (!m) {
      m = { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, latencies: [] };
      modelMap.set(model, m);
    }
    m.requests += 1;
    m.inputTokens += inTok;
    m.outputTokens += outTok;
    m.costUsd += cost;
    if (latency !== null) m.latencies.push(latency);

    let d = dayMap.get(day);
    if (!d) {
      d = { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
      dayMap.set(day, d);
    }
    d.requests += 1;
    d.inputTokens += inTok;
    d.outputTokens += outTok;
    d.costUsd += cost;
  }

  const roundedTotalCost = Math.round(totalCostUsd * 1_000_000) / 1_000_000;
  const totalTokens = inputTokens + outputTokens;

  const byModel: ModelUsageSummary[] = Array.from(modelMap.entries())
    .map(([model, m]) => {
      const modelCost = Math.round(m.costUsd * 1_000_000) / 1_000_000;
      return {
        model,
        requests: m.requests,
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        totalTokens: m.inputTokens + m.outputTokens,
        costUsd: modelCost,
        shareOfCost: roundedTotalCost > 0 ? modelCost / roundedTotalCost : 0,
        p50LatencyMs: computePercentile(m.latencies, 0.5),
        p95LatencyMs: computePercentile(m.latencies, 0.95),
      };
    })
    .sort((a, b) => {
      if (b.costUsd !== a.costUsd) return b.costUsd - a.costUsd;
      if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens;
      return a.model.localeCompare(b.model);
    });

  const byDay: DailyUsageSummary[] = Array.from(dayMap.entries())
    .map(([day, d]) => ({
      day,
      requests: d.requests,
      inputTokens: d.inputTokens,
      outputTokens: d.outputTokens,
      totalTokens: d.inputTokens + d.outputTokens,
      costUsd: Math.round(d.costUsd * 1_000_000) / 1_000_000,
    }))
    .sort((a, b) => a.day.localeCompare(b.day));

  const budget = classifyBudgetStatus(roundedTotalCost, budgetUsd);

  return {
    requests,
    inputTokens,
    outputTokens,
    totalTokens,
    totalCostUsd: roundedTotalCost,
    budgetUsd: budget.budgetUsd,
    budgetUtilization: budget.utilization,
    budgetUtilizationPct: budget.utilizationPct,
    budgetStatus: budget.status,
    p50LatencyMs: computePercentile(allLatencies, 0.5),
    p95LatencyMs: computePercentile(allLatencies, 0.95),
    byModel,
    byDay,
    skippedInvalidRecords,
  };
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and escapes RFC 4180 CSV fields.
 * Strings beginning with =, +, -, @, tab, or CR are prefixed with a single quote.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const needsFormulaGuard = /^[=+\-@\t\r]/.test(raw);
  const safe = needsFormulaGuard ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** Builds a formula-safe CSV export string for usage records. */
export function buildUsageCsv(records: readonly UsageRecord[]): string {
  const headers = ['timestamp', 'day', 'model', 'input_tokens', 'output_tokens', 'total_tokens', 'cost_usd', 'latency_ms'];
  const lines = [headers.join(',')];

  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    const inTok = toNonNegativeFinite(rec.inputTokens);
    const outTok = toNonNegativeFinite(rec.outputTokens);
    const cost = toNonNegativeFinite(rec.costUsd);
    if (inTok === null || outTok === null || cost === null) continue;
    const latency = rec.latencyMs !== undefined ? toNonNegativeFinite(rec.latencyMs) : null;
    lines.push(
      [
        escapeCsvCell(rec.timestamp),
        escapeCsvCell(normalizeDay(rec.timestamp)),
        escapeCsvCell(rec.model),
        escapeCsvCell(inTok),
        escapeCsvCell(outTok),
        escapeCsvCell(inTok + outTok),
        escapeCsvCell(cost.toFixed(6)),
        escapeCsvCell(latency === null ? '' : Math.round(latency)),
      ].join(','),
    );
  }
  return lines.join('\n');
}

function formatUsd(amount: number): string {
  if (!Number.isFinite(amount)) return '$0.00';
  if (amount > 0 && amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(2)}`;
}

function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return Math.round(count).toLocaleString();
}

function formatLatency(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

function budgetTone(status: BudgetStatus): 'ok' | 'warn' | 'bad' | 'muted' {
  if (status === 'critical') return 'bad';
  if (status === 'warning') return 'warn';
  if (status === 'ok') return 'ok';
  return 'muted';
}

function budgetColor(status: BudgetStatus): string {
  if (status === 'critical') return 'var(--crimson)';
  if (status === 'warning') return 'var(--amber)';
  if (status === 'ok') return 'var(--emerald)';
  return 'var(--ink-3)';
}

function budgetLabel(status: BudgetStatus): string {
  if (status === 'critical') return 'Budget exceeded';
  if (status === 'warning') return 'Approaching budget';
  if (status === 'ok') return 'Within budget';
  return 'No budget set';
}

/**
 * Tactile, theme-matched self-contained Agent Cost & Usage Dashboard.
 */
export function CostDashboard({
  records,
  budgetUsd = null,
  loading = false,
  error = null,
  onRetry,
  title = 'Agent Cost & Usage',
  subtitle = 'Token spend, daily trends, budget utilization, and latency',
  exportFilename = 'breadbox-agent-usage.csv',
  onExported,
}: CostDashboardProps) {
  const [view, setView] = useState<'models' | 'daily'>('models');
  const [exportNote, setExportNote] = useState<string | null>(null);

  const summary = useMemo(() => summarizeUsageRecords(records, budgetUsd), [records, budgetUsd]);

  const maxDayCost = useMemo(
    () => summary.byDay.reduce((max, d) => Math.max(max, d.costUsd), 0),
    [summary.byDay],
  );

  const handleExportCsv = useCallback(() => {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      setExportNote('CSV export is unavailable in this environment.');
      return;
    }
    const csv = buildUsageCsv(records);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = exportFilename;
      link.rel = 'noopener';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setExportNote(`Exported ${summary.requests} rows.`);
      onExported?.(exportFilename, summary.requests);
    } finally {
      // Always revoke object URL to prevent memory leaks.
      URL.revokeObjectURL(objectUrl);
    }
  }, [exportFilename, onExported, records, summary.requests]);

  const cardStyle = {
    background: 'var(--panel)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    padding: '14px 16px',
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 14,
    color: 'var(--ink)',
  };

  const kpiStyle = {
    background: 'var(--panel-2)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
    padding: '10px 12px',
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 2,
    minWidth: 0,
  };

  return (
    <section aria-label={title} data-testid="cost-dashboard" style={cardStyle}>
      <header style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: 'var(--orange-soft)',
              border: '1px solid var(--orange-border)',
              color: 'var(--orange-dark)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Icon name="gauge" size={16} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{title}</h2>
            <p style={{ margin: 0, fontSize: 11.5, color: 'var(--ink-2)' }}>{subtitle}</p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {exportNote && (
            <span className="small muted" role="status">
              {exportNote}
            </span>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={loading || summary.requests === 0}
            data-testid="cost-dashboard-export"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 10px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-strong)',
              background: 'var(--panel)',
              fontSize: 12,
              fontWeight: 500,
            }}
          >
            <Icon name="download" size={13} />
            Export CSV
          </button>
        </div>
      </header>

      {loading ? (
        <div
          role="status"
          data-testid="cost-dashboard-loading"
          style={{
            padding: '28px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            color: 'var(--ink-2)',
            background: 'var(--panel-2)',
            borderRadius: 'var(--radius-sm)',
            border: '1px dashed var(--border)',
          }}
        >
          <Spinner small />
          <span>Loading usage metrics…</span>
        </div>
      ) : error ? (
        <div
          role="alert"
          data-testid="cost-dashboard-error"
          style={{
            padding: '16px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--crimson-soft)',
            border: '1px solid rgba(224, 36, 36, 0.25)',
            color: 'var(--crimson)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="warning" size={15} />
            <span>{error}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              style={{
                padding: '5px 10px',
                borderRadius: 6,
                background: 'var(--panel)',
                border: '1px solid var(--border-strong)',
                color: 'var(--ink)',
                fontSize: 12,
                fontWeight: 500,
              }}
            >
              Retry
            </button>
          )}
        </div>
      ) : summary.requests === 0 ? (
        <div
          role="status"
          data-testid="cost-dashboard-empty"
          style={{
            padding: '28px 16px',
            textAlign: 'center',
            background: 'var(--panel-2)',
            border: '1px dashed var(--border)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--ink-2)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Icon name="activity" size={20} style={{ color: 'var(--ink-3)' }} />
          <div style={{ fontWeight: 500, color: 'var(--ink)' }}>No usage recorded yet</div>
          <div className="small">Agent requests, token counts, and costs will appear here after the first run.</div>
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
            <div style={kpiStyle}>
              <span style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-3)' }}>Total Spend</span>
              <span className="mono" style={{ fontSize: 18, fontWeight: 600 }} data-testid="cost-total-spend">
                {formatUsd(summary.totalCostUsd)}
              </span>
              <span className="small muted">{summary.requests} requests</span>
            </div>
            <div style={kpiStyle}>
              <span style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-3)' }}>Total Tokens</span>
              <span className="mono" style={{ fontSize: 18, fontWeight: 600 }}>
                {formatTokens(summary.totalTokens)}
              </span>
              <span className="small muted">
                {formatTokens(summary.inputTokens)} in · {formatTokens(summary.outputTokens)} out
              </span>
            </div>
            <div style={kpiStyle}>
              <span style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-3)' }}>Latency p50</span>
              <span className="mono" style={{ fontSize: 18, fontWeight: 600 }}>
                {formatLatency(summary.p50LatencyMs)}
              </span>
              <span className="small muted">Median response</span>
            </div>
            <div style={kpiStyle}>
              <span style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-3)' }}>Latency p95</span>
              <span className="mono" style={{ fontSize: 18, fontWeight: 600 }}>
                {formatLatency(summary.p95LatencyMs)}
              </span>
              <span className="small muted">Tail response</span>
            </div>
          </div>

          <div
            data-testid="cost-budget-gauge"
            style={{
              background: 'var(--panel-2)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              padding: '10px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500 }}>
                <StatusDot tone={budgetTone(summary.budgetStatus)} />
                <span>{budgetLabel(summary.budgetStatus)}</span>
              </div>
              <span className="mono small" style={{ color: 'var(--ink-2)' }}>
                {summary.budgetUsd !== null && summary.budgetUtilizationPct !== null
                  ? `${formatUsd(summary.totalCostUsd)} / ${formatUsd(summary.budgetUsd)} (${summary.budgetUtilizationPct.toFixed(1)}%)`
                  : `${formatUsd(summary.totalCostUsd)} spent · budget unset`}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Budget utilization"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={summary.budgetUtilizationPct !== null ? Math.min(100, Math.round(summary.budgetUtilizationPct)) : 0}
              style={{
                height: 8,
                borderRadius: 999,
                background: 'var(--well)',
                overflow: 'hidden',
                position: 'relative',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${summary.budgetUtilizationPct !== null ? Math.min(100, Math.max(0, summary.budgetUtilizationPct)) : 0}%`,
                  background: budgetColor(summary.budgetStatus),
                  borderRadius: 999,
                  transition: 'width 180ms ease',
                }}
              />
            </div>
            {summary.budgetStatus === 'warning' && (
              <div className="small warn-text">Spend has reached at least 80% of the configured budget.</div>
            )}
            {summary.budgetStatus === 'critical' && (
              <div className="small bad-text">Spend has reached or exceeded 100% of the configured budget.</div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div role="tablist" aria-label="Usage breakdown view" style={{ display: 'inline-flex', gap: 4, background: 'var(--well)', padding: 3, borderRadius: 8 }}>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'models'}
                onClick={() => setView('models')}
                style={{
                  padding: '4px 10px',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 500,
                  background: view === 'models' ? 'var(--panel)' : 'transparent',
                  border: view === 'models' ? '1px solid var(--border)' : '1px solid transparent',
                }}
              >
                By Model ({summary.byModel.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'daily'}
                onClick={() => setView('daily')}
                style={{
                  padding: '4px 10px',
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 500,
                  background: view === 'daily' ? 'var(--panel)' : 'transparent',
                  border: view === 'daily' ? '1px solid var(--border)' : '1px solid transparent',
                }}
              >
                By Day ({summary.byDay.length})
              </button>
            </div>
            {summary.skippedInvalidRecords > 0 && (
              <span className="small warn-text">
                Skipped {summary.skippedInvalidRecords} invalid {summary.skippedInvalidRecords === 1 ? 'record' : 'records'}
              </span>
            )}
          </div>

          {view === 'models' ? (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--ink-3)', fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)' }}>Model</th>
                    <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>Reqs</th>
                    <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>Tokens</th>
                    <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>p50 / p95</th>
                    <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>Spend</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.byModel.map((m) => (
                    <tr key={m.model}>
                      <td style={{ padding: '8px', borderBottom: '1px solid var(--border)' }}>
                        <div className="mono" style={{ fontWeight: 500 }}>
                          {m.model}
                        </div>
                        <div style={{ height: 4, marginTop: 4, borderRadius: 999, background: 'var(--well)', overflow: 'hidden', maxWidth: 180 }}>
                          <div style={{ height: '100%', width: `${Math.min(100, Math.round(m.shareOfCost * 100))}%`, background: 'var(--orange)' }} />
                        </div>
                      </td>
                      <td className="mono" style={{ padding: '8px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>
                        {m.requests}
                      </td>
                      <td className="mono" style={{ padding: '8px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>
                        {formatTokens(m.totalTokens)}
                      </td>
                      <td className="mono" style={{ padding: '8px', borderBottom: '1px solid var(--border)', textAlign: 'right', color: 'var(--ink-2)' }}>
                        {formatLatency(m.p50LatencyMs)} / {formatLatency(m.p95LatencyMs)}
                      </td>
                      <td className="mono" style={{ padding: '8px', borderBottom: '1px solid var(--border)', textAlign: 'right', fontWeight: 600 }}>
                        {formatUsd(m.costUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {summary.byDay.map((d) => {
                const widthPct = maxDayCost > 0 ? Math.max(2, Math.round((d.costUsd / maxDayCost) * 100)) : 0;
                return (
                  <div
                    key={d.day}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '92px 1fr 74px 74px',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12,
                    }}
                  >
                    <span className="mono muted">{d.day}</span>
                    <div style={{ height: 10, borderRadius: 999, background: 'var(--well)', overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${widthPct}%`, background: 'var(--orange)', borderRadius: 999 }} />
                    </div>
                    <span className="mono muted" style={{ textAlign: 'right' }}>
                      {formatTokens(d.totalTokens)}
                    </span>
                    <span className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatUsd(d.costUsd)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
