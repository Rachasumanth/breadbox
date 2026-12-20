// SPDX-License-Identifier: AGPL-3.0-only
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { TEMPLATES } from '@breadbox/projects';
import { validateDxf } from '@breadbox/cad';
import { CORRELATION_HEADER, createLogger, isValidCorrelationId, REDACTED, REDACTED_EMAIL } from './observability.js';
import { registerObservability, registerTrack1Routes } from './server.js';

const apps: FastifyInstance[] = [];

afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop()!;
    await app.close();
  }
});

function freshTemplateDoc() {
  const tpl = TEMPLATES.find((t) => t.id === 'tpl-line-follower') ?? TEMPLATES[0];
  return structuredClone(tpl);
}

function buildTestApp(opts: { metricsToken?: string; env?: NodeJS.ProcessEnv; logLines?: string[] } = {}) {
  const app = Fastify();
  apps.push(app);
  const logger = createLogger({
    service: 'breadbox-api-test',
    level: 'debug',
    sink: (line) => opts.logLines?.push(line),
  });
  registerObservability(app, {
    logger,
    metricsToken: opts.metricsToken,
    env: opts.env ?? {},
  });
  registerTrack1Routes(app, { getCatalog: () => catalog });
  app.get('/health', async () => ({ ok: true, name: 'breadbox-api' }));
  app.get('/boom', async () => {
    throw new Error('Failed for dev@example.com with sk-ant-api03-secretsecret1234 and Bearer tok_1234567890');
  });
  return app;
}

