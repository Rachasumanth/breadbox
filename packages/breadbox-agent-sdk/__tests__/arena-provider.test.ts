// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import http from 'node:http';
import {
  AnthropicProvider,
  ARENA_DEFAULT_BASE_URL,
  ARENA_DEFAULT_MODEL,
  createArenaProvider,
  createArenaProviders,
  createFireworksProvider,
  DEFAULT_COST_RATE,
  DEFAULT_REQUEST_TIMEOUT_MS,
  estimateCostUsd,
  GeminiProvider,
  OpenAICompatibleProvider,
  parseArenaApiKeys,
  resolveModelCostRate,
  resolveRequestTimeoutMs,
  SequentialProvider,
  type ModelRequest,
} from '../src/index.js';

interface CapturedRequest {
  path: string;
  auth: string | undefined;
  body: any;
}

function stubServer(handler: (req: http.IncomingMessage, body: any, res: http.ServerResponse, captured: CapturedRequest) => void): Promise<{ server: http.Server; url: string; captured: CapturedRequest[] }> {
  const captured: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body: any = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }
      const rec = { path: req.url ?? '/', auth: req.headers.authorization, body };
      captured.push(rec);
      handler(req, body, res, rec);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${addr.port}`, captured });
    });
  });
}

const OK_BODY = {
  choices: [{ message: { content: 'arena-ok' }, finish_reason: 'stop' }],
  model: 'deepseek-v4p1-flash-1214',
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost: 0 },
};

const REQ: ModelRequest = { model: 'deepseek-v4p1-flash-1214', messages: [{ role: 'user', content: 'hi' }], tools: [] };

describe('Arena AI fallback provider', () => {
  it('parses Arena keys in priority order and de-duplicates', () => {
    const env: NodeJS.ProcessEnv = {
      ARENA_API_KEYS: 'sk-arena-a, sk-arena-b',
      ARENA_API_KEY: 'sk-arena-a',
      ARENA_API_KEY_2: 'sk-arena-c',
      ARENA_API_KEY_3: '',
      ARENA_API_KEY_4: '   ',
    };
    expect(parseArenaApiKeys(env)).toEqual(['sk-arena-a', 'sk-arena-b', 'sk-arena-c']);
    expect(parseArenaApiKeys({})).toEqual([]);
  });

  it('creates one provider per configured key with Arena defaults', () => {
    const providers = createArenaProviders({ ARENA_API_KEY: 'sk-arena-1', ARENA_API_KEY_2: 'sk-arena-2' } as NodeJS.ProcessEnv);
    expect(providers).toHaveLength(2);
    expect(providers.every((p) => p.name === 'arena')).toBe(true);
    expect(providers[0].resolveModel?.('fast')).toBe(ARENA_DEFAULT_MODEL);
    expect(providers[0].resolveModel?.('reasoning')).toBe(ARENA_DEFAULT_MODEL);
    expect(createArenaProviders({})).toEqual([]);
    expect(createArenaProvider({ apiKey: 'k' }).resolveModel?.('fast')).toBe(ARENA_DEFAULT_MODEL);
    expect(ARENA_DEFAULT_BASE_URL).toBe('https://api.arena.ai/v1');
  });

  it('sends the Arena key as Bearer auth and the configured model to /chat/completions', async () => {
    const stub = await stubServer((_req, _body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(OK_BODY));
    });
    try {
      const provider = createArenaProvider({ apiKey: 'sk-arena-test', baseUrl: stub.url, model: 'deepseek-v4p1-flash-1214' });
      const res = await provider.complete(REQ);
      expect(res.content).toBe('arena-ok');
      expect(res.model).toBe('deepseek-v4p1-flash-1214');
      expect(stub.captured[0].path).toBe('/chat/completions');
      expect(stub.captured[0].auth).toBe('Bearer sk-arena-test');
      expect(stub.captured[0].body.model).toBe('deepseek-v4p1-flash-1214');
    } finally {
      await new Promise<void>((resolve) => stub.server.close(() => resolve()));
    }
  });

  it('SequentialProvider rotates to the next key when the first fails and throws when all fail', async () => {
    const bad = await stubServer((_req, _body, res) => {
      // 401 is non-retryable → fails fast (no exponential backoff delay in the test).
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad key' }));
    });
    const good = await stubServer((_req, _body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(OK_BODY));
    });
    try {
      const chain = new SequentialProvider([
        createArenaProvider({ apiKey: 'sk-bad', baseUrl: bad.url }),
        createArenaProvider({ apiKey: 'sk-good', baseUrl: good.url }),
      ]);
      const res = await chain.complete(REQ);
      expect(res.content).toBe('arena-ok');
      expect(bad.captured).toHaveLength(1);
      expect(good.captured).toHaveLength(1);
      expect(good.captured[0].auth).toBe('Bearer sk-good');

      const allBad = new SequentialProvider([
        createArenaProvider({ apiKey: 'sk-bad', baseUrl: bad.url }),
        createArenaProvider({ apiKey: 'sk-bad-2', baseUrl: bad.url }),
      ]);
      await expect(allBad.complete(REQ)).rejects.toThrow(/401/);
      expect(bad.captured).toHaveLength(3);
    } finally {
      await new Promise<void>((resolve) => bad.server.close(() => resolve()));
      await new Promise<void>((resolve) => good.server.close(() => resolve()));
    }
  });
});

describe('provider timeouts, dynamic models, and token pricing', () => {
  it('computes accurate USD cost across provider families with cached token discounts and guards', () => {
    // DeepSeek v4p1-flash preserves exact repo rate + cached discount
    expect(resolveModelCostRate('accounts/fireworks/models/deepseek-v4p1-flash-1214').promptPerM).toBe(0.15);
    expect(estimateCostUsd('deepseek-v4p1-flash-1214', 1_000_000, 1_000_000)).toBeCloseTo(0.75, 6);
    expect(estimateCostUsd('deepseek-v4p1-flash-1214', 1_000_000, 0, 500_000)).toBeCloseTo(0.09, 6);

    // Most-specific pattern wins (gpt-4o-mini before gpt-4o, gemini-2.0-flash-lite before gemini-2.0-flash)
    expect(resolveModelCostRate('gpt-4o-mini').promptPerM).toBe(0.15);
    expect(resolveModelCostRate('gpt-4o').promptPerM).toBe(2.5);
    expect(resolveModelCostRate('gemini-2.0-flash-lite').promptPerM).toBe(0.075);
    expect(resolveModelCostRate('gemini-2.0-flash').promptPerM).toBe(0.1);
    expect(resolveModelCostRate('claude-sonnet-4-20250514').promptPerM).toBe(3);
    expect(resolveModelCostRate('claude-opus-4').completionPerM).toBe(75);
    expect(resolveModelCostRate('unknown-custom-model')).toEqual(DEFAULT_COST_RATE);

    // Guards against negative, NaN, Infinity, and cached > prompt
    expect(estimateCostUsd('gpt-4o', -100, Number.NaN, Number.POSITIVE_INFINITY)).toBe(0);
    expect(estimateCostUsd('gpt-4o', 1_000_000, 0, 9_000_000)).toBeCloseTo(1.25, 6);
  });

  it('resolves request timeout from explicit value, env, or default', () => {
    expect(resolveRequestTimeoutMs(5000, { AGENT_REQUEST_TIMEOUT_MS: '9000' } as NodeJS.ProcessEnv)).toBe(5000);
    expect(resolveRequestTimeoutMs(undefined, { AGENT_REQUEST_TIMEOUT_MS: '9000' } as NodeJS.ProcessEnv)).toBe(9000);
    expect(resolveRequestTimeoutMs(undefined, { AGENT_REQUEST_TIMEOUT_MS: '-10' } as NodeJS.ProcessEnv)).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(resolveRequestTimeoutMs(undefined, {} as NodeJS.ProcessEnv)).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
  });

  it('requires a non-empty model ID for Fireworks provider', () => {
    expect(() => createFireworksProvider({ apiKey: 'fw_test', model: '   ' })).toThrow(/model ID/i);
  });

  it('enforces explicit AbortController timeout even when caller passes no signal (OpenAI, Anthropic, Gemini)', async () => {
    const server = http.createServer((_req, _res) => {
      // Intentionally never respond so only the provider's AbortController terminates the request.
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const oai = new OpenAICompatibleProvider({ name: 'test-oai', apiKey: 'k', baseUrl, defaultModel: 'gpt-4o-mini', timeoutMs: 40 });
      await expect(oai.complete({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }], tools: [] })).rejects.toThrow(/timed out/i);

      const anthropic = new AnthropicProvider({ apiKey: 'k', baseUrl, model: 'claude-sonnet-4', timeoutMs: 40 });
      await expect(anthropic.complete({ model: 'claude-sonnet-4', messages: [{ role: 'user', content: 'hi' }], tools: [] })).rejects.toThrow(/timed out/i);

      const gemini = new GeminiProvider({ apiKey: 'k', baseUrl, model: 'gemini-2.5-flash', timeoutMs: 40 });
      await expect(gemini.complete({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }], tools: [] })).rejects.toThrow(/timed out/i);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 15_000);

  it('prices Anthropic cache read/write tokens and Gemini cached tokens accurately', async () => {
    const anthropicStub = await stubServer((_req, _body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'claude-sonnet-4',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'ok' }],
          usage: {
            input_tokens: 1_000_000,
            cache_read_input_tokens: 1_000_000,
            cache_creation_input_tokens: 1_000_000,
            output_tokens: 0,
          },
        }),
      );
    });
    const geminiStub = await stubServer((_req, _body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          modelVersion: 'gemini-2.5-flash',
          candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
          usageMetadata: {
            promptTokenCount: 1_000_000,
            cachedContentTokenCount: 500_000,
            candidatesTokenCount: 1_000_000,
            totalTokenCount: 2_000_000,
          },
        }),
      );
    });
    try {
      const a = new AnthropicProvider({ apiKey: 'k', baseUrl: anthropicStub.url, model: 'claude-sonnet-4' });
      const aRes = await a.complete({ model: 'claude-sonnet-4', messages: [{ role: 'user', content: 'hi' }], tools: [] });
      // 1M * $3 + 1M * $0.3 + 1M * ($3 * 1.25) = $7.05
      expect(aRes.usage.promptTokens).toBe(3_000_000);
      expect(aRes.usage.costUsd).toBeCloseTo(7.05, 6);

      const g = new GeminiProvider({ apiKey: 'k', baseUrl: geminiStub.url, model: 'gemini-2.5-flash' });
      const gRes = await g.complete({ model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }], tools: [] });
      // 0.5M * $0.3 + 0.5M * $0.075 + 1M * $2.5 = $2.6875
      expect(gRes.usage.costUsd).toBeCloseTo(2.6875, 6);
    } finally {
      await new Promise<void>((resolve) => anthropicStub.server.close(() => resolve()));
      await new Promise<void>((resolve) => geminiStub.server.close(() => resolve()));
    }
  });
});
