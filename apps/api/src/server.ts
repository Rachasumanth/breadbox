// SPDX-License-Identifier: AGPL-3.0-only
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { validateProjectDoc, type ProjectDoc } from '@breadbox/schema';
import { catalog as curatedCatalog, CATALOG_VERSION, type Catalog } from '@breadbox/catalog';
import { applyOffersSnapshot, syncOffers, type OffersSnapshot } from '@breadbox/sourcing';
import { verifyProject, applyPatch, simulatePowerBudget, runFmeaMatrix, formatFmeaMarkdown, buildFmeaJsonSummary, type FaultId, type PowerScenario } from '@breadbox/verifiers';
import { compileFirmware, detectQemu } from '@breadbox/sim';
import { TOOL_MAP } from '@breadbox/tool-registry';
import { runAgent, loadEnv, loadFireworksConfig, type AgentProposal } from '@breadbox/agent-service';
import { TEMPLATES } from '@breadbox/projects';
import { buildGuideMarkdown, buildWiringTable, wiringToCsv, buildBom, bomToCsv, buildAssemblyGuide, buildHarnessSchedule, harnessToCsv, buildBenchQrUri, recommendAwg, buildOtaBundle, OtaBundleError, type HarnessOptions } from '@breadbox/artifacts';
import { generateCad, runCad, buildCadRequest, exportMountingPlateToDxf, validateDxf, DXF_LAYER_NAMES, DXF_MAX_ABS_COORD_MM, packPartsOnBed, advisePartOrientation, buildEnclosurePlan, validateEnclosureSpec, analyzeDfmHeatmap, parseBinaryStl, type DxfEntity } from '@breadbox/cad';
import { runCoSim, buildSpiceNetlistFromProject } from '@breadbox/physics';
import { attachCollab } from './collab.js';
import { attachRlProxy, checkRlBackend } from './rlProxy.js';
import { registerAuthRoutes, authUserFromRequest, parseCookies, SESSION_COOKIE, requireSession, requireVerified } from './auth.js';
import { registerSocialRoutes } from './social.js';
import { registerVoiceRoutes } from './voice.js';
import { registerAgentRuntime } from '../../../backend/agent-runtime/src/index.js';
import { addProjectMember, deleteProjectRow, ensureProjectRow, flushDb, getMemberRole, getProjectMeta, getUserBySession, listProjectsForUser, removeProjectMember } from './db.js';
import { compileVfsProject } from '../../../backend/compiler/compiler_service.js';
import { atomicWriteFileSync } from './persistence.js';
import { flushCloudWrites, getCloudPersistenceStatus, restoreCloudFile, scheduleCloudFileWrite } from './cloudPersistence.js';
import { applySecurityHeaders, createRateLimiter, isOriginAllowed, resolveCorsOrigins } from './security.js';
import {
  CORRELATION_HEADER,
  createLogger,
  createMetricsRegistry,
  redactValue,
  resolveCorrelationId,
  type LogLevel,
  type Logger,
  type MetricsRegistry,
} from './observability.js';

loadEnv();

const PORT = Number(process.env.API_PORT ?? 4311);
const DATA_DIR = resolve(import.meta.dirname, '../../../.data');
const DATA_FILE = resolve(DATA_DIR, 'store.json');

export interface ProjectComment {
  id: string;
  author: string;
  text: string;
  createdAt: string;
  anchor?: { componentId?: string };
}

interface ShareRecord {
  token: string;
  projectId: string;
  createdAt: string;
}

interface Store {
  projects: Record<string, ProjectDoc>;
  proposals: Record<string, AgentProposal & { projectId?: string; ownerId?: string; status: 'pending' | 'accepted' | 'rejected' }>;
  shares: Record<string, ShareRecord>;
  comments: Record<string, ProjectComment[]>;
}

function loadStore(): Store {
  try {
    if (existsSync(DATA_FILE)) {
      const parsed = JSON.parse(readFileSync(DATA_FILE, 'utf8')) as Partial<Store>;
      return { projects: parsed.projects ?? {}, proposals: parsed.proposals ?? {}, shares: parsed.shares ?? {}, comments: parsed.comments ?? {} };
    }
  } catch {
    /* start fresh */
  }
  return { projects: {}, proposals: {}, shares: {}, comments: {} };
}

const ASSIGNMENTS = [
  { id: 'asg-line-follower', title: 'Line-Following Robot', templateId: 'tpl-line-follower', dueDate: '2027-01-15', description: 'Two IR sensors + L298N driver + two TT motors. Pass ERC, power and simulation, then build the kit.' },
  { id: 'asg-weather', title: 'Weather Station', templateId: 'tpl-weather-station', dueDate: '2027-01-22', description: 'DHT22 + I2C OLED + buzzer. Add a status LED with a series resistor and verify with the simulator.' },
  { id: 'asg-esp32', title: 'ESP32 Wi-Fi Weather Station', templateId: 'tpl-esp32-weather-station', dueDate: '2027-01-29', description: '3.3 V logic: DHT22, OLED and buzzer on an ESP32 DevKit V1. Respect strapping and ADC2 rules.' },
];
const STORE_CLOUD_KEY = 'breadbox/store.json';
await restoreCloudFile(DATA_FILE, STORE_CLOUD_KEY);
const store = loadStore();
function saveStore() {
  atomicWriteFileSync(DATA_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
  scheduleCloudFileWrite(DATA_FILE, STORE_CLOUD_KEY);
}

const SNAPSHOT_FILE = resolve(DATA_DIR, 'offers-snapshot.json');
let offersSnapshot: OffersSnapshot | null = null;
try {
  if (existsSync(SNAPSHOT_FILE)) offersSnapshot = JSON.parse(readFileSync(SNAPSHOT_FILE, 'utf8')) as OffersSnapshot;
} catch {
  offersSnapshot = null;
}
let activeCatalog: Catalog = offersSnapshot ? applyOffersSnapshot(curatedCatalog, offersSnapshot) : curatedCatalog;

const VALID_FMEA_FAULTS = new Set<FaultId>([
  'open_ground',
  'power_ground_short',
  'floating_sensor_net',
  'missing_led_resistor',
  'reversed_overvoltage_supply',
  'regulator_overload',
  'brownout_battery_sag',
]);
const VALID_FMEA_SCENARIOS = new Set<PowerScenario>(['idle', 'motor_start', 'motor_stall', 'wifi_burst']);
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isSafeMetricsTokenMatch(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const presented = authHeader.slice(7).trim();
  if (!presented) return false;
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expectedToken).digest();
  return timingSafeEqual(a, b);
}

