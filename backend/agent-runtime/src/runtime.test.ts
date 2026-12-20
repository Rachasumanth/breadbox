import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTemplate } from '@breadbox/projects';
import { LocalFallbackProvider, SequentialProvider, type ModelProvider, type ModelRequest, type ModelResponse } from '@breadbox/agent-sdk';
import { FallbackModelProvider, parseRunLimits, registerAgentRuntime, resolveAgentModels, resolveAgentProvider } from './index.js';
import { registerAgentCommandRoutes } from './commands.js';

type TestUser = { id: string; email: string | null; verifiedEmail: boolean };

function makeApp(
  resolveProvider?: (env: NodeJS.ProcessEnv, requested?: string) => ModelProvider,
  extraEnv?: Record<string, string>,
) {
  const users: Record<string, TestUser> = {
    guest1: { id: 'guest_1', email: null, verifiedEmail: false },
    guest2: { id: 'guest_2', email: null, verifiedEmail: false },
    guest3: { id: 'guest_3', email: null, verifiedEmail: false },
    verified1: { id: 'user_1', email: 'verified@example.com', verifiedEmail: true },
  };
  const app = Fastify();
  registerAgentRuntime(app, {
    env: { AGENT_PROVIDER: 'local', ...(extraEnv ?? {}) } as NodeJS.ProcessEnv,
    getUser: (req: any) => users[String(req.headers['x-user'] ?? '')] ?? null,
    ...(resolveProvider ? { resolveProvider } : {}),
  });
  return app;
}

function weatherDoc() {
  const doc = getTemplate('weather-station');
  if (!doc) throw new Error('missing template');
  return structuredClone(doc);
}

