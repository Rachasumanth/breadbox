import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import http from 'node:http';
import { getTemplate } from '@breadbox/projects';
import { LocalFallbackProvider, SequentialProvider, type ModelProvider, type ModelRequest, type ModelResponse } from '@breadbox/agent-sdk';
import { FallbackModelProvider, parseRunLimits, registerAgentRuntime, resolveAgentProvider } from './index.js';

type TestUser = { id: string; email: string | null; verifiedEmail: boolean };

function makeApp(resolveProvider?: (env: NodeJS.ProcessEnv, requested?: string) => ModelProvider) {
  const users: Record<string, TestUser> = {
    guest1: { id: 'guest_1', email: null, verifiedEmail: false },
    guest2: { id: 'guest_2', email: null, verifiedEmail: false },
  };
  const app = Fastify();
  registerAgentRuntime(app, {
    env: { AGENT_PROVIDER: 'local' } as NodeJS.ProcessEnv,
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
        ARENA_API_KEY: 'sk-arena-1',
        ARENA_API_KEY_2: 'sk-arena-2',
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
      expect(body.arenaModel).toBe('deepseek-v4p1-flash-1214');
      expect(body.fallbackChain).toEqual(['fireworks', 'arena ×2', 'local']);
    } finally {
      await app.close();
    }
  });
});

describe('agent runtime security & session ownership', () => {
  it('has no default turn or cost limits: omitted/0 = unlimited, explicit caps honor ceilings only', () => {
    expect(parseRunLimits({})).toEqual({ maxTurns: Number.POSITIVE_INFINITY, maxCostUsd: Number.POSITIVE_INFINITY });
    expect(parseRunLimits({ maxTurns: 0, maxCostUsd: 0 })).toEqual({ maxTurns: Number.POSITIVE_INFINITY, maxCostUsd: Number.POSITIVE_INFINITY });
    expect(parseRunLimits({ maxTurns: null, maxCostUsd: null })).toEqual({ maxTurns: Number.POSITIVE_INFINITY, maxCostUsd: Number.POSITIVE_INFINITY });
    expect(parseRunLimits({ maxTurns: -3, maxCostUsd: -1 })).toEqual({ maxTurns: Number.POSITIVE_INFINITY, maxCostUsd: Number.POSITIVE_INFINITY });
    // Previously clamped to 32 turns / $5 — explicit larger caps are now honored.
    expect(parseRunLimits({ maxTurns: 200, maxCostUsd: 25 })).toEqual({ maxTurns: 200, maxCostUsd: 25 });
    expect(parseRunLimits({ maxTurns: 1e9, maxCostUsd: 1e9 })).toEqual({ maxTurns: 100_000, maxCostUsd: 1_000 });
    // Fractional turn caps must never floor to 0 (which would skip the run entirely).
    expect(parseRunLimits({ maxTurns: 0.5 }).maxTurns).toBe(1);
  });

  it('requires a session for skill install/remove routes', async () => {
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
    } finally {
      await app.close();
    }
  });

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
        pending: [],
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