function isLoopbackAddress(ip: string | undefined): boolean {
  if (!ip) return false;
  const normalized = ip.trim().toLowerCase();
  return LOOPBACK_IPS.has(normalized);
}

function sanitizeLogLevel(raw: string | undefined): LogLevel {
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') return raw;
  return 'info';
}

function sanitizeFilenameSlug(raw: string | undefined): string {
  const cleaned = (raw ?? 'project')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'project';
}

function clampFinite(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export interface ObservabilityHandle {
  logger: Logger;
  registry: MetricsRegistry;
}

export function registerObservability(
  instance: FastifyInstance,
  opts: {
    logger?: Logger;
    registry?: MetricsRegistry;
    metricsToken?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
): ObservabilityHandle {
  const env = opts.env ?? process.env;
  const logger =
    opts.logger ??
    createLogger({
      service: 'breadbox-api',
      level: sanitizeLogLevel(env.LOG_LEVEL),
    });
  const registry = opts.registry ?? createMetricsRegistry({ prefix: 'breadbox_api' });
  const httpRequests = registry.counter({
    name: 'http_requests_total',
    help: 'Total HTTP requests handled by route and status class',
    labelNames: ['method', 'route', 'status'],
  });
  const httpErrors = registry.counter({
    name: 'http_request_errors_total',
    help: 'Total HTTP request errors by route',
    labelNames: ['method', 'route'],
  });
  const httpDuration = registry.histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request latency in seconds',
    labelNames: ['method', 'route'],
  });

  const startedAt = new WeakMap<object, number>();
  const requestIds = new WeakMap<object, string>();

  instance.addHook('onRequest', async (req, reply) => {
    const requestId = resolveCorrelationId(req.headers, CORRELATION_HEADER);
    requestIds.set(req, requestId);
    startedAt.set(req, performance.now());
    reply.header(CORRELATION_HEADER, requestId);
  });

  instance.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions?.url ?? 'unmatched';
    const method = req.method;
    const status = String(reply.statusCode);
    httpRequests.inc({ method, route, status });
    const start = startedAt.get(req);
    if (start !== undefined) {
      const durationSec = Math.max(0, (performance.now() - start) / 1000);
      httpDuration.observe({ method, route }, durationSec);
    }
  });

  instance.addHook('onError', async (req, reply, error) => {
    const route = req.routeOptions?.url ?? 'unmatched';
    const requestId = requestIds.get(req) ?? resolveCorrelationId(req.headers, CORRELATION_HEADER);
    httpErrors.inc({ method: req.method, route });
    const safeFields = redactValue({
      requestId,
      method: req.method,
      route,
      statusCode: reply.statusCode,
      err: error,
    }) as Record<string, unknown>;
    logger.error('Request failed', safeFields);
  });

  instance.get('/metrics', async (req, reply) => {
    const configuredToken = (opts.metricsToken ?? env.METRICS_TOKEN ?? '').trim();
    if (configuredToken) {
      const authHeader = Array.isArray(req.headers.authorization)
        ? req.headers.authorization[0]
        : req.headers.authorization;
      if (!authHeader) {
        return reply.code(401).send({ error: 'Authentication required for metrics' });
      }
      if (!isSafeMetricsTokenMatch(authHeader, configuredToken)) {
        return reply.code(403).send({ error: 'Invalid metrics token' });
      }
    } else if (!isLoopbackAddress(req.ip)) {
      return reply.code(403).send({ error: 'Metrics endpoint restricted to loopback when METRICS_TOKEN is unset' });
    }
    reply.header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    reply.header('Cache-Control', 'no-store');
    return reply.send(registry.render());
  });

  return { logger, registry };
}

export interface DxfCutPlanOptions {
  marginMm?: number;
  cornerRadiusMm?: number;
  holeDiameterMm?: number;
  mountingHoleInsetMm?: number;
  addCenterMarks?: boolean;
}

function buildDxfCutPlanFromDoc(
  doc: ProjectDoc,
  catalog: Catalog,
  options: DxfCutPlanOptions = {},
): { filename: string; dxf: string; mime: 'application/dxf'; entityCount: number; layerNames: string[] } {
  const marginMm = clampFinite(options.marginMm, 10, 2, 100);
  const holeDiameterMm = clampFinite(options.holeDiameterMm, 3.2, 0, 20);
  const requestedCornerR = clampFinite(options.cornerRadiusMm, 4, 0, 50);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const engrave: DxfEntity[] = [];

  for (const [id, comp] of Object.entries(doc.components)) {
    const part = catalog.get(comp.partId);
    const bbox = part?.mechanical.bbox ?? [30, 20, 10];
    const pos = comp.transform?.position ?? [0, 0, 0];
    const px = Number.isFinite(pos[0]) ? pos[0] : 0;
    const py = Number.isFinite(pos[1]) ? pos[1] : 0;
    const hw = Math.max(1, bbox[0]) / 2;
    const hh = Math.max(1, bbox[1]) / 2;
    minX = Math.min(minX, px - hw);
    maxX = Math.max(maxX, px + hw);
    minY = Math.min(minY, py - hh);
    maxY = Math.max(maxY, py + hh);
    // Keep component silk/outline reference on ENGRAVE layer without risking out-of-bounds DXF coords.
    if (
      Math.abs(px) + hw < DXF_MAX_ABS_COORD_MM - marginMm &&
      Math.abs(py) + hh < DXF_MAX_ABS_COORD_MM - marginMm &&
      id.length > 0
    ) {
      engrave.push({
        type: 'roundedRect',
        cx: px,
        cy: py,
        width: Math.max(1, bbox[0]),
        height: Math.max(1, bbox[1]),
        cornerRadius: 0,
        layer: DXF_LAYER_NAMES.engrave,
      });
    }
  }

  let widthMm: number;
  let heightMm: number;
  let cx: number;
  let cy: number;
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    widthMm = 100;
    heightMm = 80;
    cx = 50;
    cy = 40;
  } else {
    widthMm = Math.max(20, Math.ceil((maxX - minX + marginMm * 2) * 10) / 10);
    heightMm = Math.max(20, Math.ceil((maxY - minY + marginMm * 2) * 10) / 10);
    cx = (minX + maxX) / 2;
    cy = (minY + maxY) / 2;
  }

  const maxCorner = Math.min(widthMm, heightMm) / 2 - 0.5;
  const cornerRadiusMm = Math.max(0, Math.min(requestedCornerR, maxCorner));
  const minInset = holeDiameterMm > 0 ? holeDiameterMm : 2;
  const maxInset = Math.min(widthMm, heightMm) / 2 - 1;
  const mountingHoleInsetMm =
    holeDiameterMm > 0 && maxInset >= minInset
      ? clampFinite(options.mountingHoleInsetMm, Math.max(minInset, Math.min(6, maxInset)), Math.max(holeDiameterMm / 2 + 0.5, 0.5), maxInset)
      : undefined;

  const dxf = exportMountingPlateToDxf({
    widthMm,
    heightMm,
    cx,
    cy,
    cornerRadiusMm,
    mountingHoleDiameterMm: maxInset >= minInset ? holeDiameterMm : 0,
    ...(mountingHoleInsetMm !== undefined ? { mountingHoleInsetMm } : {}),
    engrave,
    addCenterMarks: options.addCenterMarks ?? true,
  });

  const validation = validateDxf(dxf);
  if (!validation.valid) {
    throw new Error(`Generated DXF failed validation: ${validation.errors.join('; ')}`);
  }

  const entityCount = Object.entries(validation.entityCounts)
    .filter(([kind]) => kind !== 'VERTEX' && kind !== 'SEQEND')
    .reduce((sum, [, count]) => sum + count, 0);

  return {
    filename: `${sanitizeFilenameSlug(doc.meta?.name || doc.id)}_cutplan.dxf`,
    dxf,
    mime: 'application/dxf',
    entityCount,
    layerNames: validation.layers,
  };
}