describe('agent runtime — Arena AI fallback chain', () => {
  async function stub(status: number, body: unknown): Promise<{ server: http.Server; url: string; captured: Array<{ auth?: string; body: any }> }> {
    const captured: Array<{ auth?: string; body: any }> = [];
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        let parsed: any = null;
        try {
          parsed = raw ? JSON.parse(raw) : null;
        } catch {
          parsed = null;
        }
        captured.push({ auth: req.headers.authorization, body: parsed });
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    return { server, url: `http://127.0.0.1:${addr.port}`, captured };
  }

  const OK = {
    choices: [{ message: { content: 'arena-ok' }, finish_reason: 'stop' }],
    model: 'deepseek-v4p1-flash-1214',
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost: 0 },
  };
  const REQ: ModelRequest = { model: 'deepseek-v4p1-flash-1214', messages: [{ role: 'user', content: 'hi' }], tools: [] };

  it('auto mode falls back Fireworks → Arena (per key) → local', async () => {
    const fireworks = await stub(401, { error: 'fireworks down' });
    const arena = await stub(200, OK);
    try {
      const env: NodeJS.ProcessEnv = {
        FIREWORKS_API_KEY: 'fw_test',
        FIREWORKS_BASE_URL: fireworks.url,
        FIREWORKS_MODEL: 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
        ARENA_API_KEY: 'sk-arena-1',
        ARENA_API_KEY_2: 'sk-arena-2',
        ARENA_BASE_URL: arena.url,
        ARENA_MODEL: 'deepseek-v4p1-flash-1214',
      };
      const provider = resolveAgentProvider(env);
      expect(provider).toBeInstanceOf(FallbackModelProvider);
      const res = await provider.complete(REQ);
      expect(res.content).toBe('arena-ok');
      expect((provider as FallbackModelProvider).lastProviderUsed).toBe('primary');
      expect((provider as FallbackModelProvider).lastPrimaryName).toBe('arena');
      expect(fireworks.captured[0].auth).toBe('Bearer fw_test');
      expect(arena.captured[0].auth).toBe('Bearer sk-arena-1');
      expect(arena.captured[0].body.model).toBe('deepseek-v4p1-flash-1214');
    } finally {
      await new Promise<void>((resolve) => fireworks.server.close(() => resolve()));
      await new Promise<void>((resolve) => arena.server.close(() => resolve()));
    }
  });

  it('explicit arena mode rotates Arena keys and falls back to local when no keys exist', async () => {
    const arena = await stub(200, OK);
    try {
      const provider = resolveAgentProvider({ ARENA_API_KEY: 'sk-arena-1', ARENA_BASE_URL: arena.url } as NodeJS.ProcessEnv, 'arena');
      expect(provider).toBeInstanceOf(SequentialProvider);
      const res = await provider.complete(REQ);
      expect(res.content).toBe('arena-ok');
      expect(arena.captured[0].auth).toBe('Bearer sk-arena-1');

      expect(resolveAgentProvider({} as NodeJS.ProcessEnv, 'arena')).toBeInstanceOf(LocalFallbackProvider);
      expect(resolveAgentProvider({} as NodeJS.ProcessEnv, 'auto')).toBeInstanceOf(LocalFallbackProvider);
    } finally {
      await new Promise<void>((resolve) => arena.server.close(() => resolve()));
    }
  });

  it('health reports Arena configuration and the fallback chain', async () => {
    const app = Fastify();
    registerAgentRuntime(app, {
      env: {
        AGENT_PROVIDER: 'local',
        FIREWORKS_API_KEY: 'fw_test',
        FIREWORKS_MODEL: 'configured-fireworks-model',
        FIREWORKS_MODEL_FRONTIER: 'configured-frontier-model',
        ARENA_API_KEY: 'sk-arena-1',
        ARENA_API_KEY_2: 'sk-arena-2',
        ARENA_MODEL: 'configured-arena-model',
      } as NodeJS.ProcessEnv,
      getUser: () => ({ id: 'guest_1', email: null, verifiedEmail: false }),
    });
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/agent/health' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.arenaConfigured).toBe(true);
      expect(body.arenaKeys).toBe(2);
      expect(body.arenaModel).toBe('configured-arena-model');
      expect(body.model).toBe('configured-fireworks-model');
      expect(body.modelFrontier).toBe('configured-frontier-model');
      expect(body.fallbackChain).toEqual(['fireworks', 'arena ×2', 'local']);
      expect(body.budgets.verified).toEqual({ maxTurns: 100, maxTotalTokens: 4_000_000, maxCostUsd: 5 });
      expect(body.budgets.guest).toEqual({ maxTurns: 60, maxTotalTokens: 2_000_000, maxCostUsd: 1 });
    } finally {
      await app.close();
    }
  });

  it('requires model IDs from environment configuration instead of inventing a Fireworks default', () => {
    expect(resolveAgentProvider({ FIREWORKS_API_KEY: 'fw_test' } as NodeJS.ProcessEnv, 'fireworks')).toBeInstanceOf(LocalFallbackProvider);
  });

  it('resolves dynamic model tiers and request timeout from env', () => {
    const models = resolveAgentModels({
      FIREWORKS_MODEL: 'custom-main-model',
      FIREWORKS_MODEL_FRONTIER: 'custom-frontier-model',
      FIREWORKS_MODEL_VISION: 'custom-vision-model',
      ARENA_MODEL: 'custom-arena-model',
      ARENA_MODEL_REASONING: 'custom-arena-reasoning',
      ARENA_MODEL_VISION: 'custom-arena-vision',
      AGENT_REQUEST_TIMEOUT_MS: '45000',
    } as NodeJS.ProcessEnv);
    expect(models).toEqual({
      fireworksModel: 'custom-main-model',
      fireworksReasoningModel: 'custom-frontier-model',
      fireworksVisionModel: 'custom-vision-model',
      arenaModel: 'custom-arena-model',
      arenaReasoningModel: 'custom-arena-reasoning',
      arenaVisionModel: 'custom-arena-vision',
      requestTimeoutMs: 45_000,
    });
  });

  it('health exposes dynamic vision models and request timeout', async () => {
    const app = Fastify();
    registerAgentRuntime(app, {
      env: {
        AGENT_PROVIDER: 'local',
        FIREWORKS_API_KEY: 'fw_test',
        FIREWORKS_MODEL: 'fw-main',
        FIREWORKS_MODEL_VISION: 'fw-vision',
        ARENA_API_KEY: 'sk-arena-1',
        ARENA_MODEL: 'arena-main',
        ARENA_MODEL_REASONING: 'arena-reason',
        ARENA_MODEL_VISION: 'arena-vision',
        AGENT_REQUEST_TIMEOUT_MS: '30000',
      } as NodeJS.ProcessEnv,
      getUser: () => ({ id: 'guest_1', email: null, verifiedEmail: false }),
    });
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/agent/health' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.modelVision).toBe('fw-vision');
      expect(body.arenaModelReasoning).toBe('arena-reason');
      expect(body.arenaModelVision).toBe('arena-vision');
      expect(body.requestTimeoutMs).toBe(30_000);
    } finally {
      await app.close();
    }
  });
});

