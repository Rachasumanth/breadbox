// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance } from 'fastify';
import http from 'node:http';
import https from 'node:https';
import { WebSocket, WebSocketServer } from 'ws';
import { authUserFromRequest, isVerified, parseCookies, SESSION_COOKIE } from './auth.js';
import { getUserBySession, type DbUser } from './db.js';
import { createRateLimiter } from './security.js';

const DEFAULT_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_WS_QUEUE_BYTES = 1024 * 1024;

export function rlEngineUrl(): string {
  return (process.env.RL_ENGINE_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, '');
}

export async function checkRlBackend(target = rlEngineUrl(), timeoutMs = 900): Promise<{ connected: boolean; url: string; info?: any }> {
  const url = new URL(target);
  const transport = url.protocol === 'https:' ? https : http;
  return await new Promise((resolve) => {
    let settled = false;
    const finish = (value: { connected: boolean; url: string; info?: any }) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const req = transport.request(
      { protocol: url.protocol, hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80), path: '/health', method: 'GET', timeout: timeoutMs },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          // Health responses are small JSON documents; never buffer an unbounded response.
          if (size > 1024 * 1024) {
            res.destroy();
            finish({ connected: false, url: target });
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          if (settled) return;
          if ((res.statusCode ?? 500) >= 400) return finish({ connected: false, url: target });
          try {
            finish({ connected: true, url: target, info: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
          } catch {
            finish({ connected: false, url: target });
          }
        });
        res.on('error', () => finish({ connected: false, url: target }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => finish({ connected: false, url: target }));
    req.end();
  });
}

/**
 * Decode and normalize before making authorization decisions. In particular,
 * `/api/rl//jobs`, encoded separators and encoded dot segments must not bypass
 * the jobs/reward-prompt gates and then be interpreted differently upstream.
 */
export function normalizeRlRequestPath(rawUrl: string): { pathname: string; upstreamPath: string } | null {
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    let pathname = parsed.pathname;
    // Repeated decoding closes double-encoding discrepancies between Fastify,
    // the proxy and the Python backend. Bound the work on malicious input.
    for (let i = 0; i < 5; i++) {
      const decoded = decodeURIComponent(pathname);
      if (decoded === pathname) break;
      pathname = decoded;
      if (i === 4) return null;
    }
    if (/[\u0000-\u001f\u007f]/.test(pathname)) return null;
    pathname = pathname.replace(/\\/g, '/');
    const segments: string[] = [];
    for (const segment of pathname.split('/')) {
      if (!segment || segment === '.') continue;
      if (segment === '..') segments.pop();
      else segments.push(segment);
    }
    const normalized = `/${segments.join('/')}`;
    if (normalized !== '/api/rl' && !normalized.startsWith('/api/rl/')) return null;
    const encodedPath = `/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
    return { pathname: normalized, upstreamPath: `${encodedPath}${parsed.search}` };
  } catch {
    return null;
  }
}

function isJobsPath(pathname: string): boolean {
  return pathname === '/api/rl/jobs' || pathname.startsWith('/api/rl/jobs/');
}

function requiresVerifiedUser(pathname: string): boolean {
  return isJobsPath(pathname) || pathname === '/api/rl/reward-prompt';
}

/** Only server-derived identity and internal credentials may cross the proxy boundary. */
export function upstreamHeaders(source: Record<string, any>, host: string, user?: DbUser): Record<string, any> {
  const headers: Record<string, any> = {};
  const blocked = new Set([
    'authorization',
    'cookie',
    'proxy-authorization',
    'x-api-key',
    'x-internal-token',
    'x-rl-internal-token',
    'x-owner-id',
    'x-rl-owner-id',
    'x-forwarded-host',
    'x-forwarded-proto',
    'connection',
    'keep-alive',
    'transfer-encoding',
    'upgrade',
    'te',
    'trailer',
  ]);
  const connectionHeader = typeof source.connection === 'string' ? source.connection : '';
  for (const part of connectionHeader.split(',')) {
    const token = part.trim().toLowerCase();
    if (token) blocked.add(token);
  }
  for (const [k, v] of Object.entries(source)) {
    const lower = k.toLowerCase();
    if (blocked.has(lower)) continue;
    headers[lower] = v;
  }
  headers.host = host;
  if (user) headers['x-rl-owner-id'] = user.id;
  if (process.env.RL_INTERNAL_TOKEN) headers['x-rl-internal-token'] = process.env.RL_INTERNAL_TOKEN;
  return headers;
}

/**
 * Same-origin reverse proxy for the detached RL engine: HTTP `/api/rl/*` and
 * WebSocket `/api/rl/jobs/:id/stream` → RL_ENGINE_URL (default http://127.0.0.1:8000).
 */
export async function attachRlProxy(app: FastifyInstance, opts: { target?: string; maxResponseBytes?: number } = {}): Promise<void> {
  const target = (opts.target ?? rlEngineUrl()).replace(/\/$/, '');
  const targetUrl = new URL(target);
  const transport = targetUrl.protocol === 'https:' ? https : http;
  const maxResponseBytes = Math.max(1, Math.floor(opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES));
  const rlLimiter = createRateLimiter({ defaultMax: 20, defaultWindowMs: 10 * 60 * 1000 });

  app.all('/api/rl/*', async (req, reply) => {
    const normalized = normalizeRlRequestPath(req.url);
    if (!normalized) return reply.code(400).send({ error: 'Invalid RL proxy path', code: 'INVALID_PROXY_PATH' });
    const { pathname, upstreamPath } = normalized;

    // Health check is answered locally so a stopped RL engine never surfaces as a 5xx.
    if (pathname === '/api/rl/health') {
      const status = await checkRlBackend(target, 400);
      if (status.connected) return reply.code(200).send(status.info ?? { ok: true });
      return reply.code(200).send({ ok: false, connected: false, status: 'offline', backend: target });
    }

    let user: DbUser | undefined;
    // Backend VM jobs and model-backed reward generation require a verified account.
    if (requiresVerifiedUser(pathname)) {
      user = authUserFromRequest(req);
      if (!user) return reply.code(401).send({ error: 'Sign in with a verified email to use RL Studio', code: 'AUTH_REQUIRED' });
      if (!isVerified(user)) return reply.code(403).send({ error: 'Sign in with Google to use backend VM RL training and reward generation', code: 'EMAIL_VERIFIED_REQUIRED' });
      if (req.method === 'POST' && (pathname === '/api/rl/jobs' || pathname === '/api/rl/reward-prompt')) {
        if (!rlLimiter.allow(`${pathname}:${user.id}`)) {
          return reply.code(429).send({ error: 'Too many RL requests — try again shortly.', code: 'RATE_LIMITED' });
        }
      }
    }

    const headers = upstreamHeaders(req.headers, targetUrl.host, user);
    delete headers['content-length'];
    delete headers['accept-encoding'];
    let body: Buffer | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body !== undefined && req.body !== null) {
      if (Buffer.isBuffer(req.body)) body = req.body;
      else if (typeof req.body === 'string') body = Buffer.from(req.body);
      else body = Buffer.from(JSON.stringify(req.body));
      headers['content-type'] = headers['content-type'] ?? 'application/json';
      headers['content-length'] = String(body.length);
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (send: () => void) => {
        if (settled) return;
        settled = true;
        send();
        resolve();
      };
      const preq = transport.request(
        {
          protocol: targetUrl.protocol,
          hostname: targetUrl.hostname,
          port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
          path: upstreamPath,
          method: req.method,
          headers,
        },
        (pres) => {
          const chunks: Buffer[] = [];
          let size = 0;
          const declared = Number(pres.headers['content-length']);
          if (Number.isFinite(declared) && declared > maxResponseBytes) {
            pres.destroy();
            finish(() => reply.code(502).send({ error: 'RL backend response exceeded the size limit', code: 'RL_RESPONSE_TOO_LARGE' }));
            return;
          }
          pres.on('data', (chunk: Buffer) => {
            if (settled) return;
            size += chunk.length;
            if (size > maxResponseBytes) {
              chunks.length = 0;
              pres.destroy();
              finish(() => reply.code(502).send({ error: 'RL backend response exceeded the size limit', code: 'RL_RESPONSE_TOO_LARGE' }));
              return;
            }
            chunks.push(chunk);
          });
          pres.on('end', () => {
            if (settled) return;
            const buf = Buffer.concat(chunks);
            finish(() => {
              reply.code(pres.statusCode ?? 502);
              for (const [k, v] of Object.entries(pres.headers)) {
                if (v === undefined) continue;
                if (['transfer-encoding', 'connection', 'keep-alive', 'content-length', 'set-cookie', 'x-rl-internal-token', 'x-rl-owner-id'].includes(k.toLowerCase())) continue;
                try {
                  reply.header(k, v as any);
                } catch {
                  /* ignore invalid headers */
                }
              }
              reply.header('content-length', String(buf.length));
              reply.send(buf);
            });
          });
          pres.on('error', () => {
            finish(() => {
              if (!reply.sent) reply.code(502).send({ error: 'RL backend response failed' });
            });
          });
        },
      );
      preq.on('error', (e) => {
        finish(() => {
          if (!reply.sent) reply.code(503).send({ error: 'RL backend unavailable', detail: e.message, target });
        });
      });
      preq.setTimeout(30000, () => preq.destroy(new Error('RL backend timeout')));
      if (body) preq.write(body);
      preq.end();
    });
  });

  // WebSocket upgrade proxy for /api/rl/* (collab hub ignores non-/collab paths).
  const wss = new WebSocketServer({ noServer: true });
  const onUpgrade = (req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    try {
      const normalized = normalizeRlRequestPath(req.url ?? '');
      if (!normalized) {
        // A malformed path under our namespace is rejected; unrelated upgrade
        // requests are left for the collaboration hub.
        if ((req.url ?? '').startsWith('/api/rl')) socket.destroy();
        return;
      }
      const { pathname, upstreamPath } = normalized;
      let user: DbUser | undefined;
      if (requiresVerifiedUser(pathname)) {
        const cookies = parseCookies(req.headers.cookie);
        const token = cookies[SESSION_COOKIE] ?? (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : undefined);
        user = getUserBySession(token);
        if (!user || !isVerified(user)) {
          socket.write(`HTTP/1.1 ${user ? '403 Forbidden' : '401 Unauthorized'}\r\nConnection: close\r\n\r\n`);
          socket.destroy();
          return;
        }
      }
      wss.handleUpgrade(req, socket, head, (client) => {
        const wsTarget = target.replace(/^http/, 'ws') + upstreamPath;
        let upstream: WebSocket;
        try {
          upstream = new WebSocket(wsTarget, { headers: upstreamHeaders({}, targetUrl.host, user) });
        } catch {
          try {
            client.close(1011, 'RL backend unavailable');
          } catch {
            /* ignore */
          }
          return;
        }
        const queue: Array<{ data: any; binary: boolean; bytes: number }> = [];
        let queuedBytes = 0;
        upstream.on('open', () => {
          for (const m of queue) upstream.send(m.data, { binary: m.binary });
          queue.length = 0;
          queuedBytes = 0;
        });
        client.on('message', (data, isBinary) => {
          if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
          else if (upstream.readyState === WebSocket.CONNECTING) {
            const bytes = Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data));
            if (queuedBytes + bytes > MAX_WS_QUEUE_BYTES) {
              client.close(1009, 'RL proxy queue limit exceeded');
              return;
            }
            queuedBytes += bytes;
            queue.push({ data, binary: isBinary, bytes });
          }
        });
        upstream.on('message', (data, isBinary) => {
          if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
        });
        client.on('close', () => {
          try {
            upstream.close();
          } catch {
            /* ignore */
          }
        });
        upstream.on('close', () => {
          try {
            client.close();
          } catch {
            /* ignore */
          }
        });
        upstream.on('error', () => {
          try {
            client.close(1011, 'RL backend unavailable');
          } catch {
            /* ignore */
          }
        });
        client.on('error', () => {
          try {
            upstream.close();
          } catch {
            /* ignore */
          }
        });
      });
    } catch {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
    }
  };
  app.server.on('upgrade', onUpgrade);
  app.addHook('onClose', async () => {
    app.server.off('upgrade', onUpgrade);
    for (const client of wss.clients) client.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  });
}