export function registerTrack1Routes(
  instance: FastifyInstance,
  deps: {
    getCatalog: () => Catalog;
    limiter?: ReturnType<typeof createRateLimiter>;
  },
): void {
  const limiter = deps.limiter ?? apiLimiter;

  instance.post('/fmea', async (req, reply) => {
    if (!limiter.allow(`fmea:${req.ip}`, 60)) {
      return reply.code(429).send({ error: 'Too many FMEA requests — try again shortly.' });
    }
    const body = (req.body ?? {}) as { doc?: ProjectDoc; faultIds?: unknown; scenarios?: unknown };
    if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
    const catalog = deps.getCatalog();
    const check = validateProjectDoc(body.doc, catalog.get);
    if (!check.ok || !check.doc) {
      return reply.code(400).send({ error: 'Invalid project document', issues: check.issues });
    }

    let faultIds: FaultId[] | undefined;
    if (body.faultIds !== undefined) {
      if (!Array.isArray(body.faultIds) || body.faultIds.some((id) => typeof id !== 'string' || !VALID_FMEA_FAULTS.has(id as FaultId))) {
        return reply.code(400).send({ error: 'Invalid faultIds' });
      }
      faultIds = body.faultIds as FaultId[];
    }

    let scenarios: PowerScenario[] | undefined;
    if (body.scenarios !== undefined) {
      if (!Array.isArray(body.scenarios) || body.scenarios.some((s) => typeof s !== 'string' || !VALID_FMEA_SCENARIOS.has(s as PowerScenario))) {
        return reply.code(400).send({ error: 'Invalid scenarios' });
      }
      scenarios = body.scenarios as PowerScenario[];
    }

    const report = runFmeaMatrix(check.doc, catalog, {
      ...(faultIds && faultIds.length > 0 ? { faultIds } : {}),
      ...(scenarios && scenarios.length > 0 ? { scenarios } : {}),
    });
    const summary = buildFmeaJsonSummary(report);
    const markdown = formatFmeaMarkdown(report);
    return { summary, report, markdown };
  });

  instance.post('/cad/dxf', async (req, reply) => {
    if (!limiter.allow(`cad-dxf:${req.ip}`, 60)) {
      return reply.code(429).send({ error: 'Too many DXF requests — try again shortly.' });
    }
    const body = (req.body ?? {}) as { doc?: ProjectDoc; options?: DxfCutPlanOptions };
    if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
    const catalog = deps.getCatalog();
    const check = validateProjectDoc(body.doc, catalog.get);
    if (!check.ok || !check.doc) {
      return reply.code(400).send({ error: 'Invalid project document', issues: check.issues });
    }
    try {
      return buildDxfCutPlanFromDoc(check.doc, catalog, body.options ?? {});
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message });
    }
  });

  instance.post('/artifacts/harness', async (req, reply) => {
    if (!limiter.allow(`harness:${req.ip}`, 60)) {
      return reply.code(429).send({ error: 'Too many harness requests — try again shortly.' });
    }
    const body = (req.body ?? {}) as { doc?: ProjectDoc; options?: HarnessOptions };
    if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
    const catalog = deps.getCatalog();
    const check = validateProjectDoc(body.doc, catalog.get);
    if (!check.ok || !check.doc) {
      return reply.code(400).send({ error: 'Invalid project document', issues: check.issues });
    }
    const opts = body.options ?? {};
    const safeOptions: HarnessOptions = {
      ...(typeof opts.slackFactor === 'number' && Number.isFinite(opts.slackFactor) ? { slackFactor: opts.slackFactor } : {}),
      ...(typeof opts.minLengthMm === 'number' && Number.isFinite(opts.minLengthMm) ? { minLengthMm: opts.minLengthMm } : {}),
      ...(typeof opts.defaultLengthMm === 'number' && Number.isFinite(opts.defaultLengthMm) ? { defaultLengthMm: opts.defaultLengthMm } : {}),
      ...(opts.netCurrentOverridesMa && typeof opts.netCurrentOverridesMa === 'object' ? { netCurrentOverridesMa: opts.netCurrentOverridesMa } : {}),
      ...(typeof opts.generatedAt === 'string' ? { generatedAt: opts.generatedAt } : {}),
      ...(typeof opts.qrBaseUri === 'string' ? { qrBaseUri: opts.qrBaseUri } : {}),
    };
    const sheet = buildHarnessSchedule(check.doc, catalog, safeOptions);
    // Ensure AWG sizing uses recommendAwg consistently for every harness segment.
    for (const wire of sheet.wires) {
      if (!Number.isInteger(wire.awg)) {
        wire.awg = recommendAwg(wire.estimatedCurrentMa, wire.kind === 'signal' ? 0 : wire.lengthMm);
      }
    }
    const qrUri = buildBenchQrUri(sheet, safeOptions.qrBaseUri);
    const csv = harnessToCsv(sheet);
    return { sheet: { ...sheet, qrPayloadUri: qrUri }, csv, qrUri };
  });
}