describe('agent runtime security & session ownership', () => {
  it('restores finite configurable turn/token/cost budgets with tighter guest ceilings', () => {
    expect(parseRunLimits({})).toEqual({ maxTurns: 100, maxTotalTokens: 4_000_000, maxCostUsd: 5 });
    expect(parseRunLimits({}, { guest: true })).toEqual({ maxTurns: 60, maxTotalTokens: 2_000_000, maxCostUsd: 1 });
    // Invalid, non-positive, and non-finite values cannot select unlimited execution.
    for (const value of [0, null, -3, Number.POSITIVE_INFINITY, Number.NaN, 'not-a-number']) {
      const limits = parseRunLimits({ maxTurns: value, maxTotalTokens: value, maxCostUsd: value });
      expect(limits).toEqual({ maxTurns: 100, maxTotalTokens: 4_000_000, maxCostUsd: 5 });
      expect(Object.values(limits).every(Number.isFinite)).toBe(true);
    }
    // Clients may lower a budget, but cannot raise the server/role ceiling.
    expect(parseRunLimits({ maxTurns: 4, maxTotalTokens: 1_000, maxCostUsd: 0.25 }, { guest: true })).toEqual({
      maxTurns: 4,
      maxTotalTokens: 1_000,
      maxCostUsd: 0.25,
    });
    expect(parseRunLimits({ maxTurns: 200, maxTotalTokens: 1e9, maxCostUsd: 25 }, { guest: true })).toEqual({
      maxTurns: 60,
      maxTotalTokens: 2_000_000,
      maxCostUsd: 1,
    });
    const env = {
      AGENT_MAX_TURNS: '64',
      AGENT_MAX_TOTAL_TOKENS: '400000',
      AGENT_MAX_COST_USD: '6',
      AGENT_GUEST_MAX_TURNS: '3',
      AGENT_GUEST_MAX_TOTAL_TOKENS: '20000',
      AGENT_GUEST_MAX_COST_USD: '0.1',
    } as NodeJS.ProcessEnv;
    expect(parseRunLimits({}, { env })).toEqual({ maxTurns: 64, maxTotalTokens: 400_000, maxCostUsd: 6 });
    expect(parseRunLimits({ maxTurns: 20 }, { env, guest: true })).toEqual({ maxTurns: 3, maxTotalTokens: 20_000, maxCostUsd: 0.1 });
    // Fractional integer budgets must never floor to 0 (which would skip the run entirely).
    expect(parseRunLimits({ maxTurns: 0.5, maxTotalTokens: 0.5 })).toMatchObject({ maxTurns: 1, maxTotalTokens: 1 });
  });

  it('blocks anonymous guests from every server-wide skill mutation', async () => {
    const app = makeApp();
    await app.ready();
    try {
      const install = await app.inject({
        method: 'POST',
        url: '/api/agent/skills/install',
        payload: { url: 'https://raw.githubusercontent.com/o/r/main/s.md' },
      });
      expect(install.statusCode).toBe(401);
      const remove = await app.inject({ method: 'DELETE', url: '/api/agent/skills/installed/foo' });
      expect(remove.statusCode).toBe(401);

      for (const request of [
        { method: 'POST' as const, url: '/api/agent/skills/install', payload: { url: 'https://raw.githubusercontent.com/o/r/main/s.md' } },
        { method: 'POST' as const, url: '/api/agent/skills/custom', payload: { content: '{}' } },
        { method: 'DELETE' as const, url: '/api/agent/skills/installed/foo' },
        { method: 'DELETE' as const, url: '/api/agent/skills/foo' },
      ]) {
        const response = await app.inject({ ...request, headers: { 'x-user': 'guest1' } });
        expect(response.statusCode).toBe(403);
        expect(response.json().code).toBe('EMAIL_VERIFIED_REQUIRED');
      }
    } finally {
      await app.close();
    }
  });

  it('preserves custom skill create/delete for verified users', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'breadbox-agent-skills-'));
    const app = Fastify();
    registerAgentCommandRoutes(app, {
      dataDir,
      getUser: () => ({ id: 'user_1', email: 'verified@example.com', verifiedEmail: true, isAnonymous: false }),
    });
    await app.ready();
    const id = `verified-custom-${Date.now()}`;
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/agent/skills/custom',
        payload: {
          id,
          format: 'json',
          content: JSON.stringify({
            id,
            name: 'Verified custom test skill',
            description: 'Regression test for verified skill management',
            playbook: 'Inspect the project and report findings.',
            tools: ['get_project_summary'],
          }),
        },
      });
      expect(created.statusCode).toBe(200);
      expect(created.json().skill.id).toBe(id);
      const removed = await app.inject({ method: 'DELETE', url: `/api/agent/skills/installed/${id}` });
      expect(removed.statusCode).toBe(200);
      expect(removed.json().removed).toBe(id);
    } finally {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('enforces the cumulative token budget even when the model keeps requesting tools', async () => {
    let calls = 0;
    const scripted: ModelProvider = {
      name: 'scripted',
      async complete(): Promise<ModelResponse> {
        calls++;
        return {
          model: 'scripted',
          content: '',
          finishReason: 'tool_calls',
          toolCalls: [{ id: `token_${calls}`, type: 'function', function: { name: 'get_project_summary', arguments: '{}' } }],
          usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30, costUsd: 0 },
        };
      },
    };
    const app = makeApp(() => scripted);
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'verified1' },
        payload: {
          prompt: 'inspect repeatedly',
          snapshot: { doc: weatherDoc() },
          stream: false,
          maxTurns: 10,
          maxTotalTokens: 50,
          sessionId: 'sess_token_budget',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().proposal.stopReason).toBe('token_budget');
      expect(res.json().proposal.usage.totalTokens).toBe(60);
      expect(res.json().events.some((event: any) => event.type === 'guard' && event.kind === 'budget' && /50/.test(event.message))).toBe(true);
      expect(calls).toBe(2);
    } finally {
      await app.close();
    }
  }, 20_000);

  it('does not abort default runs on high cumulative cached token volume when cost and turns are within budget', async () => {
    let calls = 0;
    const scripted: ModelProvider = {
      name: 'scripted',
      async complete(): Promise<ModelResponse> {
        calls++;
        if (calls === 1) {
          return {
            model: 'scripted',
            content: 'Inspecting project.',
            finishReason: 'tool_calls',
            toolCalls: [{ id: 'tok_high_1', type: 'function', function: { name: 'get_project_summary', arguments: '{}' } }],
            usage: { promptTokens: 2_400_000, completionTokens: 100_000, totalTokens: 2_500_000, costUsd: 0.05 },
          };
        }
        return {
          model: 'scripted',
          content: 'All done cleanly.',
          finishReason: 'stop',
          toolCalls: [],
          usage: { promptTokens: 2_400_000, completionTokens: 100_000, totalTokens: 2_500_000, costUsd: 0.05 },
        };
      },
    };
    const app = makeApp(() => scripted);
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'guest1' },
        payload: {
          prompt: 'inspect and summarize',
          mode: 'guide',
          snapshot: { doc: weatherDoc() },
          stream: false,
          sessionId: 'sess_no_default_token_kill',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().proposal.stopReason).toBe('completed');
      expect(res.json().proposal.usage.totalTokens).toBe(5_000_000);
      expect(res.json().events.some((event: any) => event.type === 'guard' && /max total tokens/i.test(event.message))).toBe(false);
    } finally {
      await app.close();
    }
  }, 20_000);

  it('preserves already-passed verifier results when an explicit token cap triggers on the final wrap-up turn', async () => {
    let calls = 0;
    const scripted: ModelProvider = {
      name: 'scripted',
      async complete(): Promise<ModelResponse> {
        calls++;
        if (calls === 1) {
          return {
            model: 'scripted',
            content: 'Running verifiers.',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'ver_1',
                type: 'function',
                function: { name: 'run_verifiers', arguments: JSON.stringify({ checks: ['mechanical', 'cad', 'erc', 'compile', 'sim'] }) },
              },
            ],
            usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120, costUsd: 0 },
          };
        }
        return {
          model: 'scripted',
          content: 'Summary',
          finishReason: 'stop',
          toolCalls: [],
          usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 },
        };
      },
    };
    const app = makeApp(() => scripted);
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'verified1' },
        payload: {
          prompt: 'check project',
          mode: 'cobuild',
          snapshot: { doc: weatherDoc() },
          stream: false,
          maxTotalTokens: 100,
          sessionId: 'sess_preserve_verified_on_cap',
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.proposal.stopReason).toBe('token_budget');
      expect(calls).toBe(1);
      expect(body.proposal.verifiers.results.length).toBeGreaterThan(0);
      expect(body.proposal.verifiers.errors.some((e: string) => /Token budget reached before final verification/i.test(e))).toBe(false);
    } finally {
      await app.close();
    }
  }, 20_000);

  it('preserves pass:true when a model wrap-up call fails right after all required verifiers passed', async () => {
    const { runBreadboxAgent } = await import('@breadbox/agent-sdk');
    const { catalog } = await import('@breadbox/catalog');
    let calls = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete(): Promise<ModelResponse> {
        calls++;
        if (calls === 1) {
          return {
            model: 'scripted',
            content: 'Running required verifiers.',
            finishReason: 'tool_calls',
            toolCalls: [{ id: 'v_ok', type: 'function', function: { name: 'run_verifiers', arguments: JSON.stringify({ checks: ['mechanical', 'cad', 'erc'] }) } }],
            usage: { promptTokens: 50, completionTokens: 20, totalTokens: 70, costUsd: 0 },
          };
        }
        throw new Error('Agent token budget exhausted.');
      },
    };
    const proposal = await runBreadboxAgent({
      prompt: 'check mechanical and erc',
      snapshot: { doc: weatherDoc() },
      catalog,
      mode: 'cobuild',
      provider,
      skipVerifiers: ['compile', 'sim'],
    });
    expect(proposal.stopReason).toBe('error');
    expect(proposal.verifiers.pass).toBe(true);
    expect(proposal.verifiers.errors).toEqual([]);
  }, 20_000);

  it('applies a shared per-IP concurrency cap across churned guest identities', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = 0;
    let bothStarted!: () => void;
    const bothStartedPromise = new Promise<void>((resolve) => {
      bothStarted = resolve;
    });
    const blockingProvider: ModelProvider = {
      name: 'blocking',
      async complete(): Promise<ModelResponse> {
        started++;
        if (started === 2) bothStarted();
        await gate;
        return {
          model: 'blocking',
          content: 'Done.',
          finishReason: 'stop',
          toolCalls: [],
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, costUsd: 0 },
        };
      },
    };
    const app = makeApp(() => blockingProvider);
    await app.ready();
    const run = (user: string, sessionId: string) =>
      app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': user },
        payload: { prompt: 'wait', snapshot: { doc: weatherDoc() }, stream: false, sessionId },
      });
    try {
      const first = run('guest1', 'sess_guest_ip_1');
      const second = run('guest2', 'sess_guest_ip_2');
      // light-my-request dispatches lazily when a then handler is attached.
      void first.then(() => {});
      void second.then(() => {});
      await bothStartedPromise;
      const thirdPromise = run('guest3', 'sess_guest_ip_3');
      void thirdPromise.then(() => {});
      await new Promise<void>((resolve) => setImmediate(resolve));
      release();
      const third = await thirdPromise;
      expect(third.statusCode).toBe(429);
      expect(third.json().code).toBe('TOO_MANY_ACTIVE_RUNS');
      const [firstResponse, secondResponse] = await Promise.all([first, second]);
      expect(firstResponse.statusCode).toBe(200);
      expect(secondResponse.statusCode).toBe(200);
    } finally {
      release();
      await app.close();
    }
  }, 20_000);

  it('rejects runs without a session (401)', async () => {
    const app = makeApp();
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        payload: { prompt: 'what is this?', snapshot: { doc: weatherDoc() }, provider: 'local', stream: false },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe('AUTH_REQUIRED');
    } finally {
      await app.close();
    }
  }, 20_000);

  it('ignores body.user spoofing: guest still gets EMAIL_VERIFIED_REQUIRED for RL tools', async () => {
    const app = makeApp();
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'guest1' },
        payload: {
          prompt: 'Train an RL policy and export policy_weights.h',
          snapshot: { doc: weatherDoc() },
          provider: 'local',
          stream: false,
          maxTurns: 12,
          sessionId: 'sess_spoof_1',
          // Attempted privilege escalation — must be ignored by the server.
          user: { id: 'evil', email: 'evil@example.com', verifiedEmail: true },
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      const rlCalls = (body.proposal.toolCalls as any[]).filter((t) => t.name === 'submit_rl_job');
      expect(rlCalls.length).toBeGreaterThan(0);
      expect(rlCalls.every((t) => !t.ok && t.errorCode === 'EMAIL_VERIFIED_REQUIRED')).toBe(true);
      expect(body.proposal.provider).toBe('local-fallback');
    } finally {
      await app.close();
    }
  }, 30_000);

  it('binds sessions to their owner: another user cannot read events/proposal or steer/stop', async () => {
    const app = makeApp();
    await app.ready();
    try {
      const run = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'guest1' },
        payload: {
          prompt: 'what is in this project?',
          snapshot: { doc: weatherDoc() },
          provider: 'local',
          stream: false,
          sessionId: 'sess_owned_1',
          maxTurns: 6,
        },
      });
      expect(run.statusCode).toBe(200);

      const mine = await app.inject({ method: 'GET', url: '/api/agent/session/sess_owned_1', headers: { 'x-user': 'guest1' } });
      expect(mine.statusCode).toBe(200);
      expect(mine.json().active).toBe(false);

      const other = await app.inject({ method: 'GET', url: '/api/agent/session/sess_owned_1', headers: { 'x-user': 'guest2' } });
      expect(other.statusCode).toBe(403);

      const steerOther = await app.inject({
        method: 'POST',
        url: '/api/agent/steer',
        headers: { 'x-user': 'guest2' },
        payload: { sessionId: 'sess_owned_1', message: 'hijack' },
      });
      expect([403, 404]).toContain(steerOther.statusCode);

      const noSession = await app.inject({ method: 'GET', url: '/api/agent/session/sess_owned_1' });
      expect(noSession.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  }, 30_000);

  it('streams SSE events past the 400-event polling cap and still delivers proposal + done', async () => {
    let turn = 0;
    const scripted: ModelProvider = {
      name: 'scripted',
      async complete(req: ModelRequest): Promise<ModelResponse> {
        turn++;
        const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 };
        if (turn === 1) {
          // Streaming deltas push the run well past the 400-event capped polling log.
          for (let i = 0; i < 460; i++) req.onDelta?.('x');
          return {
            model: 'scripted',
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [{ id: 'c1', type: 'function', function: { name: 'get_project_summary', arguments: '{}' } }],
            usage,
          };
        }
        return { model: 'scripted', content: 'All done.', finishReason: 'stop', toolCalls: [], usage };
      },
    };
    const app = makeApp(() => scripted);
    await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const address = app.server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-user': 'guest1' },
        body: JSON.stringify({
          prompt: 'what is in this project?',
          snapshot: { doc: weatherDoc() },
          provider: 'local',
          sessionId: 'sess_many_events',
          stream: true,
          maxTurns: 4,
        }),
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      const deltaCount = (text.match(/^event: assistant_delta$/gm) ?? []).length;
      expect(deltaCount).toBe(460);
      expect(text).toMatch(/^event: tool_call$/m);
      expect(text).toMatch(/^event: tool_result$/m);
      expect(text).toMatch(/^event: proposal$/m);
      expect(text).toMatch(/^event: done$/m);
    } finally {
      await app.close();
    }
  }, 30_000);

  it('streams live shadow snapshots over SSE so views can sync while the agent runs', async () => {
    let turn = 0;
    const scripted: ModelProvider = {
      name: 'scripted',
      async complete(): Promise<ModelResponse> {
        turn++;
        const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 };
        if (turn === 1) {
          return {
            model: 'scripted',
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'c1',
                type: 'function',
                function: { name: 'place_component', arguments: JSON.stringify({ partId: 'led-5mm', id: 'sse-led', position: [1, 2, 3] }) },
              },
            ],
            usage,
          };
        }
        return { model: 'scripted', content: 'Done.', finishReason: 'stop', toolCalls: [], usage };
      },
    };
    const app = makeApp(() => scripted);
    await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const address = app.server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-user': 'guest1' },
        body: JSON.stringify({ prompt: 'add an led', snapshot: { doc: weatherDoc() }, provider: 'local', sessionId: 'sess_live_shadow', stream: true, maxTurns: 4 }),
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toMatch(/^event: shadow$/m);
      const frame = text.split('\n\n').find((f) => f.startsWith('event: shadow'));
      const dataLine = frame?.split('\n').find((l) => l.startsWith('data:'));
      const data = JSON.parse(dataLine!.slice(5));
      expect(data.snapshot.doc.components['sse-led']).toBeDefined();
      // Live snapshots arrive before the finalized proposal.
      expect(text.indexOf('event: shadow')).toBeLessThan(text.indexOf('event: proposal'));
    } finally {
      await app.close();
    }
  }, 30_000);

  it('FallbackModelProvider never falls back to the local provider when the run is aborted', async () => {
    const primary: ModelProvider = {
      name: 'primary',
      async complete(req: ModelRequest): Promise<ModelResponse> {
        await new Promise((resolve) => setTimeout(resolve, 10));
        if (req.signal?.aborted) {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          throw err;
        }
        return { model: 'primary', content: 'ok', finishReason: 'stop', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, costUsd: 0 } };
      },
    };
    const provider = new FallbackModelProvider(primary);
    const ac = new AbortController();
    const pending = provider.complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }], tools: [], signal: ac.signal });
    ac.abort();
    await expect(pending).rejects.toThrow(/abort/i);
    expect(provider.lastProviderUsed).toBe('none');
  });

  it('rejects invalid requests and clamps history (keeps only valid last entries)', async () => {
    const app = makeApp();
    await app.ready();
    try {
      const missing = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'guest1' },
        payload: { prompt: 'hi', provider: 'local', stream: false },
      });
      expect(missing.statusCode).toBe(400);

      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'guest1' },
        payload: {
          prompt: 'what changed?',
          snapshot: { doc: weatherDoc() },
          provider: 'local',
          stream: false,
          maxTurns: 4,
          history: [
            { role: 'user', content: 'previous question' },
            { role: 'assistant', content: 'previous answer' },
            { role: 'system', content: 'ignored' },
            { role: 'user', content: '' },
          ],
        },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  }, 20_000);
});

