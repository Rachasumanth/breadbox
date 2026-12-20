// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import {
  createLogger,
  createLlmCostLedger,
  createMetricsRegistry,
  estimateCostUsd,
  generateCorrelationId,
  isValidCorrelationId,
  REDACTED,
  REDACTED_EMAIL,
  redactString,
  redactValue,
  resolveCorrelationId,
  sanitizeLabelName,
  sanitizeMetricName,
} from './observability';

describe('correlation IDs', () => {
  it('generates valid UUID-backed correlation IDs with optional sanitized prefix', () => {
    const id = generateCorrelationId();
    expect(isValidCorrelationId(id)).toBe(true);

    const prefixed = generateCorrelationId('api/v1!');
    expect(prefixed.startsWith('apiv1-')).toBe(true);
    expect(isValidCorrelationId(prefixed)).toBe(true);
  });

  it('reuses valid incoming headers and rejects unsafe values', () => {
    expect(resolveCorrelationId({ 'X-Request-Id': 'req-123.abc' })).toBe('req-123.abc');
    expect(resolveCorrelationId({ 'x-request-id': ['first-ok', 'second'] })).toBe('first-ok');

    const replaced = resolveCorrelationId({ 'x-request-id': 'bad\r\ninjected' });
    expect(replaced).not.toContain('\r');
    expect(replaced).not.toContain('\n');
    expect(isValidCorrelationId(replaced)).toBe(true);

    const oversized = resolveCorrelationId({ 'x-request-id': 'a'.repeat(200) });
    expect(oversized.length).toBeLessThan(128);
  });
});

describe('secret redaction & structured logger', () => {
  it('redacts secret keys, auth headers, tokens, JWTs, and emails', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const payload = {
      user: 'alice',
      email: 'alice@example.com',
      authorization: 'Bearer super-secret-token-value',
      nested: {
        apiKey: 'sk-1234567890abcdefghijklmnop',
        cookie: 'sid=abc123',
        note: `Contact bob@breadbox.dev with sk-ant-api03-abcdef123456 or ${jwt}`,
        ok: true,
        count: 42,
      },
      headers: {
        'X-API-Key': 'secret-key-xyz',
        'x-request-id': 'req-9',
      },
    };

    const redacted = redactValue(payload) as Record<string, any>;
    expect(redacted.user).toBe('alice');
    expect(redacted.email).toBe(REDACTED_EMAIL);
    expect(redacted.authorization).toBe(REDACTED);
    expect(redacted.nested.apiKey).toBe(REDACTED);
    expect(redacted.nested.cookie).toBe(REDACTED);
    expect(redacted.nested.note).not.toContain('bob@breadbox.dev');
    expect(redacted.nested.note).not.toContain('sk-ant-api03');
    expect(redacted.nested.note).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(redacted.nested.note).toContain(REDACTED_EMAIL);
    expect(redacted.nested.note).toContain(REDACTED);
    expect(redacted.nested.ok).toBe(true);
    expect(redacted.nested.count).toBe(42);
    expect(redacted.headers['X-API-Key']).toBe(REDACTED);
    expect(redacted.headers['x-request-id']).toBe('req-9');
  });

  it('handles circular references, Error objects, and custom secret keys', () => {
    const obj: Record<string, unknown> = { customPin: '9999' };
    obj.self = obj;
    const err = new Error('Failed for dev@test.io with Bearer abcdef123456');
    obj.err = err;

    const redacted = redactValue(obj, { extraSecretKeys: ['customPin'] }) as Record<string, any>;
    expect(redacted.customPin).toBe(REDACTED);
    expect(redacted.self).toBe('[Circular]');
    expect(redacted.err.message).toContain(REDACTED_EMAIL);
    expect(redacted.err.message).toContain(REDACTED);
    expect(redactString('Basic dXNlcjpwYXNz')).toBe(`Basic ${REDACTED}`);
  });

  it('emits structured JSON lines with level filtering and child bindings', () => {
    const lines: string[] = [];
    const logger = createLogger({
      service: 'breadbox-api',
      level: 'info',
      now: () => new Date('2026-12-20T00:00:00.000Z'),
      sink: (line) => lines.push(line),
    });

    logger.debug('hidden debug');
    const child = logger.child({ requestId: 'req-1', token: 'top-secret' });
    child.info('request complete', { userEmail: 'user@example.com', status: 200 });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]);
    expect(parsed).toMatchObject({
      ts: '2026-12-20T00:00:00.000Z',
      level: 'info',
      service: 'breadbox-api',
      msg: 'request complete',
      requestId: 'req-1',
      token: REDACTED,
      userEmail: REDACTED_EMAIL,
      status: 200,
    });
  });
});