const allowedCorsOrigins = new Set(resolveCorsOrigins(process.env, PORT));
const apiLimiter = createRateLimiter({ defaultMax: 60, defaultWindowMs: 10 * 60 * 1000 });
const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    redact: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      'req.headers["x-auth-token"]',
      'res.headers["set-cookie"]',
    ],
  },
  bodyLimit: 16 * 1024 * 1024,
});
applySecurityHeaders(app);
registerObservability(app);
registerTrack1Routes(app, { getCatalog: () => activeCatalog, limiter: apiLimiter });
await app.register(cors, {
  origin: (origin, cb) => cb(null, isOriginAllowed(origin, allowedCorsOrigins)),
  credentials: true,
});

const hub = attachCollab(app, {
  getProject: (id) => store.projects[id],
  saveProject: (id, doc) => {
    store.projects[id] = doc;
    saveStore();
    const meta = getProjectMeta(id);
    if (meta) ensureProjectRow(id, doc.meta.name, meta.owner_id, meta.created_at, doc.meta.updatedAt);
  },
  authenticate: (req, projectId) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE] ?? (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : undefined);
    const user = getUserBySession(token);
    // Multiplayer is open to any session (guests included) via direct invite links;
    // membership still decides the role. Unauthenticated sockets are rejected.
    if (!user) return null;
    const role = getMemberRole(projectId, user.id) ?? (getProjectMeta(projectId)?.owner_id === user.id ? 'owner' : null);
    if (!role) return null;
    return { user: { id: user.id, email: user.email, name: user.name }, role: role as 'owner' | 'editor' | 'viewer' };
  },
});
await attachRlProxy(app);
registerAuthRoutes(app, {
  getProject: (id) => store.projects[id],
  saveProject: (id, doc) => {
    store.projects[id] = doc;
    saveStore();
  },
  ensureProjectMeta: (id, name, ownerId) => ensureProjectRow(id, name, ownerId),
  addProjectMember: (projectId, userId, role) => addProjectMember(projectId, userId, role),
  getMemberRole: (projectId, userId) => getMemberRole(projectId, userId),
  removeProjectMember: (projectId, userId) => removeProjectMember(projectId, userId),
});
registerSocialRoutes(app, {
  getProject: (id) => store.projects[id],
  saveProject: (id, doc) => {
    store.projects[id] = doc;
    saveStore();
    const meta = getProjectMeta(id);
    if (meta) ensureProjectRow(id, doc.meta.name, meta.owner_id, meta.created_at, doc.meta.updatedAt);
  },
  hub,
});
const agentRuntime = registerAgentRuntime(app, { getUser: (req) => authUserFromRequest(req) ?? null });
registerVoiceRoutes(app);


app.get('/sourcing/status', async () => ({
  snapshot: offersSnapshot ? { fetchedAt: offersSnapshot.fetchedAt, status: offersSnapshot.status, partsWithOffers: Object.keys(offersSnapshot.offers).length } : null,
  catalogParts: activeCatalog.all().length,
}));

app.post('/sourcing/sync', async (req, reply) => {
  const user = requireSession(req, reply);
  if (!user) return;
  if (!apiLimiter.allow(`sourcing-sync:${user.id}:${req.ip}`, 6)) {
    return reply.code(429).send({ error: 'Too many sourcing sync requests — try again in a few minutes.' });
  }
  const snapshot = await syncOffers({ delayMs: Number(process.env.SOURCING_DELAY_MS ?? 150) });
  if (Object.keys(snapshot.offers).length > 0) {
    offersSnapshot = snapshot;
    activeCatalog = applyOffersSnapshot(curatedCatalog, snapshot);
    atomicWriteFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot, null, 2), { mode: 0o600 });
  }
  return {
    fetchedAt: snapshot.fetchedAt,
    status: snapshot.status,
    partsWithOffers: Object.keys(snapshot.offers).length,
    applied: Object.keys(snapshot.offers).length > 0,
  };
});

app.get('/health', async () => {
  let fireworks: { configured: boolean; projectId?: string; model?: string } = { configured: false };
  try {
    const cfg = loadFireworksConfig(process.env);
    fireworks = {
      configured: true,
      projectId: cfg.projectId ? `${cfg.projectId.slice(0, 10)}…` : undefined,
      model: cfg.model,
    };
  } catch {
    /* not configured */
  }
  return {
    ok: true,
    name: 'breadbox-api',
    version: '0.1.0',
    catalogVersion: CATALOG_VERSION,
    parts: activeCatalog.all().length,
    templates: TEMPLATES.length,
    runtimes: { avr: true, rp2040: true, esp32Qemu: detectQemu().available },
    fireworks,
    rlBackend: await checkRlBackend(),
    cloudPersistence: getCloudPersistenceStatus(),
  };
});

app.get('/catalog', async () => ({
  version: activeCatalog.version,
  parts: activeCatalog.all(),
}));

app.get('/templates', async () => ({
  templates: TEMPLATES.map((t) => ({ id: t.id, name: t.meta.name, description: t.meta.description, doc: t })),
}));

function checkProjectAccess(req: any, reply: any, projectId: string, minRole: 'viewer' | 'editor' | 'owner' = 'viewer'): { user: any; role: 'owner' | 'editor' | 'viewer' } | null {
  const user = authUserFromRequest(req);
  if (!user) {
    reply.code(401).send({ error: 'A session is required to open this project', code: 'AUTH_REQUIRED' });
    return null;
  }
  // No verified-email requirement: guests with a direct-link invite (members) can
  // open and edit shared cloud projects. Only creating/listing your own cloud
  // projects (handlers below) is email-gated.
  const role = getMemberRole(projectId, user.id) ?? (getProjectMeta(projectId)?.owner_id === user.id ? 'owner' : null);
  if (!role) {
    reply.code(403).send({ error: 'You are not a member of this project', code: 'NOT_A_MEMBER' });
    return null;
  }
  const rank = { viewer: 0, editor: 1, owner: 2 };
  if (rank[role as keyof typeof rank] < rank[minRole]) {
    reply.code(403).send({ error: `This action requires ${minRole} permission`, code: 'ROLE_FORBIDDEN' });
    return null;
  }
  return { user, role: role as any };
}

// Cloud project save/sync: listing + creating YOUR cloud projects requires a
// verified email. Opening/editing an existing shared project (via direct invite
// link) is session+membership gated only — see checkProjectAccess above.
async function listProjectsHandler(req: any, reply: any) {
  const user = requireVerified(req, reply);
  if (!user) return;
  const rows = listProjectsForUser(user.id);
  return {
    projects: rows
      .map((row: any) => {
        const p = store.projects[row.id];
        if (!p) return null;
        return {
          id: p.id,
          name: p.meta.name,
          updatedAt: p.meta.updatedAt,
          rev: p.meta.rev,
          components: Object.keys(p.components).length,
          role: row.role,
        };
      })
      .filter(Boolean),
  };
}