describe('agent runtime regression fixes (#9, #27)', () => {
  it('FallbackModelProvider does NOT silently swallow HTTP 400 schema errors into LocalFallbackProvider', async () => {
    const primary: ModelProvider = {
      name: 'fireworks',
      async complete(): Promise<ModelResponse> {
        throw new Error('fireworks API error 400: invalid tool schema for build_cad_model');
      },
    };
    const provider = new FallbackModelProvider(primary);
    let fallbackCalled = false;
    provider.onFallback = () => {
      fallbackCalled = true;
    };
    await expect(
      provider.complete({ model: 'm', messages: [{ role: 'user', content: 'create CAD' }], tools: [] }),
    ).rejects.toThrow(/400/);
    expect(fallbackCalled).toBe(false);
    expect(provider.lastProviderUsed).toBe('none');
  });

  it('FallbackModelProvider emits a visible SSE guard warning when falling back on remote outage', async () => {
    const failingPrimary: ModelProvider = {
      name: 'fireworks',
      async complete(): Promise<ModelResponse> {
        throw new Error('fireworks API error 503: upstream unavailable');
      },
    };
    const app = makeApp(() => new FallbackModelProvider(failingPrimary));
    await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const address = app.server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-user': 'guest1' },
        body: JSON.stringify({
          prompt: 'what is in this project?',
          snapshot: { doc: weatherDoc() },
          sessionId: 'sess_fallback_warn',
          stream: true,
          maxTurns: 4,
        }),
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toMatch(/Falling back to offline LocalFallbackProvider/);
      expect(text).toMatch(/503/);
    } finally {
      await app.close();
    }
  }, 20_000);

  it('/swarm honors an explicit maxTurns < 32 instead of overriding to 32', async () => {
    let calls = 0;
    const scripted: ModelProvider = {
      name: 'scripted',
      async complete(): Promise<ModelResponse> {
        calls++;
        return {
          model: 'scripted',
          content: '',
          finishReason: 'tool_calls',
          toolCalls: [{ id: `c_${calls}`, type: 'function', function: { name: 'get_project_summary', arguments: '{}' } }],
          usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 },
        };
      },
    };
    const app = makeApp(() => scripted);
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'guest1' },
        payload: {
          prompt: '/swarm inspect project repeatedly',
          snapshot: { doc: weatherDoc() },
          stream: false,
          maxTurns: 3,
          sessionId: 'sess_swarm_cap',
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.proposal.turns).toBe(3);
      expect(body.proposal.stopReason).toBe('max_turns');
    } finally {
      await app.close();
    }
  }, 20_000);

  it('POST /api/agent/screenshot validates dataUrl before deleting pendingScreenshots', async () => {
    let shotResolve: ((res: any) => void) | undefined;
    const app = Fastify();
    const { activeRuns } = registerAgentRuntime(app, {
      env: { AGENT_PROVIDER: 'local' } as NodeJS.ProcessEnv,
      getUser: () => ({ id: 'guest_1', email: null, verifiedEmail: false }),
    });
    await app.ready();
    try {
      const timer = setTimeout(() => {}, 10_000);
      const shotPromise = new Promise((resolve) => {
        shotResolve = resolve;
      });
      activeRuns.set('sess_shot_1', {
        sessionId: 'sess_shot_1',
        ownerId: 'guest_1',
        abort: new AbortController(),
        steerQueue: [],
        pendingScreenshots: new Map([
          ['req_1', { timer, resolve: (r) => shotResolve?.(r) }],
        ]),
        startedAt: Date.now(),
        events: [],
        streamLog: [],
        seq: 0,
        subscribers: new Set(),
        finished: false,
        proposalEmitted: false,
        doneEmitted: false,
        completion: Promise.resolve(),
      });

      // Invalid dataUrl returns 400 and MUST keep pendingScreenshots intact.
      const bad = await app.inject({
        method: 'POST',
        url: '/api/agent/screenshot',
        payload: { sessionId: 'sess_shot_1', requestId: 'req_1', dataUrl: 'not-an-image' },
      });
      expect(bad.statusCode).toBe(400);
      expect(activeRuns.get('sess_shot_1')?.pendingScreenshots.has('req_1')).toBe(true);

      // Valid retry succeeds and consumes the pending request.
      const good = await app.inject({
        method: 'POST',
        url: '/api/agent/screenshot',
        payload: { sessionId: 'sess_shot_1', requestId: 'req_1', dataUrl: 'data:image/jpeg;base64,AA==', view: 'wire' },
      });
      expect(good.statusCode).toBe(200);
      expect(activeRuns.get('sess_shot_1')?.pendingScreenshots.has('req_1')).toBe(false);
      await expect(shotPromise).resolves.toEqual({ ok: true, dataUrl: 'data:image/jpeg;base64,AA==', view: 'wire' });
      clearTimeout(timer);
    } finally {
      await app.close();
    }
  });
});


