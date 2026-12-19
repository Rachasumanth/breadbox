// SPDX-License-Identifier: AGPL-3.0-only
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateProjectDoc, type ProjectDoc } from '@breadbox/schema';
import { catalog as curatedCatalog, CATALOG_VERSION, type Catalog } from '@breadbox/catalog';
import { applyOffersSnapshot, syncOffers, type OffersSnapshot } from '@breadbox/sourcing';
import { verifyProject, applyPatch, simulatePowerBudget } from '@breadbox/verifiers';
import { compileFirmware, detectQemu } from '@breadbox/sim';
import { TOOL_MAP } from '@breadbox/tool-registry';
import { runAgent, loadEnv, loadFireworksConfig, type AgentProposal } from '@breadbox/agent-service';
import { TEMPLATES } from '@breadbox/projects';
import { buildGuideMarkdown, buildWiringTable, wiringToCsv, buildBom, bomToCsv, buildAssemblyGuide } from '@breadbox/artifacts';
import { generateCad } from '@breadbox/cad';
import { runCoSim } from '@breadbox/physics';
import { attachCollab } from './collab.js';
import { attachRlProxy, checkRlBackend } from './rlProxy.js';
import { registerAuthRoutes, authUserFromRequest, parseCookies, SESSION_COOKIE, requireVerified } from './auth.js';
import { registerSocialRoutes } from './social.js';
import { registerVoiceRoutes } from './voice.js';
import { registerAgentRuntime } from '../../../backend/agent-runtime/src/index.js';
import { addProjectMember, deleteProjectRow, ensureProjectRow, getMemberRole, getProjectMeta, getUserBySession, listProjectsForUser, updateProjectYState } from './db.js';
import { compileVfsProject } from '../../../backend/compiler/compiler_service.js';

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
  proposals: Record<string, AgentProposal & { projectId?: string; status: 'pending' | 'accepted' | 'rejected' }>;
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
const store = loadStore();
function saveStore() {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

const SNAPSHOT_FILE = resolve(DATA_DIR, 'offers-snapshot.json');
let offersSnapshot: OffersSnapshot | null = null;
try {
  if (existsSync(SNAPSHOT_FILE)) offersSnapshot = JSON.parse(readFileSync(SNAPSHOT_FILE, 'utf8')) as OffersSnapshot;
} catch {
  offersSnapshot = null;
}
let activeCatalog: Catalog = offersSnapshot ? applyOffersSnapshot(curatedCatalog, offersSnapshot) : curatedCatalog;

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, bodyLimit: 16 * 1024 * 1024 });
await app.register(cors, { origin: true });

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
  onSaveYState: (projectId, state) => updateProjectYState(projectId, state),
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
registerAgentRuntime(app, { getUser: (req) => authUserFromRequest(req) ?? null });
registerVoiceRoutes(app);


app.get('/sourcing/status', async () => ({
  snapshot: offersSnapshot ? { fetchedAt: offersSnapshot.fetchedAt, status: offersSnapshot.status, partsWithOffers: Object.keys(offersSnapshot.offers).length } : null,
  catalogParts: activeCatalog.all().length,
}));

app.post('/sourcing/sync', async () => {
  const snapshot = await syncOffers({ delayMs: Number(process.env.SOURCING_DELAY_MS ?? 150) });
  if (Object.keys(snapshot.offers).length > 0) {
    offersSnapshot = snapshot;
    activeCatalog = applyOffersSnapshot(curatedCatalog, snapshot);
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot, null, 2));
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
  doc.id = id;
  doc.meta.rev = (existing?.meta.rev ?? 0) + 1;
  doc.meta.updatedAt = new Date().toISOString();
  store.projects[id] = doc;
  saveStore();
  ensureProjectRow(id, doc.meta.name, getProjectMeta(id)?.owner_id ?? access.user.id, doc.meta.createdAt, doc.meta.updatedAt);
  return { project: doc };
}

async function deleteProjectHandler(req: any, reply: any) {
  const { id } = req.params as { id: string };
  const access = checkProjectAccess(req, reply, id, 'owner');
  if (!access) return;
  delete store.projects[id];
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

app.post('/verify', async (req) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return { error: 'Missing doc' };
  const report = verifyProject(body.doc, activeCatalog);
  return {
    errors: report.errors,
    warnings: report.warnings,
    info: report.info,
    diagnostics: report.diagnostics,
    power: report.power?.results.map((r) => ({ scenario: r.scenario, rail5V: r.rail5V, sources: r.sources })),
  };
});

app.post('/power', async (req) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return { error: 'Missing doc' };
  const res = simulatePowerBudget(body.doc, activeCatalog);
  return {
    diagnostics: res.diagnostics,
    results: res.results.map((r) => ({ scenario: r.scenario, rail5V: r.rail5V, sources: r.sources })),
  };
});

