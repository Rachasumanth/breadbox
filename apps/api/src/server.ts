// SPDX-License-Identifier: AGPL-3.0-only
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateProjectDoc, type ProjectDoc } from '@breadbox/schema';
import { catalog, CATALOG_VERSION } from '@breadbox/catalog';
import { verifyProject, applyPatch, simulatePowerBudget } from '@breadbox/verifiers';
import { compileFirmware } from '@breadbox/sim';
import { TOOL_MAP } from '@breadbox/tool-registry';
import { runAgent, loadEnv, loadFireworksConfig, type AgentProposal } from '@breadbox/agent-service';
import { TEMPLATES } from '@breadbox/projects';

loadEnv();

const PORT = Number(process.env.API_PORT ?? 4311);
const DATA_DIR = resolve(import.meta.dirname, '../../../.data');
const DATA_FILE = resolve(DATA_DIR, 'store.json');

interface Store {
  projects: Record<string, ProjectDoc>;
  proposals: Record<string, AgentProposal & { projectId?: string; status: 'pending' | 'accepted' | 'rejected' }>;
}

function loadStore(): Store {
  try {
    if (existsSync(DATA_FILE)) return JSON.parse(readFileSync(DATA_FILE, 'utf8')) as Store;
  } catch {
    /* start fresh */
  }
  return { projects: {}, proposals: {} };
}
const store = loadStore();
function saveStore() {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
await app.register(cors, { origin: true });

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
    parts: catalog.all().length,
    templates: TEMPLATES.length,
    fireworks,
  };
});

app.get('/catalog', async () => ({
  version: catalog.version,
  parts: catalog.all(),
}));

app.get('/templates', async () => ({
  templates: TEMPLATES.map((t) => ({ id: t.id, name: t.meta.name, description: t.meta.description, doc: t })),
}));

app.get('/projects', async () => ({
  projects: Object.values(store.projects).map((p) => ({
    id: p.id,
    name: p.meta.name,
    updatedAt: p.meta.updatedAt,
    rev: p.meta.rev,
    components: Object.keys(p.components).length,
  })),
}));

app.post('/projects', async (req, reply) => {
  const body = (req.body ?? {}) as { name?: string; templateId?: string };
  const tpl = TEMPLATES.find((t) => t.id === body.templateId || t.id === `tpl-${body.templateId}`);
  if (body.templateId && !tpl) return reply.code(404).send({ error: `Unknown template "${body.templateId}"` });
  const now = new Date().toISOString();
  const doc: ProjectDoc = tpl
    ? structuredClone(tpl)
    : {
        schemaVersion: '0.1',
        id: `proj_${randomUUID()}`,
        meta: { name: body.name ?? 'Untitled project', ownerId: 'local', createdAt: now, updatedAt: now, rev: 0 },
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
  doc.meta.createdAt = now;
  doc.meta.updatedAt = now;
  doc.meta.rev = 0;
  store.projects[doc.id] = doc;
  saveStore();
  return reply.code(201).send({ project: doc });
});

app.get('/projects/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const doc = store.projects[id];
  if (!doc) return reply.code(404).send({ error: 'Project not found' });
  return { project: doc };
});

app.put('/projects/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = (req.body ?? {}) as { doc?: ProjectDoc; rev?: number };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const existing = store.projects[id];
  const check = validateProjectDoc(body.doc, catalog.get);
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
  return { project: doc };
});

app.delete('/projects/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  delete store.projects[id];
  saveStore();
  return { ok: true };
});

app.post('/verify', async (req) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return { error: 'Missing doc' };
  const report = verifyProject(body.doc, catalog);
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
  const res = simulatePowerBudget(body.doc, catalog);
  return {
    diagnostics: res.diagnostics,
    results: res.results.map((r) => ({ scenario: r.scenario, rail5V: r.rail5V, sources: r.sources })),
  };
});

app.post('/compile', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const fw = body.doc.firmware;
  const res = await compileFirmware({ board: fw.board, files: fw.files, entry: fw.entry, libraries: fw.libraries });
  return res;
});

app.post('/simulate', async (req, reply) => {
  const body = (req.body ?? {}) as {
    doc?: ProjectDoc;
    durationMs?: number;
    inputs?: Array<{ atMs: number; componentId: string; pinId: string; value: number }>;
  };
  if (!body.doc) return reply.code(400).send({ error: 'Missing doc' });
  const tool = TOOL_MAP['run_simulation'];
  const result = await tool.handler({ doc: structuredClone(body.doc), catalog }, { durationMs: body.durationMs ?? 800, inputs: body.inputs ?? [] });
  return result;
});

app.post('/bom', async (req) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc };
  const result = await TOOL_MAP['get_bom'].handler({ doc: structuredClone(body.doc!), catalog }, {});
  return result;
});

app.post('/fix', async (req, reply) => {
  const body = (req.body ?? {}) as { doc?: ProjectDoc; patch?: Array<Record<string, unknown>> };
  if (!body.doc || !body.patch) return reply.code(400).send({ error: 'Missing doc or patch' });
  const doc = applyPatch(body.doc, body.patch);
  const report = verifyProject(doc, catalog);
  return { doc, errors: report.errors, warnings: report.warnings, diagnostics: report.diagnostics };
});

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
    catalog,
    config,
    maxTurns: body.maxTurns ?? 20,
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
    const check = validateProjectDoc(patched, catalog.get);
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
  app.log.info(`Breadbox API listening on http://localhost:${PORT} (catalog ${CATALOG_VERSION}, ${catalog.all().length} parts)`);
} catch (e) {
  app.log.error(e);
  process.exit(1);
}