function parseSseFrames(text: string): Array<{ id?: number; event: string; data: any }> {
  return text
    .split('\n\n')
    .filter((frame) => frame.trim().length > 0)
    .map((frame) => {
      const lines = frame.split('\n');
      const idLine = lines.find((l) => l.startsWith('id:'));
      const eventLine = lines.find((l) => l.startsWith('event:'));
      const dataText = lines
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('\n');
      let data: any = null;
      try {
        data = dataText ? JSON.parse(dataText) : null;
      } catch {
        data = dataText;
      }
      return {
        id: idLine ? Number(idLine.slice(3).trim()) : undefined,
        event: eventLine ? eventLine.slice(6).trim() : '',
        data,
      };
    });
}

async function readSseUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder,
  state: { buffer: string },
  predicate: (frame: { id?: number; event: string; data: any }) => boolean,
): Promise<{ frame: { id?: number; event: string; data: any }; frames: Array<{ id?: number; event: string; data: any }> }> {
  const frames: Array<{ id?: number; event: string; data: any }> = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    state.buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = state.buffer.indexOf('\n\n')) >= 0) {
      const raw = state.buffer.slice(0, idx);
      state.buffer = state.buffer.slice(idx + 2);
      const parsed = parseSseFrames(`${raw}\n\n`)[0];
      if (!parsed) continue;
      frames.push(parsed);
      if (predicate(parsed)) return { frame: parsed, frames };
    }
  }
  throw new Error('stream ended before the expected SSE frame arrived');
}