async function createProjectHandler(req: any, reply: any) {
  const user = requireVerified(req, reply);
  if (!user) return;
  if (!apiLimiter.allow(`create-project:${user.id}`, 30)) {
    return reply.code(429).send({ error: 'Too many projects created — try again shortly.' });
  }
  const body = (req.body ?? {}) as { name?: string; templateId?: string };
  const tpl = TEMPLATES.find((t) => t.id === body.templateId || t.id === `tpl-${body.templateId}`);
  if (body.templateId && !tpl) return reply.code(404).send({ error: `Unknown template "${body.templateId}"` });
  const now = new Date().toISOString();
  const doc: ProjectDoc = tpl
    ? structuredClone(tpl)
    : {
        schemaVersion: '0.1',
        id: `proj_${randomUUID()}`,
        meta: { name: body.name ?? 'Untitled project', ownerId: user.id, createdAt: now, updatedAt: now, rev: 0 },
        catalogVersion: CATALOG_VERSION,
        components: {},
        mates: {},
        nets: {},
        wires: {},
        firmware: {
          board: 'arduino-uno-r3',
          framework: 'arduino',
          entry: 'sketch.ino',
          libraries: [],
          files: { 'sketch.ino': 'void setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n}\n' },
        },
      };
  doc.id = `proj_${randomUUID()}`;
  doc.meta.name = body.name ?? (tpl ? tpl.meta.name : 'Untitled project');
  doc.meta.ownerId = user.id;
  doc.meta.createdAt = now;
  doc.meta.updatedAt = now;
  doc.meta.rev = 0;
  store.projects[doc.id] = doc;
  saveStore();
  ensureProjectRow(doc.id, doc.meta.name, user.id, now, now);
  addProjectMember(doc.id, user.id, 'owner');
  return reply.code(201).send({ project: doc });
}

async function getProjectHandler(req: any, reply: any) {
  const { id } = req.params as { id: string };
  if (!checkProjectAccess(req, reply, id, 'viewer')) return;
  const doc = store.projects[id];
  if (!doc) return reply.code(404).send({ error: 'Project not found' });
  return { project: doc };
}

async function putProjectHandler(req: any, reply: any) {
  const { id } = req.params as { id: string };
  const access = checkProjectAccess(req, reply, id, 'editor');
  if (!access) return;
  const body = (req.body ?? {}) as { doc?: ProjectDoc; rev?: number };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const existing = store.projects[id];
  const check = validateProjectDoc(body.doc, activeCatalog.get);
  if (!check.ok) return reply.code(422).send({ error: 'Invalid project document', issues: check.issues });
  if (existing && body.rev !== undefined && existing.meta.rev !== body.rev) {
    return reply.code(409).send({ error: 'Revision conflict', currentRev: existing.meta.rev });
  }
  const doc = check.doc!;
  const meta = getProjectMeta(id);
  doc.id = id;
  doc.meta.ownerId = existing?.meta.ownerId ?? meta?.owner_id ?? access.user.id;
  doc.meta.createdAt = existing?.meta.createdAt ?? meta?.created_at ?? doc.meta.createdAt;
  doc.meta.rev = (existing?.meta.rev ?? 0) + 1;
  doc.meta.updatedAt = new Date().toISOString();
  store.projects[id] = doc;
  saveStore();
  ensureProjectRow(id, doc.meta.name, doc.meta.ownerId, doc.meta.createdAt, doc.meta.updatedAt);
  return { project: doc };
}

async function deleteProjectHandler(req: any, reply: any) {
  const { id } = req.params as { id: string };
  const access = checkProjectAccess(req, reply, id, 'owner');
  if (!access) return;
  hub.evictRoom(id);
  delete store.projects[id];
  delete store.comments[id];
  for (const [token, record] of Object.entries(store.shares)) {
    if (record.projectId === id) delete store.shares[token];
  }
  deleteProjectRow(id);
  saveStore();
  return { ok: true };
}

for (const prefix of ['/projects', '/api/projects']) {
  app.get(prefix, listProjectsHandler);
  app.post(prefix, createProjectHandler);
  app.get(`${prefix}/:id`, getProjectHandler);
  app.put(`${prefix}/:id`, putProjectHandler);
  app.delete(`${prefix}/:id`, deleteProjectHandler);
}

app.post('/verify', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const report = verifyProject(body.doc, activeCatalog);
  return {
    errors: report.errors,
    warnings: report.warnings,
    info: report.info,
    diagnostics: report.diagnostics,
    power: report.power?.results.map((r) => ({ scenario: r.scenario, rail5V: r.rail5V, sources: r.sources })),
  };
});

app.post('/power', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const res = simulatePowerBudget(body.doc, activeCatalog);
  return {
    diagnostics: res.diagnostics,
    results: res.results.map((r) => ({ scenario: r.scenario, rail5V: r.rail5V, sources: r.sources })),
  };
});

app.post('/compile', async (req, reply) => {
  if (!apiLimiter.allow(`compile:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many compile requests — try again shortly.' });
  const body = (req.body ?? {}) as { doc?: ProjectDoc; boardInstanceId?: string; language?: 'cpp' | 'python'; framework?: string };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const fw = body.doc.firmware as any;
  if (fw.vfs || Object.keys(fw.files ?? {}).some((k) => k.includes('/')) || body.language || body.framework) {
    return compileVfsProject(
      { doc: body.doc, boardInstanceId: body.boardInstanceId, language: body.language, framework: body.framework },
      (id) => activeCatalog.get(id),
    );
  }
  const res = await compileFirmware({ board: fw.board, files: fw.files, entry: fw.entry, libraries: fw.libraries });
  return res;
});

app.post('/simulate', async (req, reply) => {
  if (!apiLimiter.allow(`simulate:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many simulation requests — try again shortly.' });
  const body = (req.body ?? {}) as {
    doc?: ProjectDoc;
    durationMs?: number;
    inputs?: Array<{ atMs: number; componentId: string; pinId: string; value: number }>;
    stalls?: Array<{ atMs: number; componentId: string; stalled: boolean }>;
  };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const tool = TOOL_MAP['run_simulation'];
  const result = await tool.handler(
    { doc: structuredClone(body.doc), catalog: activeCatalog },
    { durationMs: body.durationMs ?? 800, inputs: body.inputs ?? [], stalls: body.stalls ?? [] },
  );
  return result;
});

app.post('/bom', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const result = await TOOL_MAP['get_bom'].handler({ doc: structuredClone(body.doc), catalog: activeCatalog }, {});
  return {
    ...result,
    pricing: offersSnapshot
      ? { source: 'live-snapshot', fetchedAt: offersSnapshot.fetchedAt, status: offersSnapshot.status }
      : { source: 'curated' },
  };
});

app.post('/artifacts/guide', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const bom = buildBom(body.doc, activeCatalog);
  return {
    markdown: buildGuideMarkdown(body.doc, activeCatalog),
    wiringCsv: wiringToCsv(buildWiringTable(body.doc, activeCatalog)),
    bomCsv: bomToCsv(bom.items),
    steps: buildAssemblyGuide(body.doc, activeCatalog),
  };
});

