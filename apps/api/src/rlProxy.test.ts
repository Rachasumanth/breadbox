// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from './auth.js';
import { createGuestUser, createSession, createVerifiedUser, deleteSession, run } from './db.js';
import { attachRlProxy, normalizeRlRequestPath, upstreamHeaders } from './rlProxy.js';

const apps: FastifyInstance[] = [];
const servers: Server[] = [];
const tokens: string[] = [];
const userIds: string[] = [];
const emails: string[] = [];

function startUpstream(): Promise<{ url: string; seen: Array<{ method: string; url: string; headers: IncomingHttpHeaders }> }> {
  const seen: Array<{ method: string; url: string; headers: IncomingHttpHeaders }> = [];
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      seen.push({ method: req.method ?? 'GET', url: req.url ?? '', headers: req.headers });
      res.writeHead(200, {
        'content-type': 'application/json',
        'x-rl-internal-token': 'should-be-stripped',
        'x-rl-owner-id': 'should-be-stripped',
      });
      res.end(JSON.stringify({ ok: true }));
    });
    servers.push(server);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${addr.port}`, seen });
    });
  });
}

function makeCookie(verified: boolean): { cookie: string; userId: string } {
  const user = verified
    ? (() => {
        const email = `rlproxy-${randomUUID()}@example.com`;
        emails.push(email);
        return createVerifiedUser(email);
      })()
    : createGuestUser();
  userIds.push(user.id);
  const session = createSession(user.id);
  tokens.push(session.token);
  return { cookie: `${SESSION_COOKIE}=${encodeURIComponent(session.token)}`, userId: user.id };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(apps.splice(0).map((a) => a.close()));
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  for (const t of tokens.splice(0)) deleteSession(t);
  for (const id of userIds.splice(0)) run('DELETE FROM users WHERE id = ?', [id]);
  for (const e of emails.splice(0)) run('DELETE FROM users WHERE email = ?', [e]);
});

describe('RL proxy path and header hardening', () => {
  it('normalizes valid paths and rejects traversal / double-encoding / control chars', () => {
    expect(normalizeRlRequestPath('/api/rl/jobs?limit=5')).toEqual({
      pathname: '/api/rl/jobs',
      upstreamPath: '/api/rl/jobs?limit=5',
    });
    expect(normalizeRlRequestPath('/api/rl//jobs/abc')).toEqual({
      pathname: '/api/rl/jobs/abc',
      upstreamPath: '/api/rl/jobs/abc',
    });
    expect(normalizeRlRequestPath('/api/rl/tasks/../jobs')).toEqual({
      pathname: '/api/rl/jobs',
      upstreamPath: '/api/rl/jobs',
    });
    expect(normalizeRlRequestPath('/api/rl/../../etc/passwd')).toBeNull();
    expect(normalizeRlRequestPath('/api/rl/jobs%00')).toBeNull();
    expect(normalizeRlRequestPath('/api/rl/%252525252f')).toBeNull();
  });

  it('strips untrusted client auth/internal/hop-by-hop headers and injects only server values', () => {
    vi.stubEnv('RL_INTERNAL_TOKEN', 'server-secret');
    const headers = upstreamHeaders(
      {
        authorization: 'Bearer client-token',
        cookie: 'breadbox_session=abc',
        'x-rl-internal-token': 'spoofed-token',
        'x-internal-token': 'spoofed-token-2',
        'x-rl-owner-id': 'victim-user',
        'x-owner-id': 'victim-user-2',
        connection: 'x-sneaky-header, keep-alive',
        'x-sneaky-header': 'drop-me',
        'content-type': 'application/json',
      },
      '127.0.0.1:8000',
      { id: 'usr_real', email: 'a@example.com', name: 'A', verifiedEmail: true, isAnonymous: false, createdAt: '' },
    );
    expect(headers.authorization).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
    expect(headers['x-internal-token']).toBeUndefined();
    expect(headers['x-owner-id']).toBeUndefined();
    expect(headers.connection).toBeUndefined();
    expect(headers['x-sneaky-header']).toBeUndefined();
    expect(headers['x-rl-owner-id']).toBe('usr_real');
    expect(headers['x-rl-internal-token']).toBe('server-secret');
    expect(headers['content-type']).toBe('application/json');
    expect(headers.host).toBe('127.0.0.1:8000');
  });

  it('gates /api/rl/jobs and /api/rl/reward-prompt, strips spoofed headers, and rate-limits job submission', async () => {
    vi.stubEnv('RL_INTERNAL_TOKEN', 'server-only-token');
    const upstream = await startUpstream();
    const app = Fastify();
    apps.push(app);
    await attachRlProxy(app, { target: upstream.url });

    // Unauthenticated -> 401
    expect((await app.inject({ method: 'GET', url: '/api/rl/jobs' })).statusCode).toBe(401);
    expect(upstream.seen.length).toBe(0);

    // Guest -> 403
    const guest = makeCookie(false);
    expect((await app.inject({ method: 'GET', url: '/api/rl/jobs', headers: { cookie: guest.cookie } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/rl/reward-prompt', headers: { cookie: guest.cookie }, payload: {} })).statusCode).toBe(403);
    expect(upstream.seen.length).toBe(0);

    // Public tasks route still strips spoofed client headers
    const tasksRes = await app.inject({
      method: 'GET',
      url: '/api/rl/tasks',
      headers: { 'x-rl-owner-id': 'spoofed', 'x-rl-internal-token': 'spoofed' },
    });
    expect(tasksRes.statusCode).toBe(200);
    expect(upstream.seen[0].headers['x-rl-owner-id']).toBeUndefined();
    expect(upstream.seen[0].headers['x-rl-internal-token']).toBe('server-only-token');
    expect(tasksRes.headers['x-rl-internal-token']).toBeUndefined();
    expect(tasksRes.headers['x-rl-owner-id']).toBeUndefined();

    // Verified user -> server identity injected, spoofed headers overridden
    const verified = makeCookie(true);
    const jobRes = await app.inject({
      method: 'POST',
      url: '/api/rl/jobs',
      headers: { cookie: verified.cookie, 'x-rl-owner-id': 'attacker', 'x-rl-internal-token': 'fake' },
      payload: { task: 'test' },
    });
    expect(jobRes.statusCode).toBe(200);
    expect(upstream.seen[1].headers['x-rl-owner-id']).toBe(verified.userId);
    expect(upstream.seen[1].headers['x-rl-internal-token']).toBe('server-only-token');

    // Rate limit POST /api/rl/jobs after 20 requests per verified user
    let lastStatus = 0;
    for (let i = 1; i < 21; i++) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/rl/jobs',
        headers: { cookie: verified.cookie },
        payload: { task: 'test' },
      });
      lastStatus = r.statusCode;
    }
    expect(lastStatus).toBe(429);
  });
});
