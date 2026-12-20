// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { createServer, type Server } from 'node:http';
import { SESSION_COOKIE } from './auth.js';
import { createGuestUser, createSession, deleteSession, run } from './db.js';
import { registerVoiceRoutes } from './voice.js';

const ENV_KEYS = [
  'TRANSCRIBE_API_URL',
  'TRANSCRIBE_API_KEY',
  'TRANSCRIBE_MODEL',
  'FIREWORKS_AUDIO_MODEL',
  'FIREWORKS_API_KEY',
  'FIREWORKS_BASE_URL',
  'TRANSCRIBE_DISABLE_LOCAL',
] as const;

const savedEnv: Record<string, string | undefined> = {};

function clearVoiceEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  clearVoiceEnv();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

async function makeApp(): Promise<FastifyInstance> {
  const app = Fastify();
  registerVoiceRoutes(app);
  await app.ready();
  return app;
}

const createdGuestIds: string[] = [];
const createdTokens: string[] = [];

function guestCookieHeader(): string {
  const user = createGuestUser();
  const session = createSession(user.id);
  createdGuestIds.push(user.id);
  createdTokens.push(session.token);
  return `${SESSION_COOKIE}=${encodeURIComponent(session.token)}`;
}

afterEach(() => {
  for (const token of createdTokens.splice(0)) deleteSession(token);
  for (const id of createdGuestIds.splice(0)) run('DELETE FROM users WHERE id = ?', [id]);
});

function stubTranscribeServer(text: string): Promise<{ server: Server; url: string; requests: Array<{ contentType: string; body: string }> }> {
  const requests: Array<{ contentType: string; body: string }> = [];
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c as Buffer));
      req.on('end', () => {
        requests.push({ contentType: String(req.headers['content-type'] ?? ''), body: Buffer.concat(chunks).toString('utf8') });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text }));
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${addr.port}/v1/audio/transcriptions`, requests });
    });
  });
}

describe('voice transcription routes', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/agent/transcribe',
      payload: { audioBase64: Buffer.alloc(1024, 1).toString('base64'), mime: 'audio/webm' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects invalid base64 payloads with 400', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/agent/transcribe',
      headers: { cookie: guestCookieHeader() },
      payload: { audioBase64: 'not!!valid@@base64!!!', mime: 'audio/webm' },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe('BAD_BASE64');
    expect(body.error).toContain('base64');
  });

  it('rejects unsupported mime types with 400', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/agent/transcribe',
      headers: { cookie: guestCookieHeader() },
      payload: { audioBase64: Buffer.alloc(1024, 1).toString('base64'), mime: 'text/html' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_MIME');
  });

  it('returns 503 TRANSCRIBE_UNAVAILABLE when no backend is configured', async () => {
    process.env.TRANSCRIBE_DISABLE_LOCAL = '1';
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/agent/transcribe',
      headers: { cookie: guestCookieHeader() },
      payload: { audioBase64: Buffer.alloc(1024, 1).toString('base64'), mime: 'audio/webm' },
    });
    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe('TRANSCRIBE_UNAVAILABLE');
    expect(body.error).toContain('not configured');
  });

  it('forwards audio to TRANSCRIBE_API_URL and returns the transcribed text', async () => {
    const stub = await stubTranscribeServer('hello');
    process.env.TRANSCRIBE_API_URL = stub.url;
    process.env.TRANSCRIBE_MODEL = 'whisper-1';
    try {
      const app = await makeApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/transcribe',
        headers: { cookie: guestCookieHeader() },
        payload: { audioBase64: Buffer.alloc(2048, 7).toString('base64'), mime: 'audio/webm;codecs=opus' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.ok).toBe(true);
      expect(body.text).toBe('hello');
      // The stub must have received multipart/form-data with the model field.
      expect(stub.requests.length).toBe(1);
      expect(stub.requests[0].contentType).toContain('multipart/form-data');
      expect(stub.requests[0].body).toContain('name="model"');
      expect(stub.requests[0].body).toContain('whisper-1');
      expect(stub.requests[0].body).toContain('audio.webm');
    } finally {
      await new Promise<void>((resolve) => stub.server.close(() => resolve()));
    }
  });

  it('maps backend failures to 502 with a clear message', async () => {
    const requests: number[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c as Buffer));
      req.on('end', () => {
        requests.push(1);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'model overloaded' } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    process.env.TRANSCRIBE_API_URL = `http://127.0.0.1:${addr.port}/v1/audio/transcriptions`;
    process.env.TRANSCRIBE_DISABLE_LOCAL = '1';
    try {
      const app = await makeApp();
      const res = await app.inject({
        method: 'POST',
        url: '/api/agent/transcribe',
        headers: { cookie: guestCookieHeader() },
        payload: { audioBase64: Buffer.alloc(2048, 7).toString('base64'), mime: 'audio/webm' },
      });
      expect(res.statusCode).toBe(502);
      const body = res.json();
      expect(body.ok).toBe(false);
      expect(body.code).toBe('TRANSCRIBE_FAILED');
      expect(body.error).toContain('model overloaded');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rate-limits repeated transcription requests per session', async () => {
    process.env.TRANSCRIBE_DISABLE_LOCAL = '1';
    const app = await makeApp();
    const cookie = guestCookieHeader();
    const payload = { audioBase64: Buffer.alloc(1024, 1).toString('base64'), mime: 'audio/webm' };
    let lastStatus = 0;
    for (let i = 0; i < 21; i++) {
      const res = await app.inject({ method: 'POST', url: '/api/agent/transcribe', headers: { cookie }, payload });
      lastStatus = res.statusCode;
      if (i < 20) expect(res.statusCode).toBe(503);
    }
    expect(lastStatus).toBe(429);
  });
});
