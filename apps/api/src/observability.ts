// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';

export const CORRELATION_HEADER = 'x-request-id';
export const REDACTED = '[REDACTED]';
export const REDACTED_EMAIL = '[REDACTED_EMAIL]';

const CORRELATION_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export function isValidCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && CORRELATION_ID_RE.test(value);
}

/**
 * Generate a safe request correlation ID suitable for HTTP headers and logs.
 */
export function generateCorrelationId(prefix?: string): string {
  const id = randomUUID();
  if (!prefix) return id;
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 32);
  return cleanPrefix ? `${cleanPrefix}-${id}` : id;
}

/**
 * Reuse a valid incoming correlation header when present; otherwise generate a new ID.
 * Rejects oversized, empty, or CRLF/injection-prone values.
 */
export function resolveCorrelationId(
  headers?: Record<string, string | string[] | undefined>,
  headerName = CORRELATION_HEADER,
): string {
  if (headers) {
    const target = headerName.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() !== target) continue;
      const candidate = Array.isArray(v) ? v[0] : v;
      if (isValidCorrelationId(candidate?.trim())) {
        return candidate.trim();
      }
      break;
    }
  }
  return generateCorrelationId();
}

// ---------------------------------------------------------------------------
// Automatic Secret & PII Redaction
// ---------------------------------------------------------------------------

const DEFAULT_SECRET_KEY_PARTS = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'apikey',
  'api_key',
  'api-key',
  'privatekey',
  'private_key',
  'private-key',
  'clientsecret',
  'client_secret',
  'client-secret',
  'credential',
  'sessionid',
  'session_id',
  'session-id',
  'bearer',
  'smtp_pass',
  'smtppass',
  'jwt',
  'signingkey',
  'signing_key',
  'encryptionkey',
  'encryption_key',
  'database_url',
  'databaseurl',
  'dsn',
];

const AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const API_KEY_TOKEN_RE =
  /\b(sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|(?:pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|glpat-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

export interface RedactOptions {
  extraSecretKeys?: readonly string[];
  redactEmails?: boolean;
  maxDepth?: number;
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

function buildSecretKeyMatcher(extraKeys?: readonly string[]): (key: string) => boolean {
  const normalizedExtras = (extraKeys ?? []).map(normalizeKey).filter(Boolean);
  const all = [...DEFAULT_SECRET_KEY_PARTS, ...normalizedExtras];
  return (key: string): boolean => {
    const k = normalizeKey(key);
    if (!k) return false;
    if (k === 'x-api-key' || k === 'x-auth-token' || k === 'x-session-token') return true;
    return all.some((part) => k === part || k.includes(part));
  };
}

export function redactString(input: string, redactEmails = true): string {
  let out = input
    .replace(AUTH_SCHEME_RE, '$1 ' + REDACTED)
    .replace(API_KEY_TOKEN_RE, REDACTED)
    .replace(JWT_RE, REDACTED);
  if (redactEmails) {
    out = out.replace(EMAIL_RE, REDACTED_EMAIL);
  }
  return out;
}

function redactInner(
  value: unknown,
  isSecretKey: (key: string) => boolean,
  redactEmails: boolean,
  depth: number,
  maxDepth: number,
  seen: WeakSet<object>,
): unknown {
  if (value === null || value === undefined) return value;
  const t = typeof value;
  if (t === 'string') return redactString(value as string, redactEmails);
  if (t === 'number' || t === 'boolean') return value;
  if (t === 'bigint') return String(value);
  if (t === 'function' || t === 'symbol') return `[${t}]`;

  if (value instanceof Date) return value.toISOString();
  if (value instanceof RegExp) return value.toString();

  if (typeof value === 'object') {
    if (seen.has(value)) return '[Circular]';
    if (depth >= maxDepth) return '[MaxDepth]';
    seen.add(value);

    if (value instanceof Error) {
      const errObj: Record<string, unknown> = {
        name: value.name,
        message: redactString(value.message, redactEmails),
      };
      if (value.stack) {
        errObj.stack = redactString(value.stack, redactEmails);
      }
      const code = (value as { code?: unknown }).code;
      if (code !== undefined) {
        errObj.code = redactInner(code, isSecretKey, redactEmails, depth + 1, maxDepth, seen);
      }
      seen.delete(value);
      return errObj;
    }

    if (Array.isArray(value)) {
      const out = value.map((item) => redactInner(item, isSecretKey, redactEmails, depth + 1, maxDepth, seen));
      seen.delete(value);
      return out;
    }

    if (value instanceof Map) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of value.entries()) {
        const keyStr = String(k);
        out[keyStr] = isSecretKey(keyStr)
          ? REDACTED
          : redactInner(v, isSecretKey, redactEmails, depth + 1, maxDepth, seen);
      }
      seen.delete(value);
      return out;
    }

    if (value instanceof Set) {
      const out = [...value].map((item) => redactInner(item, isSecretKey, redactEmails, depth + 1, maxDepth, seen));
      seen.delete(value);
      return out;
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (isSecretKey(k)) {
        out[k] = REDACTED;
      } else if (redactEmails && normalizeKey(k).includes('email') && typeof v === 'string') {
        out[k] = REDACTED_EMAIL;
      } else {
        out[k] = redactInner(v, isSecretKey, redactEmails, depth + 1, maxDepth, seen);
      }
    }
    seen.delete(value);
    return out;
  }

  return String(value);
}

/**
 * Recursively redact secret keys, bearer/basic auth headers, API tokens, JWTs,
 * and email addresses from arbitrary structured log payloads.
 */
export function redactValue(value: unknown, options: RedactOptions = {}): unknown {
  const isSecretKey = buildSecretKeyMatcher(options.extraSecretKeys);
  const redactEmails = options.redactEmails ?? true;
  const maxDepth = options.maxDepth ?? 8;
  return redactInner(value, isSecretKey, redactEmails, 0, maxDepth, new WeakSet<object>());
}

// ---------------------------------------------------------------------------
// Structured JSON Logger
// ---------------------------------------------------------------------------

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface LoggerOptions {
  service?: string;
  level?: LogLevel;
  sink?: (line: string) => void;
  base?: Record<string, unknown>;
  now?: () => Date;
  extraSecretKeys?: readonly string[];
  redactEmails?: boolean;
  maxDepth?: number;
}

export interface Logger {
  debug: (msg: string, fields?: Record<string, unknown>) => void;
  info: (msg: string, fields?: Record<string, unknown>) => void;
  warn: (msg: string, fields?: Record<string, unknown>) => void;
  error: (msg: string, fields?: Record<string, unknown>) => void;
  child: (bindings: Record<string, unknown>) => Logger;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const service = options.service;
  const minRank = LOG_LEVEL_RANK[options.level ?? 'info'];
  const sink = options.sink ?? ((line: string) => process.stdout.write(`${line}\n`));
  const now = options.now ?? (() => new Date());
  const redactOpts: RedactOptions = {
    extraSecretKeys: options.extraSecretKeys,
    redactEmails: options.redactEmails ?? true,
    maxDepth: options.maxDepth ?? 8,
  };
  const baseFields = options.base
    ? (redactValue(options.base, redactOpts) as Record<string, unknown>)
    : undefined;

  function emit(level: LogLevel, msg: string, fields?: Record<string, unknown>): void {
    if (LOG_LEVEL_RANK[level] < minRank) return;
    const record: Record<string, unknown> = {
      ts: now().toISOString(),
      level,
    };
    if (service) record.service = service;
    record.msg = redactString(msg, redactOpts.redactEmails ?? true);
    if (baseFields) {
      Object.assign(record, baseFields);
    }
    if (fields) {
      const redacted = redactValue(fields, redactOpts) as Record<string, unknown>;
      for (const [k, v] of Object.entries(redacted)) {
        if (k === 'ts' || k === 'level' || k === 'msg') {
          record[`field_${k}`] = v;
        } else {
          record[k] = v;
        }
      }
    }
    sink(JSON.stringify(record));
  }

  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    child: (bindings: Record<string, unknown>) => {
      const merged = { ...(baseFields ?? {}), ...(redactValue(bindings, redactOpts) as Record<string, unknown>) };
      return createLogger({
        ...options,
        base: merged,
        sink,
        now,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Prometheus-Format Metrics Registry
// ---------------------------------------------------------------------------

const PROM_METRIC_NAME_RE = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const PROM_LABEL_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const MAX_LABEL_VALUE_LEN = 256;

export const DEFAULT_HISTOGRAM_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export type Labels = Record<string, string | number | boolean | undefined>;

export function sanitizeMetricName(name: string): string {
  const cleaned = name.trim().replace(/[^a-zA-Z0-9_:]/g, '_');
  if (!cleaned) return 'unnamed_metric';
  const normalized = /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
  if (!PROM_METRIC_NAME_RE.test(normalized)) {
    throw new Error(`Invalid Prometheus metric name: ${name}`);
  }
  return normalized;
}

export function sanitizeLabelName(name: string): string {
  let cleaned = name.trim().replace(/[^a-zA-Z0-9_]/g, '_');
  if (!cleaned) return 'label';
  if (/^[0-9]/.test(cleaned)) cleaned = `_${cleaned}`;
  if (cleaned.startsWith('__')) cleaned = `user_${cleaned.slice(2)}`;
  if (!PROM_LABEL_NAME_RE.test(cleaned)) {
    throw new Error(`Invalid Prometheus label name: ${name}`);
  }
  return cleaned;
}

export function sanitizeLabelValue(value: unknown): string {
  if (value === undefined || value === null) return '';
  const stripped = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ');
  return stripped.length > MAX_LABEL_VALUE_LEN ? stripped.slice(0, MAX_LABEL_VALUE_LEN) : stripped;
}

function escapePromLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function escapePromHelp(help: string): string {
  return help.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

function formatPromValue(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Number.POSITIVE_INFINITY) return '+Inf';
  if (value === Number.NEGATIVE_INFINITY) return '-Inf';
  return Object.is(value, -0) ? '0' : String(value);
}

function normalizeLabelSet(
  allowedNames: readonly string[] | undefined,
  labels: Labels | undefined,
): { key: string; pairs: Array<[string, string]> } {
  const entries: Array<[string, string]> = [];
  if (allowedNames && allowedNames.length > 0) {
    for (const name of allowedNames) {
      const raw = labels ? labels[name] : undefined;
      entries.push([name, sanitizeLabelValue(raw)]);
    }
  } else if (labels) {
    for (const [k, v] of Object.entries(labels).sort(([a], [b]) => a.localeCompare(b))) {
      const name = sanitizeLabelName(k);
      entries.push([name, sanitizeLabelValue(v)]);
    }
  }
  // Canonical key that cannot collide with label values containing commas/equals.
  const key = JSON.stringify(entries);
  return { key, pairs: entries };
}

function formatLabelBlock(pairs: Array<[string, string]>, extra?: [string, string]): string {
  const all = extra ? [...pairs, extra] : pairs;
  if (all.length === 0) return '';
  const rendered = all.map(([k, v]) => `${k}="${escapePromLabelValue(v)}"`).join(',');
  return `{${rendered}}`;
}

export interface MetricConfig {
  name: string;
  help: string;
  labelNames?: readonly string[];
  maxSeries?: number;
}

export interface HistogramConfig extends MetricConfig {
  buckets?: readonly number[];
}

export interface CounterMetric {
  readonly name: string;
  readonly help: string;
  inc: (labels?: Labels, value?: number) => boolean;
  get: (labels?: Labels) => number;
  seriesCount: () => number;
  overflowCount: () => number;
  reset: () => void;
}

export interface GaugeMetric {
  readonly name: string;
  readonly help: string;
  set: (labels: Labels | undefined, value: number) => boolean;
  inc: (labels?: Labels, value?: number) => boolean;
  dec: (labels?: Labels, value?: number) => boolean;
  get: (labels?: Labels) => number;
  seriesCount: () => number;
  overflowCount: () => number;
  reset: () => void;
}

export interface HistogramSample {
  count: number;
  sum: number;
  buckets: Record<string, number>;
}

export interface HistogramMetric {
  readonly name: string;
  readonly help: string;
  readonly buckets: readonly number[];
  observe: (labels: Labels | undefined, value: number) => boolean;
  get: (labels?: Labels) => HistogramSample | undefined;
  seriesCount: () => number;
  overflowCount: () => number;
  reset: () => void;
}

interface RenderableMetric {
  readonly name: string;
  renderLines: () => string[];
  overflowCount: () => number;
  reset: () => void;
}

export interface MetricsRegistryOptions {
  defaultMaxSeries?: number;
  prefix?: string;
}

export interface MetricsRegistry {
  counter: (config: MetricConfig) => CounterMetric;
  gauge: (config: MetricConfig) => GaugeMetric;
  histogram: (config: HistogramConfig) => HistogramMetric;
  render: () => string;
  getOverflowTotal: () => number;
  reset: () => void;
}

export function createMetricsRegistry(options: MetricsRegistryOptions = {}): MetricsRegistry {
  const defaultMaxSeries = Math.max(1, Math.floor(options.defaultMaxSeries ?? 200));
  const prefix = options.prefix ? sanitizeMetricName(options.prefix).replace(/_+$/, '') + '_' : '';
  const metrics = new Map<string, RenderableMetric>();

  function resolveName(rawName: string): string {
    return sanitizeMetricName(prefix ? `${prefix}${rawName}` : rawName);
  }

  function resolveLabelNames(raw?: readonly string[]): readonly string[] {
    if (!raw || raw.length === 0) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const r of raw) {
      const s = sanitizeLabelName(r);
      if (!seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
    return out.sort();
  }

  function resolveMaxSeries(maxSeries?: number): number {
    if (maxSeries === undefined) return defaultMaxSeries;
    return Math.max(1, Math.floor(maxSeries));
  }

  function ensureUnique(name: string): void {
    if (metrics.has(name)) {
      throw new Error(`Metric "${name}" is already registered`);
    }
  }

  function counter(config: MetricConfig): CounterMetric {
    const name = resolveName(config.name);
    ensureUnique(name);
    const help = escapePromHelp(config.help);
    const labelNames = resolveLabelNames(config.labelNames);
    const maxSeries = resolveMaxSeries(config.maxSeries);
    const series = new Map<string, { pairs: Array<[string, string]>; value: number }>();
    let overflows = 0;

    const metric: CounterMetric = {
      name,
      help: config.help,
      inc(labels, value = 1): boolean {
        if (!Number.isFinite(value) || value < 0) {
          throw new RangeError(`Counter "${name}" increment must be a non-negative finite number`);
        }
        const { key, pairs } = normalizeLabelSet(labelNames, labels);
        const existing = series.get(key);
        if (existing) {
          existing.value += value;
          return true;
        }
        if (series.size >= maxSeries) {
          overflows += 1;
          return false;
        }
        series.set(key, { pairs, value });
        return true;
      },
      get(labels): number {
        const { key } = normalizeLabelSet(labelNames, labels);
        return series.get(key)?.value ?? 0;
      },
      seriesCount: () => series.size,
      overflowCount: () => overflows,
      reset: () => {
        series.clear();
        overflows = 0;
      },
    };

    metrics.set(name, {
      name,
      overflowCount: () => overflows,
      reset: metric.reset,
      renderLines(): string[] {
        const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} counter`];
        const sorted = [...series.entries()].sort(([a], [b]) => a.localeCompare(b));
        for (const [, s] of sorted) {
          lines.push(`${name}${formatLabelBlock(s.pairs)} ${formatPromValue(s.value)}`);
        }
        return lines;
      },
    });

    return metric;
  }

  function gauge(config: MetricConfig): GaugeMetric {
    const name = resolveName(config.name);
    ensureUnique(name);
    const help = escapePromHelp(config.help);
    const labelNames = resolveLabelNames(config.labelNames);
    const maxSeries = resolveMaxSeries(config.maxSeries);
    const series = new Map<string, { pairs: Array<[string, string]>; value: number }>();
    let overflows = 0;

    function upsert(labels: Labels | undefined, fn: (current: number) => number): boolean {
      const { key, pairs } = normalizeLabelSet(labelNames, labels);
      const existing = series.get(key);
      if (existing) {
        existing.value = fn(existing.value);
        return true;
      }
      if (series.size >= maxSeries) {
        overflows += 1;
        return false;
      }
      series.set(key, { pairs, value: fn(0) });
      return true;
    }

    const metric: GaugeMetric = {
      name,
      help: config.help,
      set(labels, value): boolean {
        if (!Number.isFinite(value)) {
          throw new RangeError(`Gauge "${name}" value must be finite`);
        }
        return upsert(labels, () => value);
      },
      inc(labels, value = 1): boolean {
        if (!Number.isFinite(value)) {
          throw new RangeError(`Gauge "${name}" increment must be finite`);
        }
        return upsert(labels, (cur) => cur + value);
      },
      dec(labels, value = 1): boolean {
        if (!Number.isFinite(value)) {
          throw new RangeError(`Gauge "${name}" decrement must be finite`);
        }
        return upsert(labels, (cur) => cur - value);
      },
      get(labels): number {
        const { key } = normalizeLabelSet(labelNames, labels);
        return series.get(key)?.value ?? 0;
      },
      seriesCount: () => series.size,
      overflowCount: () => overflows,
      reset: () => {
        series.clear();
        overflows = 0;
      },
    };

    metrics.set(name, {
      name,
      overflowCount: () => overflows,
      reset: metric.reset,
      renderLines(): string[] {
        const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} gauge`];
        const sorted = [...series.entries()].sort(([a], [b]) => a.localeCompare(b));
        for (const [, s] of sorted) {
          lines.push(`${name}${formatLabelBlock(s.pairs)} ${formatPromValue(s.value)}`);
        }
        return lines;
      },
    });

    return metric;
  }

  function histogram(config: HistogramConfig): HistogramMetric {
    const name = resolveName(config.name);
    ensureUnique(name);
    const help = escapePromHelp(config.help);
    const labelNames = resolveLabelNames(config.labelNames);
    const maxSeries = resolveMaxSeries(config.maxSeries);
    const rawBuckets = config.buckets ?? DEFAULT_HISTOGRAM_BUCKETS;
    const buckets = [...new Set(rawBuckets.filter((b) => Number.isFinite(b)))].sort((a, b) => a - b);
    if (buckets.length === 0) {
      throw new RangeError(`Histogram "${name}" must define at least one finite bucket boundary`);
    }

    const series = new Map<
      string,
      { pairs: Array<[string, string]>; bucketCounts: number[]; sum: number; count: number }
    >();
    let overflows = 0;

    const metric: HistogramMetric = {
      name,
      help: config.help,
      buckets,
      observe(labels, value): boolean {
        if (!Number.isFinite(value)) {
          throw new RangeError(`Histogram "${name}" observation must be finite`);
        }
        const { key, pairs } = normalizeLabelSet(labelNames, labels);
        let entry = series.get(key);
        if (!entry) {
          if (series.size >= maxSeries) {
            overflows += 1;
            return false;
          }
          entry = { pairs, bucketCounts: new Array<number>(buckets.length).fill(0), sum: 0, count: 0 };
          series.set(key, entry);
        }
        for (let i = 0; i < buckets.length; i++) {
          if (value <= buckets[i]) {
            entry.bucketCounts[i] += 1;
          }
        }
        entry.sum += value;
        entry.count += 1;
        return true;
      },
      get(labels): HistogramSample | undefined {
        const { key } = normalizeLabelSet(labelNames, labels);
        const entry = series.get(key);
        if (!entry) return undefined;
        const outBuckets: Record<string, number> = {};
        for (let i = 0; i < buckets.length; i++) {
          outBuckets[String(buckets[i])] = entry.bucketCounts[i];
        }
        outBuckets['+Inf'] = entry.count;
        return { count: entry.count, sum: entry.sum, buckets: outBuckets };
      },
      seriesCount: () => series.size,
      overflowCount: () => overflows,
      reset: () => {
        series.clear();
        overflows = 0;
      },
    };

    metrics.set(name, {
      name,
      overflowCount: () => overflows,
      reset: metric.reset,
      renderLines(): string[] {
        const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} histogram`];
        const sorted = [...series.entries()].sort(([a], [b]) => a.localeCompare(b));
        for (const [, s] of sorted) {
          for (let i = 0; i < buckets.length; i++) {
            lines.push(
              `${name}_bucket${formatLabelBlock(s.pairs, ['le', formatPromValue(buckets[i])])} ${s.bucketCounts[i]}`,
            );
          }
          lines.push(`${name}_bucket${formatLabelBlock(s.pairs, ['le', '+Inf'])} ${s.count}`);
          lines.push(`${name}_sum${formatLabelBlock(s.pairs)} ${formatPromValue(s.sum)}`);
          lines.push(`${name}_count${formatLabelBlock(s.pairs)} ${s.count}`);
        }
        return lines;
      },
    });

    return metric;
  }

  function getOverflowTotal(): number {
    let total = 0;
    for (const m of metrics.values()) total += m.overflowCount();
    return total;
  }

  function render(): string {
    const sections: string[] = [];
    const sortedMetrics = [...metrics.values()].sort((a, b) => a.name.localeCompare(b.name));
    const overflowLines: string[] = [];
    for (const m of sortedMetrics) {
      sections.push(m.renderLines().join('\n'));
      const ov = m.overflowCount();
      if (ov > 0) {
        overflowLines.push(`metrics_cardinality_overflow_total{metric="${escapePromLabelValue(m.name)}"} ${ov}`);
      }
    }
    if (overflowLines.length > 0) {
      sections.push(
        [
          '# HELP metrics_cardinality_overflow_total Observations dropped due to metric cardinality cap',
          '# TYPE metrics_cardinality_overflow_total counter',
          ...overflowLines,
        ].join('\n'),
      );
    }
    return sections.length > 0 ? `${sections.join('\n')}\n` : '';
  }

  function reset(): void {
    for (const m of metrics.values()) m.reset();
  }

  return { counter, gauge, histogram, render, getOverflowTotal, reset };
}

// ---------------------------------------------------------------------------
// Per-User / Model LLM Token + Cost Ledger
// ---------------------------------------------------------------------------

export interface ModelPricing {
  inputPer1MTokensUsd: number;
  outputPer1MTokensUsd: number;
  cachedInputPer1MTokensUsd?: number;
}

export const DEFAULT_MODEL_PRICING: Readonly<Record<string, ModelPricing>> = {
  'claude-sonnet-4': { inputPer1MTokensUsd: 3, outputPer1MTokensUsd: 15, cachedInputPer1MTokensUsd: 0.3 },
  'claude-opus-4': { inputPer1MTokensUsd: 15, outputPer1MTokensUsd: 75, cachedInputPer1MTokensUsd: 1.5 },
  'gpt-4o': { inputPer1MTokensUsd: 2.5, outputPer1MTokensUsd: 10, cachedInputPer1MTokensUsd: 1.25 },
  'gpt-4o-mini': { inputPer1MTokensUsd: 0.15, outputPer1MTokensUsd: 0.6, cachedInputPer1MTokensUsd: 0.075 },
  'gemini-2.5-pro': { inputPer1MTokensUsd: 1.25, outputPer1MTokensUsd: 10, cachedInputPer1MTokensUsd: 0.3125 },
  'gemini-2.5-flash': { inputPer1MTokensUsd: 0.15, outputPer1MTokensUsd: 0.6, cachedInputPer1MTokensUsd: 0.0375 },
};

function safeNonNegative(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

export function estimateCostUsd(
  model: string,
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number },
  pricingTable: Readonly<Record<string, ModelPricing>> = DEFAULT_MODEL_PRICING,
): number {
  const pricing = pricingTable[model];
  if (!pricing) return 0;
  const input = safeNonNegative(usage.inputTokens);
  const output = safeNonNegative(usage.outputTokens);
  const cached = safeNonNegative(usage.cachedInputTokens);
  const cachedRate = pricing.cachedInputPer1MTokensUsd ?? pricing.inputPer1MTokensUsd;
  const cost =
    (input / 1_000_000) * pricing.inputPer1MTokensUsd +
    (output / 1_000_000) * pricing.outputPer1MTokensUsd +
    (cached / 1_000_000) * cachedRate;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export interface LlmUsageInput {
  userId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  costUsd?: number;
  latencyMs?: number;
  requestId?: string;
  ts?: number;
}

export interface LlmUsageEntry {
  userId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
  requestId?: string;
  ts: number;
}

export interface LlmUsageTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
}

export interface LlmCostRollup extends LlmUsageTotals {
  windowStartMs: number;
  windowEndMs: number;
  byUser: Record<string, LlmUsageTotals>;
  byModel: Record<string, LlmUsageTotals>;
  byUserModel: Record<string, LlmUsageTotals>;
}

export type BudgetAlertScope = 'global' | 'user' | 'model';
export type BudgetAlertSeverity = 'warning' | 'critical';

export interface BudgetAlert {
  scope: BudgetAlertScope;
  key: string;
  severity: BudgetAlertSeverity;
  threshold: number;
  spendUsd: number;
  budgetUsd: number;
  utilization: number;
  windowStartMs: number;
  windowEndMs: number;
  triggeredAtMs: number;
}

export interface BudgetConfig {
  windowMs?: number;
  globalUsd?: number;
  perUserUsd?: number;
  perModelUsd?: number;
  userOverridesUsd?: Record<string, number>;
  modelOverridesUsd?: Record<string, number>;
  thresholds?: readonly number[];
}

export interface LlmCostLedgerOptions {
  maxEntries?: number;
  maxAlerts?: number;
  pricing?: Readonly<Record<string, ModelPricing>>;
  budget?: BudgetConfig;
  now?: () => number;
  onBudgetAlert?: (alert: BudgetAlert) => void;
}

export interface RollupOptions {
  windowMs?: number;
  now?: number;
  userId?: string;
  model?: string;
}

export interface LlmCostLedger {
  record: (input: LlmUsageInput) => LlmUsageEntry;
  rollup: (options?: RollupOptions) => LlmCostRollup;
  getEntries: () => LlmUsageEntry[];
  getAlerts: () => BudgetAlert[];
  size: () => number;
  capacity: () => number;
  evictedCount: () => number;
  clear: () => void;
}

interface BucketAccumulator {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  totalTokens: number;
  costUsd: number;
  latencies: number[];
}

function newAccumulator(): BucketAccumulator {
  return {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    latencies: [],
  };
}

function addToAccumulator(acc: BucketAccumulator, entry: LlmUsageEntry): void {
  acc.requests += 1;
  acc.inputTokens += entry.inputTokens;
  acc.outputTokens += entry.outputTokens;
  acc.cachedInputTokens += entry.cachedInputTokens;
  acc.totalTokens += entry.totalTokens;
  acc.costUsd += entry.costUsd;
  acc.latencies.push(entry.latencyMs);
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function finalizeAccumulator(acc: BucketAccumulator): LlmUsageTotals {
  const sorted = [...acc.latencies].sort((a, b) => a - b);
  return {
    requests: acc.requests,
    inputTokens: acc.inputTokens,
    outputTokens: acc.outputTokens,
    cachedInputTokens: acc.cachedInputTokens,
    totalTokens: acc.totalTokens,
    costUsd: Math.round(acc.costUsd * 1_000_000) / 1_000_000,
    latencyP50Ms: percentile(sorted, 50),
    latencyP95Ms: percentile(sorted, 95),
  };
}

export function createLlmCostLedger(options: LlmCostLedgerOptions = {}): LlmCostLedger {
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 10_000));
  const maxAlerts = Math.max(1, Math.floor(options.maxAlerts ?? 500));
  const pricing: Record<string, ModelPricing> = { ...DEFAULT_MODEL_PRICING, ...(options.pricing ?? {}) };
  const now = options.now ?? (() => Date.now());
  const budget = options.budget;
  const budgetWindowMs = Math.max(1, budget?.windowMs ?? 24 * 60 * 60 * 1000);
  const thresholds = [...new Set((budget?.thresholds ?? [0.8, 1.0]).filter((t) => Number.isFinite(t) && t > 0))].sort(
    (a, b) => a - b,
  );

  // Bounded ring buffer storage.
  const buffer = new Array<LlmUsageEntry | undefined>(maxEntries);
  let head = 0; // next write slot
  let count = 0;
  let evicted = 0;

  const alerts: BudgetAlert[] = [];
  const emittedAlertKeys = new Set<string>();

  function getEntries(): LlmUsageEntry[] {
    const out: LlmUsageEntry[] = [];
    const start = count < maxEntries ? 0 : head;
    for (let i = 0; i < count; i++) {
      const entry = buffer[(start + i) % maxEntries];
      if (entry) out.push(entry);
    }
    return out;
  }

  function rollup(opts: RollupOptions = {}): LlmCostRollup {
    const endMs = opts.now ?? now();
    const windowMs = opts.windowMs ?? budgetWindowMs;
    const startMs = Number.isFinite(windowMs) ? endMs - Math.max(0, windowMs) : Number.NEGATIVE_INFINITY;

    const total = newAccumulator();
    const byUser = new Map<string, BucketAccumulator>();
    const byModel = new Map<string, BucketAccumulator>();
    const byUserModel = new Map<string, BucketAccumulator>();

    const start = count < maxEntries ? 0 : head;
    for (let i = 0; i < count; i++) {
      const entry = buffer[(start + i) % maxEntries];
      if (!entry) continue;
      if (entry.ts < startMs || entry.ts > endMs) continue;
      if (opts.userId !== undefined && entry.userId !== opts.userId) continue;
      if (opts.model !== undefined && entry.model !== opts.model) continue;

      addToAccumulator(total, entry);

      let uAcc = byUser.get(entry.userId);
      if (!uAcc) {
        uAcc = newAccumulator();
        byUser.set(entry.userId, uAcc);
      }
      addToAccumulator(uAcc, entry);

      let mAcc = byModel.get(entry.model);
      if (!mAcc) {
        mAcc = newAccumulator();
        byModel.set(entry.model, mAcc);
      }
      addToAccumulator(mAcc, entry);

      const umKey = `${entry.userId}::${entry.model}`;
      let umAcc = byUserModel.get(umKey);
      if (!umAcc) {
        umAcc = newAccumulator();
        byUserModel.set(umKey, umAcc);
      }
      addToAccumulator(umAcc, entry);
    }

    const userOut: Record<string, LlmUsageTotals> = {};
    for (const [k, acc] of byUser) userOut[k] = finalizeAccumulator(acc);
    const modelOut: Record<string, LlmUsageTotals> = {};
    for (const [k, acc] of byModel) modelOut[k] = finalizeAccumulator(acc);
    const umOut: Record<string, LlmUsageTotals> = {};
    for (const [k, acc] of byUserModel) umOut[k] = finalizeAccumulator(acc);

    return {
      windowStartMs: startMs,
      windowEndMs: endMs,
      ...finalizeAccumulator(total),
      byUser: userOut,
      byModel: modelOut,
      byUserModel: umOut,
    };
  }

  function evaluateBudget(
    scope: BudgetAlertScope,
    key: string,
    spendUsd: number,
    budgetUsd: number | undefined,
    ts: number,
  ): void {
    if (budgetUsd === undefined || !Number.isFinite(budgetUsd) || budgetUsd <= 0) return;
    const utilization = spendUsd / budgetUsd;
    const windowBucket = Math.floor(ts / budgetWindowMs);
    for (const threshold of thresholds) {
      if (utilization < threshold) continue;
      const dedupeKey = `${scope}:${key}:${threshold}:${windowBucket}`;
      if (emittedAlertKeys.has(dedupeKey)) continue;
      emittedAlertKeys.add(dedupeKey);
      const alert: BudgetAlert = {
        scope,
        key,
        severity: threshold >= 1 ? 'critical' : 'warning',
        threshold,
        spendUsd: Math.round(spendUsd * 1_000_000) / 1_000_000,
        budgetUsd,
        utilization: Math.round(utilization * 10_000) / 10_000,
        windowStartMs: ts - budgetWindowMs,
        windowEndMs: ts,
        triggeredAtMs: ts,
      };
      alerts.push(alert);
      if (alerts.length > maxAlerts) alerts.shift();
      options.onBudgetAlert?.(alert);
    }
  }

  function record(input: LlmUsageInput): LlmUsageEntry {
    const inputTokens = Math.round(safeNonNegative(input.inputTokens));
    const outputTokens = Math.round(safeNonNegative(input.outputTokens));
    const cachedInputTokens = Math.round(safeNonNegative(input.cachedInputTokens));
    const totalTokens = inputTokens + outputTokens + cachedInputTokens;
    const costUsd =
      input.costUsd !== undefined
        ? Math.round(safeNonNegative(input.costUsd) * 1_000_000) / 1_000_000
        : estimateCostUsd(input.model, { inputTokens, outputTokens, cachedInputTokens }, pricing);
    const latencyMs = safeNonNegative(input.latencyMs);
    const ts = typeof input.ts === 'number' && Number.isFinite(input.ts) ? input.ts : now();

    const entry: LlmUsageEntry = {
      userId: input.userId || 'anonymous',
      model: input.model || 'unknown',
      inputTokens,
      outputTokens,
      cachedInputTokens,
      totalTokens,
      costUsd,
      latencyMs,
      ...(input.requestId ? { requestId: input.requestId } : {}),
      ts,
    };

    if (count === maxEntries) {
      evicted += 1;
    } else {
      count += 1;
    }
    buffer[head] = entry;
    head = (head + 1) % maxEntries;

    if (budget) {
      const current = rollup({ windowMs: budgetWindowMs, now: ts });
      evaluateBudget('global', '*', current.costUsd, budget.globalUsd, ts);
      const userBudget = budget.userOverridesUsd?.[entry.userId] ?? budget.perUserUsd;
      evaluateBudget('user', entry.userId, current.byUser[entry.userId]?.costUsd ?? 0, userBudget, ts);
      const modelBudget = budget.modelOverridesUsd?.[entry.model] ?? budget.perModelUsd;
      evaluateBudget('model', entry.model, current.byModel[entry.model]?.costUsd ?? 0, modelBudget, ts);
    }

    return entry;
  }

  return {
    record,
    rollup,
    getEntries,
    getAlerts: () => [...alerts],
    size: () => count,
    capacity: () => maxEntries,
    evictedCount: () => evicted,
    clear: () => {
      buffer.fill(undefined);
      head = 0;
      count = 0;
      evicted = 0;
      alerts.length = 0;
      emittedAlertKeys.clear();
    },
  };
}