describe('Phase 0.2 observability wiring', () => {
  it('assigns and echoes x-request-id on /health and replaces unsafe values', async () => {
    const app = buildTestApp();

    const generated = await app.inject({ method: 'GET', url: '/health' });
    expect(generated.statusCode).toBe(200);
    const reqId = generated.headers[CORRELATION_HEADER];
    expect(typeof reqId).toBe('string');
    expect(isValidCorrelationId(reqId)).toBe(true);

    const echoed = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { [CORRELATION_HEADER]: 'track1-trace-42' },
    });
    expect(echoed.statusCode).toBe(200);
    expect(echoed.headers[CORRELATION_HEADER]).toBe('track1-trace-42');

    const sanitized = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { [CORRELATION_HEADER]: 'bad value with spaces!' },
    });
    expect(sanitized.statusCode).toBe(200);
    expect(sanitized.headers[CORRELATION_HEADER]).not.toBe('bad value with spaces!');
    expect(isValidCorrelationId(sanitized.headers[CORRELATION_HEADER])).toBe(true);
  });

  it('logs request errors with secrets and emails redacted', async () => {
    const logLines: string[] = [];
    const app = buildTestApp({ logLines });

    const res = await app.inject({
      method: 'GET',
      url: '/boom',
      headers: {
        authorization: 'Bearer super-secret-jwt-value',
        [CORRELATION_HEADER]: 'err-trace-99',
      },
    });
    expect(res.statusCode).toBe(500);
    expect(res.headers[CORRELATION_HEADER]).toBe('err-trace-99');
    expect(logLines.length).toBeGreaterThanOrEqual(1);
    const combined = logLines.join('\n');
    expect(combined).not.toContain('dev@example.com');
    expect(combined).not.toContain('sk-ant-api03-secretsecret1234');
    expect(combined).not.toContain('tok_1234567890');
    expect(combined).not.toContain('super-secret-jwt-value');
    expect(combined).toContain(REDACTED_EMAIL);
    expect(combined).toContain(REDACTED);
    expect(combined).toContain('err-trace-99');
  });

  it('guards GET /metrics by loopback when METRICS_TOKEN is unset', async () => {
    const app = buildTestApp({ env: {} });
    await app.inject({ method: 'GET', url: '/health' });

    const loopback = await app.inject({ method: 'GET', url: '/metrics', remoteAddress: '127.0.0.1' });
    expect(loopback.statusCode).toBe(200);
    expect(loopback.headers['content-type']).toContain('text/plain');
    expect(loopback.body).toContain('breadbox_api_http_requests_total');

    const remote = await app.inject({ method: 'GET', url: '/metrics', remoteAddress: '203.0.113.10' });
    expect(remote.statusCode).toBe(403);
  });

  it('guards GET /metrics by bearer METRICS_TOKEN when configured', async () => {
    const app = buildTestApp({ metricsToken: 'my-metrics-secret' });

    const missing = await app.inject({ method: 'GET', url: '/metrics', remoteAddress: '127.0.0.1' });
    expect(missing.statusCode).toBe(401);

    const wrong = await app.inject({
      method: 'GET',
      url: '/metrics',
      remoteAddress: '127.0.0.1',
      headers: { authorization: 'Bearer wrong-token' },
    });
    expect(wrong.statusCode).toBe(403);

    const ok = await app.inject({
      method: 'GET',
      url: '/metrics',
      remoteAddress: '203.0.113.10',
      headers: { authorization: 'Bearer my-metrics-secret' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('breadbox_api_http_requests_total');
  });
});

describe('POST /fmea', () => {
  it('runs the full 7-fault FMEA matrix and supports faultIds filtering', async () => {
    const app = buildTestApp();
    const doc = freshTemplateDoc();

    const res = await app.inject({
      method: 'POST',
      url: '/fmea',
      payload: { doc },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.summary.totalScenarios).toBe(7);
    expect(body.summary.applicableScenarios).toBeGreaterThan(0);
    expect(body.summary.detectionCoveragePct).toBeGreaterThanOrEqual(0);
    expect(body.summary.maxRpn).toBeGreaterThan(0);
    expect(body.report.rows).toHaveLength(7);
    expect(body.markdown).toContain('# FMEA Fault-Injection Report');

    const subset = await app.inject({
      method: 'POST',
      url: '/fmea',
      payload: { doc, faultIds: ['open_ground', 'power_ground_short'], scenarios: ['idle'] },
    });
    expect(subset.statusCode).toBe(200);
    expect(subset.json().summary.totalScenarios).toBe(2);
  });

  it('rejects missing/invalid ProjectDoc and invalid faultIds with HTTP 400', async () => {
    const app = buildTestApp();

    const missing = await app.inject({ method: 'POST', url: '/fmea', payload: {} });
    expect(missing.statusCode).toBe(400);

    const invalid = await app.inject({ method: 'POST', url: '/fmea', payload: { doc: { id: 'bad' } } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toContain('Invalid');

    const badFault = await app.inject({
      method: 'POST',
      url: '/fmea',
      payload: { doc: freshTemplateDoc(), faultIds: ['not_a_real_fault'] },
    });
    expect(badFault.statusCode).toBe(400);
  });
});

describe('POST /cad/dxf', () => {
  it('generates a valid DXF R12 (AC1009) cut plan from ProjectDoc', async () => {
    const app = buildTestApp();
    const doc = freshTemplateDoc();

    const res = await app.inject({
      method: 'POST',
      url: '/cad/dxf',
      payload: { doc, options: { marginMm: 8, holeDiameterMm: 3.2 } },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.mime).toBe('application/dxf');
    expect(body.filename).toMatch(/_cutplan\.dxf$/);
    expect(body.dxf).toContain('AC1009');
    expect(body.entityCount).toBeGreaterThan(0);
    expect(body.layerNames).toEqual(expect.arrayContaining(['OUTER_CUT', 'INNER_CUT', 'ENGRAVE']));

    const check = validateDxf(body.dxf);
    expect(check.valid).toBe(true);
    expect(check.version).toBe('AC1009');
    expect(check.hasEof).toBe(true);
  });

  it('rejects invalid ProjectDoc with HTTP 400 and falls back cleanly on empty components', async () => {
    const app = buildTestApp();
    const invalid = await app.inject({ method: 'POST', url: '/cad/dxf', payload: { doc: { broken: true } } });
    expect(invalid.statusCode).toBe(400);

    const emptyDoc = freshTemplateDoc();
    emptyDoc.components = {};
    emptyDoc.nets = {};
    emptyDoc.wires = {};
    emptyDoc.mates = {};
    const res = await app.inject({ method: 'POST', url: '/cad/dxf', payload: { doc: emptyDoc } });
    expect(res.statusCode).toBe(200);
    expect(validateDxf(res.json().dxf).valid).toBe(true);
  });
});

describe('POST /artifacts/harness', () => {
  it('generates a valid harness sheet, CSV, and offline bench QR URI', async () => {
    const app = buildTestApp();
    const doc = freshTemplateDoc();

    const res = await app.inject({
      method: 'POST',
      url: '/artifacts/harness',
      payload: { doc },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.sheet.summary.wireCount).toBeGreaterThan(0);
    expect(body.csv).toContain('wireId,net,kind,fromComponent,fromPin,toComponent,toPin,currentMa,awg,color,lengthMm');
    expect(body.csv.split('\n').length).toBeGreaterThan(1);
    expect(body.qrUri).toMatch(/^breadbox:\/\/bench\?/);
    expect(body.sheet.qrPayloadUri).toBe(body.qrUri);
  });

  it('rejects invalid ProjectDoc with HTTP 400', async () => {
    const app = buildTestApp();
    const invalid = await app.inject({ method: 'POST', url: '/artifacts/harness', payload: { doc: {} } });
    expect(invalid.statusCode).toBe(400);
  });
});
