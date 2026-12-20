import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  canEditProject,
  canEditRole,
  canManageRole,
  fetchJsonWithTimeout,
  isAbortError,
  isAuthGateError,
  isVerifiedUser,
  isViewerRole,
  parseRetryAfterMs,
  resolveProjectRole,
  type AuthUser,
} from './auth';
import { COLLAB_RECONNECT_BASE_MS, COLLAB_RECONNECT_MAX_MS, CollabClient, computeReconnectDelayMs } from './collab';
import {
  isQuotaExceededError,
  safeLocalStorageGet,
  safeLocalStorageGetJson,
  safeLocalStorageRemove,
  safeLocalStorageSet,
  safeSessionStorageGet,
  safeSessionStorageSet,
} from './ui/hooks';
import type { ProjectDoc } from './types';

function makeMinimalDoc(ownerId = 'user-1'): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'proj-test',
    meta: { name: 'Test', ownerId, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', rev: 1 },
    catalogVersion: '0.1.0',
    components: {},
    mates: {},
    nets: {},
    wires: {},
    firmware: { board: 'arduino-uno-r3', framework: 'arduino', entry: 'sketch.ino', libraries: [], files: { 'sketch.ino': '' } },
  };
}

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'user-1',
    email: 'a@example.com',
    name: 'Alice',
    verifiedEmail: true,
    isAnonymous: false,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('safe storage wrappers', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      // @ts-expect-error restoring undefined window in node test env
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it('handles missing window gracefully', () => {
    // @ts-expect-error testing SSR/missing window
    delete globalThis.window;
    expect(safeLocalStorageGet('k')).toBeNull();
    expect(safeLocalStorageSet('k', 'v')).toBe(false);
    expect(safeLocalStorageRemove('k')).toBe(false);
    expect(safeLocalStorageGetJson('k', { ok: true })).toEqual({ ok: true });
  });

  it('handles SecurityError, QuotaExceededError, and corrupt JSON', () => {
    const quotaErr = Object.assign(new Error('quota'), { name: 'QuotaExceededError', code: 22 });
    const secErr = Object.assign(new Error('denied'), { name: 'SecurityError' });
    expect(isQuotaExceededError(quotaErr)).toBe(true);
    expect(isQuotaExceededError(secErr)).toBe(false);

    const backing = new Map<string, string>();
    const localStorage = {
      getItem: vi.fn((k: string) => backing.get(k) ?? null),
      setItem: vi.fn((k: string, v: string) => {
        if (k === 'full') throw quotaErr;
        backing.set(k, v);
      }),
      removeItem: vi.fn((k: string) => {
        if (k === 'deny') throw secErr;
        backing.delete(k);
      }),
    };
    const sessionStorage = {
      getItem: vi.fn(() => {
        throw secErr;
      }),
      setItem: vi.fn(() => {
        throw secErr;
      }),
      removeItem: vi.fn(() => {
        throw secErr;
      }),
    };
    globalThis.window = { localStorage, sessionStorage } as unknown as Window & typeof globalThis;

    expect(safeLocalStorageSet('ok', JSON.stringify({ a: 1 }))).toBe(true);
    expect(safeLocalStorageGetJson('ok', { a: 0 })).toEqual({ a: 1 });
    expect(safeLocalStorageSet('full', 'data')).toBe(false);
    expect(safeLocalStorageRemove('deny')).toBe(false);
    expect(safeSessionStorageGet('x')).toBeNull();
    expect(safeSessionStorageSet('x', 'y')).toBe(false);

    backing.set('corrupt', '{bad-json');
    expect(safeLocalStorageGetJson('corrupt', ['fallback'])).toEqual(['fallback']);

    backing.set('wrong-type', JSON.stringify({ not: 'array' }));
    expect(safeLocalStorageGetJson<string[]>('wrong-type', [], Array.isArray)).toEqual([]);
  });
});

