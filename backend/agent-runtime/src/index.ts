// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { catalog as defaultCatalog } from '@breadbox/catalog';
import {
  runBreadboxAgent,
  createFireworksProvider,
  LocalFallbackProvider,
  type AgentEvent,
  type AgentMode,
  type AgentProjectSnapshot,
  type ModelProvider,
  type StagedProposal,
} from '@breadbox/agent-sdk';

export interface AgentRuntimeOptions {
  catalog?: typeof defaultCatalog;
  env?: NodeJS.ProcessEnv;
  getUser?: (req: any) => { id?: string; email?: string | null; verifiedEmail?: boolean } | null;
}

interface ActiveRun {
  sessionId: string;
  abort: AbortController;
  steerQueue: string[];
  startedAt: number;
  events: AgentEvent[];
}

class FallbackModelProvider implements ModelProvider {
  readonly name = 'auto';
  private primary: ModelProvider | null;
  private fallback = new LocalFallbackProvider();

  constructor(primary: ModelProvider | null) {
    this.primary = primary;
  }

  resolveModel(tier: 'fast' | 'reasoning'): string {
    if (this.primary?.resolveModel) return this.primary.resolveModel(tier);
    return this.fallback.name;
  }

  async complete(req: Parameters<ModelProvider['complete']>[0]) {
    if (!this.primary) return this.fallback.complete(req);
    try {
      return await this.primary.complete(req);
    } catch (e) {
      // Transient/outage fallback keeps the workbench usable offline.
      const res = await this.fallback.complete(req);
      return {
        ...res,
        content: res.content,
        model: `${res.model} (fallback after ${(e as Error).message.slice(0, 80)})`,
      };
    }
  }
}

export function resolveAgentProvider(env: NodeJS.ProcessEnv, requested?: string): ModelProvider {
  const mode = requested ?? env.AGENT_PROVIDER ?? 'auto';
  if (mode === 'local') return new LocalFallbackProvider();
  const apiKey = env.FIREWORKS_API_KEY;
  if (!apiKey) return new LocalFallbackProvider();
  const fireworks = createFireworksProvider({
    apiKey,
    baseUrl: env.FIREWORKS_BASE_URL,
    model: env.FIREWORKS_MODEL ?? 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
    reasoningModel: env.FIREWORKS_MODEL_FRONTIER ?? env.FIREWORKS_MODEL ?? 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
  });
  if (mode === 'fireworks') return fireworks;
  return new FallbackModelProvider(fireworks);
}

