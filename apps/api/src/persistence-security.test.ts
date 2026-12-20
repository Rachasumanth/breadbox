// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { atomicWriteFileSync } from './persistence.js';
import {
  applySecurityHeaders,
  buildSecurityHeaders,
  createRateLimiter,
  isOriginAllowed,
  resolveCorsOrigins,
} from './security.js';

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'breadbox-api-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('atomicWriteFileSync', () => {
  it('writes full contents with 0600 permissions and leaves no temp files', () => {
    const dir = makeTmpDir();
    const target = join(dir, 'store.json');
    atomicWriteFileSync(target, JSON.stringify({ ok: true, count: 1 }));
    atomicWriteFileSync(target, JSON.stringify({ ok: true, count: 2 }));
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ ok: true, count: 2 });
    expect(readdirSync(dir)).toEqual(['store.json']);
    expect(statSync(target).mode & 0o777).toBe(0o600);
  });

  it('supports Uint8Array binary payloads (SQLite snapshots)', () => {
    const dir = makeTmpDir();
    const target = join(dir, 'db.sqlite');
    const bytes = new Uint8Array([1, 2, 3, 4, 255, 0, 42]);
    atomicWriteFileSync(target, bytes, { mode: 0o600 });
    expect(new Uint8Array(readFileSync(target))).toEqual(bytes);
    expect(readdirSync(dir)).toEqual(['db.sqlite']);
  });
});

describe('CORS allowlist and security headers', () => {
  it('builds a safe explicit default allowlist including PUBLIC_ORIGIN', () => {
    const origins = resolveCorsOrigins({ PUBLIC_ORIGIN: 'https://breadbox.example.com/' }, 4311);
    expect(origins).toContain('http://localhost:5173');
    expect(origins).toContain('http://127.0.0.1:4311');
    expect(origins).toContain('https://breadbox.example.com');
    const set = new Set(origins);
    expect(isOriginAllowed(undefined, set)).toBe(true);
    expect(isOriginAllowed('https://breadbox.example.com', set)).toBe(true);
    expect(isOriginAllowed('https://evil.example.com', set)).toBe(false);
  });

  it('rejects wildcard and non-http CORS origins', () => {
    expect(() => resolveCorsOrigins({ CORS_ORIGINS: '*' })).toThrow(/explicit origin allowlist/);
    expect(() => resolveCorsOrigins({ CORS_ORIGINS: 'ftp://example.com' })).toThrow(/Unsupported CORS origin/);
    expect(resolveCorsOrigins({ CORS_ORIGINS: 'https://a.example.com/, https://b.example.com' })).toEqual([
      'https://a.example.com',
      'https://b.example.com',
    ]);
  });

  it('attaches standard security headers and enables HSTS in production', async () => {
    expect(buildSecurityHeaders({})['Strict-Transport-Security']).toBeUndefined();
    expect(buildSecurityHeaders({ NODE_ENV: 'production' })['Strict-Transport-Security']).toContain('max-age=');

    const app = Fastify();
    applySecurityHeaders(app, { NODE_ENV: 'production' });
    app.get('/ping', async () => ({ ok: true }));
    const res = await app.inject({ method: 'GET', url: '/ping' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toContain('microphone=(self)');
    expect(res.headers['strict-transport-security']).toContain('max-age=');
    await app.close();
  });
});

describe('createRateLimiter', () => {
  it('enforces sliding-window limits and recovers after expiration', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const limiter = createRateLimiter({ defaultMax: 2, defaultWindowMs: 1000, pruneIntervalMs: 500 });
    expect(limiter.allow('k1')).toBe(true);
    expect(limiter.allow('k1')).toBe(true);
    expect(limiter.allow('k1')).toBe(false);
    vi.advanceTimersByTime(1001);
    expect(limiter.allow('k1')).toBe(true);
  });

  it('bounds map growth by evicting oldest entries', () => {
    const limiter = createRateLimiter({ defaultMax: 2, defaultWindowMs: 60_000, maxEntries: 3 });
    for (let i = 0; i < 10; i++) limiter.allow(`ip-${i}`);
    expect(limiter.size()).toBeLessThanOrEqual(3);
  });
});