const CAD_KINDS = new Set(['plate', 'enclosure', 'standoffs', 'bracket-motor', 'bracket-servo', 'bracket-ultrasonic', 'custom']);
app.post('/cad/generate', async (req, reply) => {
  if (!apiLimiter.allow(`cad:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many CAD generation requests — try again shortly.' });
  const body = (req.body ?? {}) as { doc?: ProjectDoc; kind?: string; options?: Record<string, any> };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const kind = body.kind && CAD_KINDS.has(body.kind) ? (body.kind as any) : 'enclosure';
  const options = body.options ?? {};
  const result = generateCad(body.doc, activeCatalog, kind, options);
  // Optional exact B-rep STEP export via the Python build123d worker (plate/enclosure only).
  if (result.ok && options.step === true && (kind === 'plate' || kind === 'enclosure')) {
    try {
      const py = runCad(buildCadRequest(body.doc, activeCatalog, kind, options));
      if (py.ok && py.stepBase64) {
        result.stepBase64 = py.stepBase64;
        result.stepUnavailableReason = undefined;
        result.diagnostics = [
          ...(result.diagnostics ?? []).filter((d) => d.code !== 'STEP_UNAVAILABLE'),
          ...(py.diagnostics ?? []),
        ];
      } else {
        result.stepUnavailableReason = py.error ?? 'STEP worker did not return a STEP payload.';
      }
    } catch (e) {
      result.stepUnavailableReason = (e as Error).message;
    }
  }
  return result;
});

app.post('/cad/pack', async (req, reply) => {
  if (!apiLimiter.allow(`cad-pack:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many CAD packing requests — try again shortly.' });
  const body = (req.body ?? {}) as { parts?: any[]; options?: Record<string, unknown> };
  if (!Array.isArray(body.parts) || body.parts.length === 0) return reply.code(400).send({ error: 'Missing parts' });
  return packPartsOnBed(body.parts as any, (body.options ?? {}) as any);
});

app.post('/cad/orientation', async (req, reply) => {
  if (!apiLimiter.allow(`cad-orient:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many orientation requests — try again shortly.' });
  const body = (req.body ?? {}) as { stlBase64?: string; options?: Record<string, unknown> };
  if (!body.stlBase64) return reply.code(400).send({ error: 'Missing stlBase64' });
  try {
    const mesh = parseBinaryStl(body.stlBase64);
    return advisePartOrientation(mesh, (body.options ?? {}) as any);
  } catch (e) {
    return reply.code(400).send({ error: (e as Error).message });
  }
});

app.post('/cad/enclosure-plan', async (req, reply) => {
  if (!apiLimiter.allow(`cad-enclosure:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many enclosure requests — try again shortly.' });
  const body = (req.body ?? {}) as { spec?: Record<string, unknown> };
  if (!body.spec) return reply.code(400).send({ error: 'Missing spec' });
  const validation = validateEnclosureSpec(body.spec as any);
  const plan = buildEnclosurePlan(body.spec as any);
  return { validation, plan };
});

app.post('/cad/dfm-heatmap', async (req, reply) => {
  if (!apiLimiter.allow(`cad-heatmap:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many DFM heatmap requests — try again shortly.' });
  const body = (req.body ?? {}) as { stlBase64?: string; options?: Record<string, unknown> };
  if (!body.stlBase64) return reply.code(400).send({ error: 'Missing stlBase64' });
  try {
    const mesh = parseBinaryStl(body.stlBase64);
    return analyzeDfmHeatmap(mesh, (body.options ?? {}) as any);
  } catch (e) {
    return reply.code(400).send({ error: (e as Error).message });
  }
});

app.post('/ota/bundle', async (req, reply) => {
  if (!apiLimiter.allow(`ota-bundle:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many OTA bundle requests — try again shortly.' });
  const body = (req.body ?? {}) as {
    version?: string;
    board?: string;
    artifacts?: Array<{ path?: string; contentBase64?: string; content?: string; contentType?: string }>;
    framework?: string;
    rollback?: { version: string; path?: string };
    minBatteryPct?: number;
    flashHeadroomBytes?: number;
    boardFlashBytes?: number;
    metadata?: Record<string, string | number | boolean>;
  };
  if (!body.version || !body.board || !Array.isArray(body.artifacts) || body.artifacts.length === 0) {
    return reply.code(400).send({ ok: false, error: 'version, board and at least one artifact are required' });
  }
  try {
    const artifacts = body.artifacts.map((a) => {
      if (!a.path) throw new OtaBundleError('INVALID_PATH', 'Artifact path is required');
      const data = a.contentBase64 !== undefined ? Buffer.from(a.contentBase64, 'base64') : Buffer.from(a.content ?? '', 'utf8');
      return { path: a.path, data, contentType: a.contentType };
    });
    const bundle = buildOtaBundle({
      version: body.version,
      board: body.board,
      artifacts,
      framework: body.framework,
      rollback: body.rollback as any,
      minBatteryPct: body.minBatteryPct,
      flashHeadroomBytes: body.flashHeadroomBytes,
      boardFlashBytes: body.boardFlashBytes,
      metadata: body.metadata,
    });
    return { ok: true, ...bundle };
  } catch (e) {
    if (e instanceof OtaBundleError) return reply.code(400).send({ ok: false, code: e.code, error: e.message });
    return reply.code(400).send({ ok: false, error: (e as Error).message });
  }
});

app.post('/api/sim/cloud', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const started = Date.now();
  const report = verifyProject(body.doc, activeCatalog);
  const power = report.power as any;
  const scenarios: Array<{ name: string; railV?: number; currentA?: number }> = [];
  if (power?.scenarios && typeof power.scenarios === 'object') {
    for (const [name, sc] of Object.entries<any>(power.scenarios)) {
      scenarios.push({ name, railV: sc?.railV ?? sc?.minRailV, currentA: sc?.currentA ?? sc?.peakCurrentA });
    }
  }
  return {
    ok: report.errors === 0,
    errors: report.errors,
    warnings: report.warnings,
    diagnostics: report.diagnostics.slice(0, 12).map((d) => ({ code: d.code, severity: d.severity, title: d.title, message: d.message })),
    scenarios,
    durationMs: Date.now() - started,
    engine: 'cloud-fastapi',
  };
});

app.post('/cosim', async (req, reply) => {
  if (!apiLimiter.allow(`cosim:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many co-simulation requests — try again shortly.' });
  const body = (req.body ?? {}) as { doc?: ProjectDoc; options?: Record<string, unknown> };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  return runCoSim(body.doc, activeCatalog, body.options ?? {});
});

app.post('/spice/export', async (req, reply) => {
  if (!apiLimiter.allow(`spice:${req.ip}`, 60)) return reply.code(429).send({ error: 'Too many SPICE export requests — try again shortly.' });
  const body = (req.body ?? {}) as { doc?: ProjectDoc; options?: Record<string, unknown> };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const res = buildSpiceNetlistFromProject(body.doc, activeCatalog, (body.options ?? {}) as any);
  const slug = String(body.doc.meta?.name ?? 'breadbox').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'breadbox';
  return { ...res, filename: `${slug}_spice.cir` };
});

app.post('/fix', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc; patch?: Array<Record<string, unknown>> };
  if (!body.doc || !body.patch) return reply.code(400).send({ error: 'Missing doc or patch' });
  const doc = applyPatch(body.doc, body.patch);
  const report = verifyProject(doc, activeCatalog);
  return { doc, errors: report.errors, warnings: report.warnings, diagnostics: report.diagnostics };
});

function canAccessProposal(req: any, reply: any, proposal: Store['proposals'][string], minRole: 'viewer' | 'editor'): { user: any } | null {
  const user = requireSession(req, reply);
  if (!user) return null;
  if (proposal.projectId) {
    const access = checkProjectAccess(req, reply, proposal.projectId, minRole);
    return access ? { user: access.user } : null;
  }
  if (proposal.ownerId && proposal.ownerId === user.id) return { user };
  reply.code(403).send({ error: 'You do not have permission to access this proposal', code: 'PROPOSAL_FORBIDDEN' });
  return null;
}

// Legacy single-shot agent loop (pre-SDK). The UI uses /api/agent/run (SDK + SSE);
// kept only for backward compatibility with older scripts/smoke tests.
app.post('/agent', async (req, reply) => {
  const user = requireSession(req, reply);
  if (!user) return;
  if (!apiLimiter.allow(`legacy-agent:${user.id}:${req.ip}`, 20)) {
    return reply.code(429).send({ error: 'Too many agent requests — try again in a few minutes.' });
  }
  const body = (req.body ?? {}) as {
    doc?: ProjectDoc;
    projectId?: string;
    prompt?: string;
    maxTurns?: number;
    lockedComponents?: string[];
    lockedNets?: string[];
  };
  if (!body.prompt || !body.doc) return reply.code(400).send({ error: 'Missing prompt or doc' });
  if (body.projectId && !checkProjectAccess(req, reply, body.projectId, 'editor')) return;
  const maxTurns = typeof body.maxTurns === 'number' && Number.isFinite(body.maxTurns) && body.maxTurns >= 1
    ? Math.min(32, Math.floor(body.maxTurns))
    : 16;
  let config;
  try {
    config = loadFireworksConfig(process.env);
  } catch (e) {
    return reply.code(503).send({ error: (e as Error).message });
  }
  const proposal = await runAgent({
    prompt: body.prompt,
    doc: body.doc,
    catalog: activeCatalog,
    config,
    maxTurns,
    lockedComponents: body.lockedComponents,
    lockedNets: body.lockedNets,
  });
  const stored = { ...proposal, projectId: body.projectId, ownerId: user.id, status: 'pending' as const };
  store.proposals[proposal.id] = stored;
  saveStore();
  return { proposal: stored };
});

app.post('/proposals/:id/accept', async (req, reply) => {
  const { id } = req.params as { id: string };
  const proposal = store.proposals[id];
  if (!proposal) return reply.code(404).send({ error: 'Proposal not found' });
  const access = canAccessProposal(req, reply, proposal, 'editor');
  if (!access) return;
  if (!apiLimiter.allow(`proposal-mutate:${access.user.id}`, 30)) {
    return reply.code(429).send({ error: 'Too many proposal requests — try again shortly.' });
  }
  const body = (req.body ?? {}) as { doc?: ProjectDoc; rev?: number };
  let updatedDoc: ProjectDoc | undefined;
  if (body.doc) {
    const targetProjectId = proposal.projectId ?? body.doc.id;
    if (proposal.projectId && body.doc.id !== proposal.projectId) {
      return reply.code(400).send({ error: 'Document id does not match proposal projectId' });
    }
    const existing = store.projects[targetProjectId];
    const existingMeta = getProjectMeta(targetProjectId);
    if (existing || existingMeta) {
      if (!checkProjectAccess(req, reply, targetProjectId, 'editor')) return;
    }
    const patched = applyPatch(body.doc, proposal.patch);
    const check = validateProjectDoc(patched, activeCatalog.get);
    if (!check.ok) return reply.code(422).send({ error: 'Patched document is invalid', issues: check.issues });
    if (existing && body.rev !== undefined && existing.meta.rev !== body.rev) {
      return reply.code(409).send({ error: 'Revision conflict', currentRev: existing.meta.rev });
    }
    const saved = check.doc!;
    saved.id = targetProjectId;
    saved.meta.ownerId = existing?.meta.ownerId ?? existingMeta?.owner_id ?? access.user.id;
    saved.meta.createdAt = existing?.meta.createdAt ?? existingMeta?.created_at ?? saved.meta.createdAt;
    saved.meta.rev = (existing?.meta.rev ?? body.doc.meta.rev) + 1;
    saved.meta.updatedAt = new Date().toISOString();
    if (existing || existingMeta) {
      store.projects[targetProjectId] = saved;
      ensureProjectRow(targetProjectId, saved.meta.name, saved.meta.ownerId, saved.meta.createdAt, saved.meta.updatedAt);
    }
    updatedDoc = saved;
  }
  proposal.status = 'accepted';
  saveStore();
  return { ok: true, status: 'accepted', doc: updatedDoc };
});

app.post('/proposals/:id/reject', async (req, reply) => {
  const { id } = req.params as { id: string };
  const proposal = store.proposals[id];
  if (!proposal) return reply.code(404).send({ error: 'Proposal not found' });
  const access = canAccessProposal(req, reply, proposal, 'editor');
  if (!access) return;
  if (!apiLimiter.allow(`proposal-mutate:${access.user.id}`, 30)) {
    return reply.code(429).send({ error: 'Too many proposal requests — try again shortly.' });
  }
  proposal.status = 'rejected';
  saveStore();
  return { ok: true, status: 'rejected' };
});

app.get('/proposals/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const proposal = store.proposals[id];
  if (!proposal) return reply.code(404).send({ error: 'Proposal not found' });
  if (!canAccessProposal(req, reply, proposal, 'viewer')) return;
  return { proposal };
});


// ── Sharing, comments, classroom ────────────────────────────────────────────
app.post('/projects/:id/share', async (req, reply) => {
  const { id } = req.params as { id: string };
  const access = checkProjectAccess(req, reply, id, 'editor');
  if (!access) return;
  if (!apiLimiter.allow(`share-create:${access.user.id}`, 20)) {
    return reply.code(429).send({ error: 'Too many share requests — try again shortly.' });
  }
  if (!store.projects[id]) return reply.code(404).send({ error: 'Project not found' });
  let record = Object.values(store.shares).find((s) => s.projectId === id);
  if (!record) {
    const token = randomBytes(24).toString('base64url');
    record = { token, projectId: id, createdAt: new Date().toISOString() };
    store.shares[token] = record;
    saveStore();
  }
  return { token: record.token, path: `/share/${record.token}`, createdAt: record.createdAt };
});

app.get('/share/:token', async (req, reply) => {
  if (!apiLimiter.allow(`share-read:${req.ip}`, 60)) {
    return reply.code(429).send({ error: 'Too many requests — try again shortly.' });
  }
  const { token } = req.params as { token: string };
  const record = store.shares[token];
  if (!record) return reply.code(404).send({ error: 'Share link not found' });
  const project = store.projects[record.projectId];
  if (!project) return reply.code(404).send({ error: 'Shared project no longer exists' });
  return {
    token,
    readOnly: true,
    project,
    comments: store.comments[record.projectId] ?? [],
  };
});

app.get('/projects/:id/comments', async (req, reply) => {
  const { id } = req.params as { id: string };
  if (!checkProjectAccess(req, reply, id, 'viewer')) return;
  if (!store.projects[id]) return reply.code(404).send({ error: 'Project not found' });
  return { comments: store.comments[id] ?? [] };
});

app.post('/projects/:id/comments', async (req, reply) => {
  const { id } = req.params as { id: string };
  const access = checkProjectAccess(req, reply, id, 'viewer');
  if (!access) return;
  if (!apiLimiter.allow(`comment:${access.user.id}:${id}`, 60)) {
    return reply.code(429).send({ error: 'Too many comments — try again shortly.' });
  }
  if (!store.projects[id]) return reply.code(404).send({ error: 'Project not found' });
  const body = (req.body ?? {}) as { author?: string; text?: string; anchor?: { componentId?: string } };
  const text = (body.text ?? '').trim();
  if (!text || text.length > 2000) return reply.code(400).send({ error: 'Comment text must be 1–2000 characters' });
  const fallbackAuthor = access.user.name?.trim() || access.user.email?.split('@')[0] || (access.user.isAnonymous ? 'Guest' : 'Student');
  const comment: ProjectComment = {
    id: `cmt_${randomUUID().slice(0, 8)}`,
    author: (body.author ?? fallbackAuthor).trim().slice(0, 40) || fallbackAuthor,
    text,
    createdAt: new Date().toISOString(),
    ...(body.anchor?.componentId ? { anchor: { componentId: body.anchor.componentId } } : {}),
  };
  store.comments[id] = [...(store.comments[id] ?? []), comment];
  saveStore();
  return reply.code(201).send({ comment });
});

app.get('/classroom/overview', async (req, reply) => {
  const user = requireSession(req, reply);
  if (!user) return;
  const memberIds = new Set<string>(listProjectsForUser(user.id).map((row: any) => String(row.id)));
  const projects = Object.values(store.projects)
    .filter((p) => memberIds.has(p.id) || getProjectMeta(p.id)?.owner_id === user.id)
    .map((p) => {
      const report = verifyProject(p, activeCatalog);
      const share = Object.values(store.shares).find((s) => s.projectId === p.id);
      return {
        id: p.id,
        name: p.meta.name,
        updatedAt: p.meta.updatedAt,
        rev: p.meta.rev,
        components: Object.keys(p.components).length,
        errors: report.errors,
        warnings: report.warnings,
        shareToken: share?.token,
        comments: (store.comments[p.id] ?? []).length,
      };
    });
  projects.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return { assignments: ASSIGNMENTS, projects };
});

// Serve the built web app if present (apps/web/dist)
const webDist = resolve(import.meta.dirname, '../../web/dist');
if (existsSync(webDist)) {
  try {
    const fastifyStatic = (await import('@fastify/static')).default;
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      const acceptsHtml = req.headers.accept?.includes('text/html') ?? false;
      if (req.method === 'GET' && acceptsHtml && !req.url.startsWith('/api')) {
        return reply.header('Cache-Control', 'no-store').sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not found' });
    });
  } catch (e) {
    app.log.warn(`web dist found but @fastify/static not installed: ${(e as Error).message}`);
  }
}

app.addHook('onClose', async () => {
  hub.close();
  flushDb();
  await flushCloudWrites();
});

let shuttingDown = false;
async function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`Received ${signal}, shutting down gracefully...`);
  agentRuntime.closeActiveRuns('Server restarting — please retry.');
  const forceExitTimer = setTimeout(() => {
    app.log.error('Graceful shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref?.();
  try {
    await app.close();
    flushDb();
    await flushCloudWrites();
    clearTimeout(forceExitTimer);
    process.exit(0);
  } catch (e) {
    app.log.error(e, 'Error during graceful shutdown');
    clearTimeout(forceExitTimer);
    process.exit(1);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  try {
    await app.listen({ port: PORT, host: '0.0.0.0' });
    app.log.info(`Breadbox API listening on http://localhost:${PORT} (catalog ${CATALOG_VERSION}, ${activeCatalog.all().length} parts)`);
  } catch (e) {
    app.log.error(e);
    flushDb();
    process.exit(1);
  }
}