export function registerAgentRuntime(app: FastifyInstance, opts: AgentRuntimeOptions = {}): { activeRuns: Map<string, ActiveRun> } {
  const env = opts.env ?? process.env;
  const catalog = opts.catalog ?? defaultCatalog;
  const activeRuns = new Map<string, ActiveRun>();
  const completedRuns = new Map<string, StagedProposal>();
  const getUser = opts.getUser ?? (() => null);

  app.get('/api/agent/health', async () => {
    const configured = !!env.FIREWORKS_API_KEY;
    return {
      ok: true,
      provider: env.AGENT_PROVIDER ?? (configured ? 'auto' : 'local'),
      fireworksConfigured: configured,
      model: env.FIREWORKS_MODEL ?? 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
      modelFrontier: env.FIREWORKS_MODEL_FRONTIER ?? env.FIREWORKS_MODEL ?? 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
      skills: ['hardware-architect', 'cad-engineer', 'wiring-engineer', 'firmware-vibecoder', 'sim-debugger', 'rl-trainer'].map((s) => (s === 'wiring-engineer' ? s : s)),
      activeRuns: activeRuns.size,
    };
  });

  app.post('/api/agent/run', async (req, reply) => {
    const body = (req.body ?? {}) as {
      prompt?: string;
      snapshot?: AgentProjectSnapshot;
      doc?: AgentProjectSnapshot['doc'];
      mode?: AgentMode;
      activeTab?: string;
      selection?: string | null;
      modelTier?: 'fast' | 'reasoning';
      provider?: string;
      maxTurns?: number;
      maxTotalTokens?: number;
      maxCostUsd?: number;
      sessionId?: string;
      stream?: boolean;
      user?: { id?: string; email?: string | null; verifiedEmail?: boolean } | null;
    };
    const prompt = (body.prompt ?? '').trim();
    const snapshot: AgentProjectSnapshot | undefined = body.snapshot ?? (body.doc ? { doc: body.doc } : undefined);
    if (!prompt || !snapshot?.doc) return reply.code(400).send({ error: 'Missing prompt or project snapshot' });
    const sessionId = body.sessionId ?? `sess_${randomUUID().slice(0, 8)}`;
    const abort = new AbortController();
    const run: ActiveRun = { sessionId, abort, steerQueue: [], startedAt: Date.now(), events: [] };
    activeRuns.set(sessionId, run);
    const authUser = getUser(req) ?? body.user ?? null;
    const provider = resolveAgentProvider(env, body.provider);
    const stream = body.stream !== false && !String(req.headers.accept ?? '').includes('application/json');

    const onEvent = (ev: AgentEvent) => {
      run.events.push(ev);
      if (run.events.length > 400) run.events.shift();
    };

    const runPromise = runBreadboxAgent({
      prompt,
      snapshot,
      catalog,
      mode: body.mode ?? 'cobuild',
      activeTab: body.activeTab,
      selection: body.selection ?? null,
      provider,
      modelTier: body.modelTier,
      maxTurns: body.maxTurns,
      maxTotalTokens: body.maxTotalTokens,
      maxCostUsd: body.maxCostUsd,
      sessionId,
      user: authUser,
      signal: abort.signal,
      steerQueue: run.steerQueue,
      onEvent,
    })
      .then((proposal) => {
        completedRuns.set(sessionId, proposal);
        if (completedRuns.size > 100) {
          const first = completedRuns.keys().next().value;
          if (first) completedRuns.delete(first);
        }
        return proposal;
      })
      .finally(() => {
        activeRuns.delete(sessionId);
      });

    if (!stream) {
      try {
        const proposal = await runPromise;
        return { proposal, events: run.events };
      } catch (e) {
        return reply.code(500).send({ error: (e as Error).message });
      }
    }

    // Server-Sent Events stream: each SDK event is flushed as it happens.
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    let sent = 0;
    const writeEvent = (ev: AgentEvent) => {
      if (raw.writableEnded) return;
      raw.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
    };
    writeEvent({ type: 'session', sessionId });
    const pump = setInterval(() => {
      while (sent < run.events.length) {
        const ev = run.events[sent++];
        // Session event was already written before the run started.
        if (ev.type === 'session' && ev.sessionId === sessionId) continue;
        writeEvent(ev);
      }
    }, 35);
    raw.on('close', () => {
      if (!raw.writableEnded) {
        // Client disconnected — cancel the active run so we do not burn tokens.
        abort.abort();
      }
    });
    try {
      const proposal = await runPromise;
      while (sent < run.events.length) {
        const ev = run.events[sent++];
        if (ev.type === 'session' && ev.sessionId === sessionId) continue;
        writeEvent(ev);
      }
      if (!run.events.some((e) => e.type === 'proposal')) writeEvent({ type: 'proposal', proposal });
      if (!run.events.some((e) => e.type === 'done')) writeEvent({ type: 'done', sessionId, stopReason: proposal.stopReason });
    } catch (e) {
      writeEvent({ type: 'error', message: (e as Error).message });
    } finally {
      clearInterval(pump);
      if (!raw.writableEnded) raw.end();
    }
  });

  app.post('/api/agent/steer', async (req, reply) => {
    const body = (req.body ?? {}) as { sessionId?: string; message?: string };
    if (!body.sessionId || !body.message?.trim()) return reply.code(400).send({ error: 'Missing sessionId or message' });
    const run = activeRuns.get(body.sessionId);
    if (!run) return reply.code(404).send({ error: 'No active run for this session' });
    run.steerQueue.push(body.message.trim());
    return { ok: true, queued: run.steerQueue.length };
  });

  app.post('/api/agent/stop', async (req, reply) => {
    const body = (req.body ?? {}) as { sessionId?: string };
    if (!body.sessionId) return reply.code(400).send({ error: 'Missing sessionId' });
    const run = activeRuns.get(body.sessionId);
    if (!run) return { ok: true, stopped: false, note: 'Run already finished or not active' };
    run.abort.abort();
    return { ok: true, stopped: true };
  });

  app.get('/api/agent/session/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const active = activeRuns.get(id);
    if (active) return { sessionId: id, active: true, events: active.events, steerQueue: active.steerQueue };
    const proposal = completedRuns.get(id);
    if (proposal) return { sessionId: id, active: false, proposal };
    return reply.code(404).send({ error: 'Session not found' });
  });

  app.get('/api/agent/skills', async () => {
    const { SKILLS } = await import('@breadbox/agent-sdk');
    return {
      skills: Object.values(SKILLS).map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        tools: s.tools,
        verificationContract: s.verificationContract,
        requiresVerifiedEmail: !!s.requiresVerifiedEmail,
      })),
    };
  });

  return { activeRuns };
}
