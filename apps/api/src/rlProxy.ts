// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance } from 'fastify';
import http from 'node:http';
import https from 'node:https';
import { WebSocket, WebSocketServer } from 'ws';

export function rlEngineUrl(): string {
  return (process.env.RL_ENGINE_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, '');
}

export async function checkRlBackend(target = rlEngineUrl(), timeoutMs = 900): Promise<{ connected: boolean; url: string; info?: any }> {
  const url = new URL(target);
  const transport = url.protocol === 'https:' ? https : http;
  return await new Promise((resolve) => {
    const req = transport.request(
      { protocol: url.protocol, hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80), path: '/health', method: 'GET', timeout: timeoutMs },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if ((res.statusCode ?? 500) >= 400) return resolve({ connected: false, url: target });
          try {
            resolve({ connected: true, url: target, info: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
          } catch {
            resolve({ connected: false, url: target });
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ connected: false, url: target }));
    req.end();
  });
}

/**
 * Same-origin reverse proxy for the detached RL engine: HTTP `/api/rl/*` and
 * WebSocket `/api/rl/jobs/:id/stream` → RL_ENGINE_URL (default http://127.0.0.1:8000).
 */
export async function attachRlProxy(app: FastifyInstance, opts: { target?: string } = {}): Promise<void> {
  const target = (opts.target ?? rlEngineUrl()).replace(/\/$/, '');
  const targetUrl = new URL(target);
  const transport = targetUrl.protocol === 'https:' ? https : http;

  app.all('/api/rl/*', async (req, reply) => {
    const path = req.url;
    // Health check is answered locally so a stopped RL engine never surfaces as a 5xx.
    if (path === '/api/rl/health' || path.startsWith('/api/rl/health?')) {
      const status = await checkRlBackend(target, 400);
      if (status.connected) return reply.code(200).send(status.info ?? { ok: true });
      return reply.code(200).send({ ok: false, connected: false, status: 'offline', backend: target });
    }
    const headers: Record<string, any> = { ...req.headers, host: targetUrl.host };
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
      const preq = transport.request(
        {
          protocol: targetUrl.protocol,
          hostname: targetUrl.hostname,
          port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
          path,
          method: req.method,
          headers,
        },
        (pres) => {
          const chunks: Buffer[] = [];
          pres.on('data', (c) => chunks.push(c));
          pres.on('end', () => {
            const buf = Buffer.concat(chunks);
            reply.code(pres.statusCode ?? 502);
            for (const [k, v] of Object.entries(pres.headers)) {
              if (v === undefined) continue;
              if (['transfer-encoding', 'connection', 'keep-alive', 'content-length'].includes(k.toLowerCase())) continue;
              try {
                reply.header(k, v as any);
              } catch {
                /* ignore invalid headers */
              }
            }
            reply.header('content-length', String(buf.length));
            reply.send(buf);
            resolve();
          });
          pres.on('error', () => {
            if (!reply.sent) reply.code(502).send({ error: 'RL backend response failed' });
            resolve();
          });
        },
      );
      preq.on('error', (e) => {
        if (!reply.sent) reply.code(503).send({ error: 'RL backend unavailable', detail: e.message, target });
        resolve();
      });
      preq.setTimeout(30000, () => preq.destroy(new Error('RL backend timeout')));
      if (body) preq.write(body);
      preq.end();
    });
  });

  // WebSocket upgrade proxy for /api/rl/* (collab hub ignores non-/collab paths)
  const wss = new WebSocketServer({ noServer: true });
  app.server.on('upgrade', (req, socket, head) => {
    try {
      const url = req.url ?? '';
      if (!url.startsWith('/api/rl/')) return;
      wss.handleUpgrade(req, socket, head, (client) => {
        const wsTarget = target.replace(/^http/, 'ws') + url;
        let upstream: WebSocket;
        try {
          upstream = new WebSocket(wsTarget, { headers: { host: targetUrl.host } });
        } catch {
          try {
            client.close(1011, 'RL backend unavailable');
          } catch {
            /* ignore */
          }
          return;
        }
        const queue: Array<{ data: any; binary: boolean }> = [];
        upstream.on('open', () => {
          for (const m of queue) upstream.send(m.data, { binary: m.binary });
          queue.length = 0;
        });
        client.on('message', (data, isBinary) => {
          if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
          else if (upstream.readyState === WebSocket.CONNECTING) queue.push({ data, binary: isBinary });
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
  });
}
