// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance } from 'fastify';

function normalizeOrigin(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('CORS origin entry must not be empty');
  if (trimmed === '*') {
    throw new Error('CORS_ORIGINS must be an explicit origin allowlist; "*" is not allowed');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported CORS origin protocol: ${parsed.protocol}`);
  }
  return parsed.origin;
}

/**
 * Resolve the explicit CORS origin allowlist from env vars.
 * Never falls back to wildcard or blind origin reflection.
 */
export function resolveCorsOrigins(env: NodeJS.ProcessEnv = process.env, port = 4311): string[] {
  const configured = env.CORS_ORIGINS ?? env.ALLOWED_ORIGINS;
  const out = new Set<string>();
  if (configured && configured.trim()) {
    for (const part of configured.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      out.add(normalizeOrigin(trimmed));
    }
    if (out.size === 0) {
      throw new Error('CORS_ORIGINS must contain at least one valid origin');
    }
    return [...out];
  }

  out.add('http://localhost:5173');
  out.add('http://127.0.0.1:5173');
  out.add(`http://localhost:${port}`);
  out.add(`http://127.0.0.1:${port}`);
  if (env.PUBLIC_ORIGIN?.trim()) {
    try {
      out.add(normalizeOrigin(env.PUBLIC_ORIGIN));
    } catch {
      /* ignore invalid PUBLIC_ORIGIN for default CORS list */
    }
  }
  return [...out];
}

export function isOriginAllowed(origin: string | undefined, allowedOrigins: ReadonlySet<string>): boolean {
  // Non-browser and same-origin requests do not send an Origin header.
  if (!origin) return true;
  return allowedOrigins.has(origin);
}

export function buildSecurityHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
    'X-DNS-Prefetch-Control': 'off',
  };
  if (env.NODE_ENV === 'production' || env.COOKIE_SECURE === 'true') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

export function applySecurityHeaders(app: FastifyInstance, env: NodeJS.ProcessEnv = process.env): void {
  const headers = buildSecurityHeaders(env);
  app.addHook('onSend', async (_req, reply, payload) => {
    for (const [name, value] of Object.entries(headers)) {
      if (reply.getHeader(name) === undefined) {
        reply.header(name, value);
      }
    }
    return payload;
  });
}

export interface RateLimiterOptions {
  defaultMax?: number;
  defaultWindowMs?: number;
  pruneIntervalMs?: number;
  maxEntries?: number;
}

export interface RateLimiter {
  allow: (key: string, max?: number, windowMs?: number) => boolean;
  reset: () => void;
  size: () => number;
}

/**
 * Bounded in-memory sliding-window rate limiter with periodic expiry pruning
 * and oldest-key eviction to prevent unbounded memory growth.
 */
export function createRateLimiter(opts: RateLimiterOptions = {}): RateLimiter {
  const defaultMax = opts.defaultMax ?? 30;
  const defaultWindowMs = opts.defaultWindowMs ?? 10 * 60 * 1000;
  const pruneIntervalMs = opts.pruneIntervalMs ?? 60 * 1000;
  const maxEntries = opts.maxEntries ?? 10_000;
  const hits = new Map<string, number[]>();
  let lastPrune = Number.NEGATIVE_INFINITY;

  function prune(now: number, windowMs: number): void {
    const cutoffWindow = Math.max(defaultWindowMs, windowMs);
    if (now - lastPrune < pruneIntervalMs && hits.size < maxEntries) return;
    for (const [key, list] of hits) {
      const active = list.filter((t) => now - t < cutoffWindow);
      if (active.length > 0) hits.set(key, active);
      else hits.delete(key);
    }
    lastPrune = now;
  }

  return {
    allow(key: string, max = defaultMax, windowMs = defaultWindowMs): boolean {
      const now = Date.now();
      prune(now, windowMs);
      const existing = hits.get(key);
      const active = existing ? existing.filter((t) => now - t < windowMs) : [];
      if (active.length >= max) {
        hits.delete(key);
        hits.set(key, active);
        return false;
      }
      if (!existing && hits.size >= maxEntries) {
        const oldestKey = hits.keys().next().value;
        if (oldestKey !== undefined) hits.delete(oldestKey);
      }
      active.push(now);
      // Re-insert so Map iteration order stays roughly LRU.
      hits.delete(key);
      hits.set(key, active);
      return true;
    },
    reset(): void {
      hits.clear();
      lastPrune = Number.NEGATIVE_INFINITY;
    },
    size(): number {
      return hits.size;
    },
  };
}