app.post('/compile', async (req, reply) => {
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

app.post('/bom', async (req) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  const result = await TOOL_MAP['get_bom'].handler({ doc: structuredClone(body.doc!), catalog: activeCatalog }, {});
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
  const body = (req.body ?? {}) as { doc?: ProjectDoc; kind?: string; options?: Record<string, any> };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const kind = body.kind && CAD_KINDS.has(body.kind) ? (body.kind as any) : 'enclosure';
  return generateCad(body.doc, activeCatalog, kind, body.options ?? {});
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
  const body = (req.body ?? {}) as { doc?: ProjectDoc; options?: Record<string, unknown> };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  return runCoSim(body.doc, activeCatalog, body.options ?? {});
});

app.post('/fix', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc; patch?: Array<Record<string, unknown>> };
  if (!body.doc || !body.patch) return reply.code(400).send({ error: 'Missing doc or patch' });
  const doc = applyPatch(body.doc, body.patch);
  const report = verifyProject(doc, activeCatalog);
  return { doc, errors: report.errors, warnings: report.warnings, diagnostics: report.diagnostics };
});

// Legacy single-shot agent loop (pre-SDK). The UI uses /api/agent/run (SDK + SSE);
// kept only for backward compatibility with older scripts/smoke tests.
app.post('/agent', async (req, reply) => {
  const body = (req.body ?? {}) as {
    doc?: ProjectDoc;
    projectId?: string;
    prompt?: string;
    maxTurns?: number;
    lockedComponents?: string[];
    lockedNets?: string[];
  };
  if (!body.prompt || !body.doc) return reply.code(400).send({ error: 'Missing prompt or doc' });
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
    maxTurns: body.maxTurns ?? Number.POSITIVE_INFINITY,
    lockedComponents: body.lockedComponents,
    lockedNets: body.lockedNets,
  });
  const stored = { ...proposal, projectId: body.projectId, status: 'pending' as const };
  store.proposals[proposal.id] = stored;
  saveStore();
  return { proposal: stored };
});

app.post('/proposals/:id/accept', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = (req.body ?? {}) as { doc?: ProjectDoc; rev?: number };
  const proposal = store.proposals[id];
  if (!proposal) return reply.code(404).send({ error: 'Proposal not found' });
  if (body.doc) {
    const patched = applyPatch(body.doc, proposal.patch);
    const check = validateProjectDoc(patched, activeCatalog.get);
    if (!check.ok) return reply.code(422).send({ error: 'Patched document is invalid', issues: check.issues });
    const existing = store.projects[body.doc.id];
    patched.meta.rev = (existing?.meta.rev ?? body.doc.meta.rev) + 1;
    patched.meta.updatedAt = new Date().toISOString();
    store.projects[patched.id] = patched;
  }
  proposal.status = 'accepted';
  saveStore();
  return { ok: true, status: 'accepted', doc: body.doc ? store.projects[body.doc.id] : undefined };
});

app.post('/proposals/:id/reject', async (req, reply) => {
  const { id } = req.params as { id: string };
  const proposal = store.proposals[id];
  if (!proposal) return reply.code(404).send({ error: 'Proposal not found' });
  proposal.status = 'rejected';
  saveStore();
  return { ok: true, status: 'rejected' };
});

app.get('/proposals/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const proposal = store.proposals[id];
  if (!proposal) return reply.code(404).send({ error: 'Proposal not found' });
  return { proposal };
});


// ── Sharing, comments, classroom ────────────────────────────────────────────
app.post('/projects/:id/share', async (req, reply) => {
  const { id } = req.params as { id: string };
  if (!store.projects[id]) return reply.code(404).send({ error: 'Project not found' });
  let record = Object.values(store.shares).find((s) => s.projectId === id);
  if (!record) {
    const token = randomUUID().replace(/-/g, '').slice(0, 12);
    record = { token, projectId: id, createdAt: new Date().toISOString() };
    store.shares[token] = record;
    saveStore();
  }
  return { token: record.token, path: `/share/${record.token}`, createdAt: record.createdAt };
});

app.get('/share/:token', async (req, reply) => {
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
  if (!store.projects[id]) return reply.code(404).send({ error: 'Project not found' });
  return { comments: store.comments[id] ?? [] };
});

app.post('/projects/:id/comments', async (req, reply) => {
  const { id } = req.params as { id: string };
  if (!store.projects[id]) return reply.code(404).send({ error: 'Project not found' });
  const body = (req.body ?? {}) as { author?: string; text?: string; anchor?: { componentId?: string } };
  const text = (body.text ?? '').trim();
  if (!text || text.length > 2000) return reply.code(400).send({ error: 'Comment text must be 1–2000 characters' });
  const comment: ProjectComment = {
    id: `cmt_${randomUUID().slice(0, 8)}`,
    author: (body.author ?? 'Student').trim().slice(0, 40) || 'Student',
    text,
    createdAt: new Date().toISOString(),
    ...(body.anchor?.componentId ? { anchor: { componentId: body.anchor.componentId } } : {}),
  };
  store.comments[id] = [...(store.comments[id] ?? []), comment];
  saveStore();
  return reply.code(201).send({ comment });
});

app.get('/classroom/overview', async () => {
  const projects = Object.values(store.projects).map((p) => {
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
      if (req.method === 'GET' && !req.url.startsWith('/api')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  } catch (e) {
    app.log.warn(`web dist found but @fastify/static not installed: ${(e as Error).message}`);
  }
}

try {
  await app.listen({ port: PORT, host: '0.0.0.0' });
  app.log.info(`Breadbox API listening on http://localhost:${PORT} (catalog ${CATALOG_VERSION}, ${activeCatalog.all().length} parts)`);
} catch (e) {
  app.log.error(e);
  process.exit(1);
}