describe('Prometheus metrics registry', () => {
  it('sanitizes metric and label names safely', () => {
    expect(sanitizeMetricName('http-requests.total')).toBe('http_requests_total');
    expect(sanitizeMetricName('1st_metric')).toBe('_1st_metric');
    expect(sanitizeLabelName('__reserved')).toBe('user_reserved');
    expect(sanitizeLabelName('status-code')).toBe('status_code');
  });

  it('renders Counter, Gauge, and Histogram in Prometheus text format with escaped labels', () => {
    const registry = createMetricsRegistry({ prefix: 'breadbox' });
    const reqs = registry.counter({
      name: 'http_requests_total',
      help: 'Total HTTP requests\nper route',
      labelNames: ['method', 'route'],
    });
    const active = registry.gauge({
      name: 'ws_connections',
      help: 'Active websocket connections',
    });
    const latency = registry.histogram({
      name: 'http_latency_seconds',
      help: 'HTTP request latency',
      labelNames: ['route'],
      buckets: [0.1, 0.5, 1],
    });

    reqs.inc({ method: 'GET', route: '/api/"quoted"\nline' }, 2);
    active.set(undefined, 5);
    active.inc(undefined, 2);
    active.dec(undefined, 1);
    latency.observe({ route: '/verify' }, 0.05);
    latency.observe({ route: '/verify' }, 0.4);
    latency.observe({ route: '/verify' }, 2.0);

    expect(active.get()).toBe(6);
    expect(latency.get({ route: '/verify' })).toEqual({
      count: 3,
      sum: 2.45,
      buckets: { '0.1': 1, '0.5': 2, '1': 2, '+Inf': 3 },
    });

    const out = registry.render();
    expect(out).toContain('# HELP breadbox_http_requests_total Total HTTP requests\\nper route');
    expect(out).toContain('# TYPE breadbox_http_requests_total counter');
    expect(out).toContain('breadbox_http_requests_total{method="GET",route="/api/\\"quoted\\" line"} 2');
    expect(out).toContain('# TYPE breadbox_ws_connections gauge');
    expect(out).toContain('breadbox_ws_connections 6');
    expect(out).toContain('# TYPE breadbox_http_latency_seconds histogram');
    expect(out).toContain('breadbox_http_latency_seconds_bucket{route="/verify",le="0.1"} 1');
    expect(out).toContain('breadbox_http_latency_seconds_bucket{route="/verify",le="0.5"} 2');
    expect(out).toContain('breadbox_http_latency_seconds_bucket{route="/verify",le="+Inf"} 3');
    expect(out).toContain('breadbox_http_latency_seconds_sum{route="/verify"} 2.45');
    expect(out).toContain('breadbox_http_latency_seconds_count{route="/verify"} 3');
    expect(out.endsWith('\n')).toBe(true);
  });

  it('enforces cardinality caps and exposes overflow counts', () => {
    const registry = createMetricsRegistry({ defaultMaxSeries: 3 });
    const c = registry.counter({
      name: 'llm_calls_total',
      help: 'LLM calls',
      labelNames: ['user'],
    });

    expect(c.inc({ user: 'u1' })).toBe(true);
    expect(c.inc({ user: 'u2' })).toBe(true);
    expect(c.inc({ user: 'u3' })).toBe(true);
    expect(c.inc({ user: 'u4' })).toBe(false);
    expect(c.inc({ user: 'u5' })).toBe(false);
    // Existing series still increments after cap is reached.
    expect(c.inc({ user: 'u1' })).toBe(true);

    expect(c.seriesCount()).toBe(3);
    expect(c.overflowCount()).toBe(2);
    expect(registry.getOverflowTotal()).toBe(2);
    expect(registry.render()).toContain('metrics_cardinality_overflow_total{metric="llm_calls_total"} 2');
  });

  it('rejects negative/non-finite counter increments and non-finite gauge/histogram values', () => {
    const registry = createMetricsRegistry();
    const c = registry.counter({ name: 'c', help: 'c' });
    const g = registry.gauge({ name: 'g', help: 'g' });
    const h = registry.histogram({ name: 'h', help: 'h', buckets: [1] });

    expect(() => c.inc(undefined, -1)).toThrow(RangeError);
    expect(() => c.inc(undefined, Number.NaN)).toThrow(RangeError);
    expect(() => g.set(undefined, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => h.observe(undefined, Number.NaN)).toThrow(RangeError);
  });
});

describe('LLM token & cost ledger', () => {
  it('estimates costs from model pricing and rolls up by user/model/window', () => {
    const cost = estimateCostUsd('claude-sonnet-4', {
      inputTokens: 100_000,
      outputTokens: 10_000,
      cachedInputTokens: 50_000,
    });
    expect(cost).toBeCloseTo(0.3 + 0.15 + 0.015, 6);

    const ledger = createLlmCostLedger({ now: () => 1_000_000 });
    // Old entry outside 1-hour window
    ledger.record({
      userId: 'u1',
      model: 'gpt-4o-mini',
      inputTokens: 10_000,
      outputTokens: 10_000,
      latencyMs: 500,
      ts: 1_000_000 - 2 * 60 * 60 * 1000,
    });
    ledger.record({
      userId: 'u1',
      model: 'gpt-4o',
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 0.25,
      latencyMs: 120,
      ts: 1_000_000 - 10_000,
    });
    ledger.record({
      userId: 'u1',
      model: 'gpt-4o',
      inputTokens: 2000,
      outputTokens: 500,
      costUsd: 0.35,
      latencyMs: 240,
      ts: 1_000_000 - 5_000,
    });
    ledger.record({
      userId: 'u2',
      model: 'claude-sonnet-4',
      inputTokens: 1000,
      outputTokens: 1000,
      costUsd: 0.4,
      latencyMs: 900,
      ts: 1_000_000 - 1_000,
    });

    const summary = ledger.rollup({ windowMs: 60 * 60 * 1000, now: 1_000_000 });
    expect(summary.requests).toBe(3);
    expect(summary.costUsd).toBeCloseTo(1.0, 6);
    expect(summary.inputTokens).toBe(4000);
    expect(summary.outputTokens).toBe(2000);
    expect(summary.totalTokens).toBe(6000);
    expect(summary.latencyP50Ms).toBe(240);
    expect(summary.latencyP95Ms).toBe(900);
    expect(summary.byUser.u1.costUsd).toBeCloseTo(0.6, 6);
    expect(summary.byUser.u2.costUsd).toBeCloseTo(0.4, 6);
    expect(summary.byModel['gpt-4o'].requests).toBe(2);
    expect(summary.byUserModel['u1::gpt-4o'].costUsd).toBeCloseTo(0.6, 6);
  });

  it('bounds memory with a ring buffer and evicts oldest entries', () => {
    const ledger = createLlmCostLedger({ maxEntries: 3 });
    for (let i = 1; i <= 5; i++) {
      ledger.record({ userId: `u${i}`, model: 'gpt-4o-mini', inputTokens: i, outputTokens: 0, ts: i * 100 });
    }
    expect(ledger.size()).toBe(3);
    expect(ledger.capacity()).toBe(3);
    expect(ledger.evictedCount()).toBe(2);
    expect(ledger.getEntries().map((e) => e.userId)).toEqual(['u3', 'u4', 'u5']);
  });

  it('emits deduplicated warning and critical budget alerts', () => {
    const onBudgetAlert = vi.fn();
    const ledger = createLlmCostLedger({
      budget: {
        windowMs: 60_000,
        globalUsd: 2.0,
        perUserUsd: 1.0,
        thresholds: [0.8, 1.0],
      },
      onBudgetAlert,
    });

    const baseTs = 1_700_000_000_000;
    ledger.record({ userId: 'alice', model: 'gpt-4o', inputTokens: 100, outputTokens: 100, costUsd: 0.85, ts: baseTs });
    ledger.record({ userId: 'alice', model: 'gpt-4o', inputTokens: 100, outputTokens: 100, costUsd: 0.05, ts: baseTs + 1000 });
    ledger.record({ userId: 'alice', model: 'gpt-4o', inputTokens: 100, outputTokens: 100, costUsd: 0.25, ts: baseTs + 2000 });

    const alerts = ledger.getAlerts();
    const userAlerts = alerts.filter((a) => a.scope === 'user' && a.key === 'alice');
    expect(userAlerts).toHaveLength(2);
    expect(userAlerts[0].severity).toBe('warning');
    expect(userAlerts[0].threshold).toBe(0.8);
    expect(userAlerts[1].severity).toBe('critical');
    expect(userAlerts[1].threshold).toBe(1.0);
    expect(onBudgetAlert).toHaveBeenCalledTimes(2);
  });
});
