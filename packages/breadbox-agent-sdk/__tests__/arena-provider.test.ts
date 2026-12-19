// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import http from 'node:http';
import {
  ARENA_DEFAULT_BASE_URL,
  ARENA_DEFAULT_MODEL,
  createArenaProvider,
  createArenaProviders,
  parseArenaApiKeys,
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