describe('agent runtime — resumable SSE streams', () => {
  it('keeps a run alive across a dropped stream and resumes from the last event id', async () => {
    let turn = 0;
    let releaseTurn2!: () => void;
    const turn2Gate = new Promise<void>((resolve) => {
      releaseTurn2 = resolve;
    });
    const scripted: ModelProvider = {
      name: 'scripted',
      async complete(): Promise<ModelResponse> {
        turn++;
        const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 };
        if (turn === 1) {
          return {
            model: 'scripted',
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [{ id: 'c1', type: 'function', function: { name: 'get_project_summary', arguments: '{}' } }],
            usage,
          };
        }
        await turn2Gate;
        return { model: 'scripted', content: 'Resumed and finished.', finishReason: 'stop', toolCalls: [], usage };
      },
    };
    const app = makeApp(() => scripted);
    await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const address = app.server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const abort = new AbortController();
      const res = await fetch(`http://127.0.0.1:${port}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-user': 'guest1' },
        body: JSON.stringify({
          prompt: 'add an led',
          snapshot: { doc: weatherDoc() },
          provider: 'local',
          sessionId: 'sess_resume_live',
          stream: true,
          maxTurns: 4,
        }),
        signal: abort.signal,
      });
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      const state = { buffer: '' };
      const first = await readSseUntil(reader, decoder, state, (frame) => frame.event === 'tool_result');
      const lastSeq = first.frame.id!;
      expect(lastSeq).toBeGreaterThan(0);

      // Drop the browser-side connection while turn 2 is still running.
      abort.abort();
      try {
        await reader.cancel();
      } catch {
        /* socket already aborted */
      }

      // The server must not abort the run immediately on disconnect.
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      const status = await app.inject({
        method: 'GET',
        url: '/api/agent/session/sess_resume_live',
        headers: { 'x-user': 'guest1' },
      });
      expect(status.statusCode).toBe(200);
      expect(status.json().active).toBe(true);

      // Reconnect with the last SSE id we saw; only newer events may be replayed.
      const resumed = await fetch(`http://127.0.0.1:${port}/api/agent/stream/sess_resume_live?after=${lastSeq}`, {
        headers: { Accept: 'text/event-stream', 'x-user': 'guest1' },
      });
      expect(resumed.status).toBe(200);
      releaseTurn2();
      const resumedFrames = parseSseFrames(await resumed.text());
      expect(resumedFrames.length).toBeGreaterThan(0);
      expect(resumedFrames.every((frame) => (frame.id ?? 0) > lastSeq)).toBe(true);
      expect(resumedFrames.some((frame) => frame.event === 'proposal')).toBe(true);
      expect(resumedFrames.some((frame) => frame.event === 'done')).toBe(true);
      const proposalFrame = resumedFrames.find((frame) => frame.event === 'proposal')!;
      expect(proposalFrame.data.proposal.stopReason).toBe('completed');
    } finally {
      releaseTurn2();
      await app.close();
    }
  }, 30_000);

  it('aborts an abandoned run once the disconnect grace window expires', async () => {
    let turn = 0;
    let resolveAborted!: () => void;
    const aborted = new Promise<void>((resolve) => {
      resolveAborted = resolve;
    });
    const scripted: ModelProvider = {
      name: 'scripted',
      async complete(req: ModelRequest): Promise<ModelResponse> {
        turn++;
        const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 };
        if (turn === 1) {
          return {
            model: 'scripted',
            content: '',
            finishReason: 'tool_calls',
            toolCalls: [{ id: 'c1', type: 'function', function: { name: 'get_project_summary', arguments: '{}' } }],
            usage,
          };
        }
        return new Promise<ModelResponse>((_, reject) => {
          const onAbort = () => {
            resolveAborted();
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          };
          if (req.signal?.aborted) {
            onAbort();
            return;
          }
          req.signal?.addEventListener('abort', onAbort, { once: true });
        });
      },
    };
    const app = makeApp(() => scripted, { AGENT_DISCONNECT_GRACE_MS: '80' });
    await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const address = app.server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const abort = new AbortController();
      const res = await fetch(`http://127.0.0.1:${port}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'x-user': 'guest1' },
        body: JSON.stringify({
          prompt: 'add an led',
          snapshot: { doc: weatherDoc() },
          provider: 'local',
          sessionId: 'sess_disconnect_abort',
          stream: true,
          maxTurns: 4,
        }),
        signal: abort.signal,
      });
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      const state = { buffer: '' };
      await readSseUntil(reader, decoder, state, (frame) => frame.event === 'tool_result');

      abort.abort();
      try {
        await reader.cancel();
      } catch {
        /* socket already aborted */
      }

      await Promise.race([
        aborted,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('run was not aborted after the disconnect grace window')), 3_000),
        ),
      ]);
    } finally {
      await app.close();
    }
  }, 20_000);

  it('replays a completed run over /api/agent/stream/:id and enforces ownership', async () => {
    const app = makeApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const address = app.server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const run = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        headers: { 'x-user': 'guest1' },
        payload: {
          prompt: 'what is in this project?',
          snapshot: { doc: weatherDoc() },
          provider: 'local',
          stream: false,
          sessionId: 'sess_completed_replay',
          maxTurns: 6,
        },
      });
      expect(run.statusCode).toBe(200);

      const resumed = await fetch(`http://127.0.0.1:${port}/api/agent/stream/sess_completed_replay?after=0`, {
        headers: { Accept: 'text/event-stream', 'x-user': 'guest1' },
      });
      expect(resumed.status).toBe(200);
      const frames = parseSseFrames(await resumed.text());
      expect(frames.some((frame) => frame.event === 'proposal')).toBe(true);
      expect(frames.some((frame) => frame.event === 'done')).toBe(true);
      const ids = frames.map((frame) => frame.id ?? 0);
      expect(ids).toEqual([...ids].sort((a, b) => a - b));

      const proposalFrame = frames.find((frame) => frame.event === 'proposal')!;
      const tail = await fetch(
        `http://127.0.0.1:${port}/api/agent/stream/sess_completed_replay?after=${proposalFrame.id}`,
        { headers: { Accept: 'text/event-stream', 'x-user': 'guest1' } },
      );
      expect(tail.status).toBe(200);
      const tailFrames = parseSseFrames(await tail.text());
      expect(tailFrames.map((frame) => frame.event)).toEqual(['done']);

      const other = await fetch(`http://127.0.0.1:${port}/api/agent/stream/sess_completed_replay`, {
        headers: { Accept: 'text/event-stream', 'x-user': 'guest2' },
      });
      expect(other.status).toBe(403);

      const anonymous = await fetch(`http://127.0.0.1:${port}/api/agent/stream/sess_completed_replay`, {
        headers: { Accept: 'text/event-stream' },
      });
      expect(anonymous.status).toBe(401);

      const missing = await fetch(`http://127.0.0.1:${port}/api/agent/stream/sess_missing`, {
        headers: { Accept: 'text/event-stream', 'x-user': 'guest1' },
      });
      expect(missing.status).toBe(404);
    } finally {
      await app.close();
    }
  }, 30_000);
});