describe('fetchJsonWithTimeout and ApiError', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
  });

  it('parses Retry-After seconds and enforces credentials include', async () => {
    expect(parseRetryAfterMs('12')).toBe(12_000);
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs('not-a-date')).toBeUndefined();

    const fetchMock = vi.fn(async () =>
      new Response('<html>502 Bad Gateway</html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchJsonWithTimeout('/projects')).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      isRetryable: true,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/projects',
      expect.objectContaining({ credentials: 'include', method: 'GET' }),
    );
  });

  it('maps 401/429 responses cleanly and marks retryability accurately', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response('', { status: 429, headers: { 'retry-after': '7' } }),
    ) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await fetchJsonWithTimeout('/api/test');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const err429 = caught as ApiError;
    expect(err429.status).toBe(429);
    expect(err429.retryAfterMs).toBe(7000);
    expect(err429.isRetryable).toBe(true);
    expect(err429.message).toContain('7s');

    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ code: 'AUTH_REQUIRED' }), { status: 401, headers: { 'content-type': 'application/json' } }),
    ) as unknown as typeof fetch;

    try {
      await fetchJsonWithTimeout('/api/private');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const err401 = caught as ApiError;
    expect(err401.status).toBe(401);
    expect(err401.isRetryable).toBe(false);
    expect(isAuthGateError(err401)).toBe(true);
  });

  it('times out hanging requests with 408 TIMEOUT and respects external abort', async () => {
    globalThis.fetch = vi.fn((_url, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
    ) as unknown as typeof fetch;

    await expect(fetchJsonWithTimeout('/slow', { timeoutMs: 25 })).rejects.toMatchObject({
      status: 408,
      code: 'TIMEOUT',
    });

    const controller = new AbortController();
    const pending = fetchJsonWithTimeout('/cancel', { timeoutMs: 5000, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toSatisfy(isAbortError);
  });
});

describe('auth permission helpers', () => {
  it('matches server role rules for owner, editor, viewer, and local docs', () => {
    const owner = makeUser({ id: 'u-owner' });
    const guest = makeUser({ id: 'u-guest', email: null, verifiedEmail: false, isAnonymous: true });
    const cloudDoc = makeMinimalDoc('u-owner');
    const localDoc = makeMinimalDoc('local');

    expect(isVerifiedUser(owner)).toBe(true);
    expect(isVerifiedUser(guest)).toBe(false);
    expect(isVerifiedUser(makeUser({ verifiedEmail: true, isAnonymous: true }))).toBe(false);

    expect(resolveProjectRole(localDoc, null)).toBe('owner');
    expect(resolveProjectRole(cloudDoc, null)).toBe('viewer');
    expect(resolveProjectRole(cloudDoc, owner)).toBe('owner');
    expect(resolveProjectRole(cloudDoc, guest)).toBe('viewer');
    expect(resolveProjectRole(cloudDoc, guest, [{ userId: 'u-guest', role: 'editor' }])).toBe('editor');
    expect(resolveProjectRole(cloudDoc, guest, [{ userId: 'u-guest', role: 'viewer' }])).toBe('viewer');

    expect(canEditRole('owner')).toBe(true);
    expect(canEditRole('editor')).toBe(true);
    expect(canEditRole('viewer')).toBe(false);
    expect(canManageRole('owner')).toBe(true);
    expect(canManageRole('editor')).toBe(false);
    expect(isViewerRole('viewer')).toBe(true);
    expect(canEditProject({ readOnly: false, role: 'editor' })).toBe(true);
    expect(canEditProject({ readOnly: true, role: 'owner' })).toBe(false);
    expect(canEditProject({ readOnly: false, role: 'viewer' })).toBe(false);
  });
});

describe('collab reconnect backoff and disposal', () => {
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    vi.useRealTimers();
    if (originalWindow === undefined) {
      // @ts-expect-error restoring undefined window in node test env
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
    globalThis.WebSocket = originalWebSocket;
  });

  it('caps exponential reconnect backoff at COLLAB_RECONNECT_MAX_MS', () => {
    expect(computeReconnectDelayMs(0, 0)).toBe(COLLAB_RECONNECT_BASE_MS);
    expect(computeReconnectDelayMs(1, 0)).toBe(COLLAB_RECONNECT_BASE_MS * 2);
    expect(computeReconnectDelayMs(10, 0)).toBe(COLLAB_RECONNECT_MAX_MS);
    expect(computeReconnectDelayMs(100, 1)).toBe(COLLAB_RECONNECT_MAX_MS);
  });

  it('handles permanent close codes, malformed sync frames, and full cleanup on close', () => {
    vi.useFakeTimers();
    const instances: FakeWs[] = [];
    class FakeWs {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = FakeWs.OPEN;
      onopen: (() => void) | null = null;
      onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      send = vi.fn();
      close = vi.fn(() => {
        this.readyState = FakeWs.CLOSED;
      });
      constructor(_url: string) {
        instances.push(this);
      }
    }

    globalThis.WebSocket = FakeWs as unknown as typeof WebSocket;
    globalThis.window = {
      location: { protocol: 'http:', host: 'localhost:4311' },
      localStorage: { getItem: () => 'Tester', setItem: () => {}, removeItem: () => {} },
    } as unknown as Window & typeof globalThis;

    const statuses: string[] = [];
    const errors: Error[] = [];
    const client = new CollabClient('proj-1', makeMinimalDoc(), {
      onDoc: () => {},
      onPeers: () => {},
      onStatus: (s) => statuses.push(s),
      onError: (e) => errors.push(e),
    });

    expect(instances).toHaveLength(1);
    const ws1 = instances[0];
    ws1.onopen?.();
    expect(client.online).toBe(true);

    // Malformed base64 sync update must report error without wedging applyingRemote
    ws1.onmessage?.({ data: JSON.stringify({ type: 'sync', update: '!!!not-base64!!!' }) });
    expect(errors.length).toBeGreaterThanOrEqual(1);

    // Transient close schedules reconnect with backoff
    ws1.onclose?.({ code: 1006 });
    expect(statuses.at(-1)).toBe('offline');
    vi.advanceTimersByTime(COLLAB_RECONNECT_MAX_MS);
    expect(instances).toHaveLength(2);

    // Permanent close code stops reconnecting
    const ws2 = instances[1];
    ws2.onclose?.({ code: 4403, reason: 'Forbidden' });
    expect(statuses.at(-1)).toBe('off');
    vi.advanceTimersByTime(COLLAB_RECONNECT_MAX_MS * 2);
    expect(instances).toHaveLength(2);

    // Explicit close detaches handlers and prevents further sends
    client.close();
    expect(ws2.onmessage).toBeNull();
    expect(ws2.onclose).toBeNull();
    expect(client.online).toBe(false);
  });
});
