import type { ProjectDoc, TemplateSummary } from './types';
import { safeLocalStorageGetJson, safeLocalStorageSetJson } from './ui/hooks';

export type ProjectRole = 'owner' | 'editor' | 'viewer';

let clientGuestMode = true;
export function setClientGuestMode(v: boolean): void {
  clientGuestMode = v;
}
export function isClientGuestMode(): boolean {
  return clientGuestMode;
}

export interface AuthUser {
  id: string;
  email: string | null;
  name: string | null;
  verifiedEmail: boolean;
  isAnonymous: boolean;
  createdAt: string;
}

export function isVerifiedUser(user: AuthUser | null | undefined): user is AuthUser {
  return !!user && user.verifiedEmail === true && user.isAnonymous === false;
}

export function canEditRole(role: ProjectRole | null | undefined): boolean {
  return role === 'owner' || role === 'editor';
}

export function canManageRole(role: ProjectRole | null | undefined): boolean {
  return role === 'owner';
}

export function isViewerRole(role: ProjectRole | null | undefined): boolean {
  return role === 'viewer';
}

export function canEditProject(opts: { readOnly?: boolean; role?: ProjectRole | null }): boolean {
  return !opts.readOnly && canEditRole(opts.role);
}

/**
 * Resolve effective project permissions matching server-side auth rules:
 * - Local offline projects are owned by the current client.
 * - No session defaults to read-only viewer.
 * - Explicit membership record wins; otherwise ownerId match grants owner, else viewer.
 */
export function resolveProjectRole(
  doc: Pick<ProjectDoc, 'meta'> | null | undefined,
  user: Pick<AuthUser, 'id'> | null | undefined,
  members?: Array<{ userId: string; role: ProjectRole }>,
): ProjectRole {
  if (!doc || doc.meta.ownerId === 'local') return 'owner';
  if (!user) return 'viewer';
  const match = members?.find((m) => m.userId === user.id);
  if (match && (match.role === 'owner' || match.role === 'editor' || match.role === 'viewer')) return match.role;
  return doc.meta.ownerId === user.id ? 'owner' : 'viewer';
}

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfterMs?: number;
  constructor(message: string, status: number, code?: string, retryAfterMs?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
  get isRetryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

export interface FetchJsonOptions {
  method?: string;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export const DEFAULT_AUTH_TIMEOUT_MS = 15_000;
export const DEFAULT_API_TIMEOUT_MS = 30_000;

export function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - Date.now());
  return undefined;
}

export function isAbortError(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError';
}

function defaultStatusMessage(path: string, status: number, retryAfterMs?: number): string {
  if (status === 401) return 'Authentication required — please sign in again.';
  if (status === 429) {
    const secs = retryAfterMs ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : undefined;
    return secs ? `Too many requests — please retry in ${secs}s.` : 'Too many requests — please wait and try again.';
  }
  if (status >= 500) return `Server error (${status}) on ${path} — please try again shortly.`;
  return `API ${path} failed (${status})`;
}

export async function fetchJsonWithTimeout<T>(path: string, opts: FetchJsonOptions = {}): Promise<T> {
  const timeoutMs = typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
    ? opts.timeoutMs
    : DEFAULT_API_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal) {
    if (opts.signal.aborted) {
      clearTimeout(timer);
      controller.abort(opts.signal.reason);
    } else {
      opts.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  try {
    const res = await fetch(path, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      credentials: 'include',
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    const contentType = res.headers?.get?.('content-type') ?? '';
    const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after') ?? null);
    let json: Record<string, any> | null = null;
    if (text) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) json = parsed as Record<string, any>;
      } catch {
        // Handle non-JSON responses cleanly (error responses still get status-aware messages).
        if (!res.ok) {
          const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 160);
          const base = defaultStatusMessage(path, res.status, retryAfterMs);
          throw new ApiError(snippet && !contentType.includes('html') ? `${base}: ${snippet}` : base, res.status, undefined, retryAfterMs);
        }
        throw new ApiError(`API ${path} returned non-JSON (${res.status}): ${text.slice(0, 160)}`, res.status);
      }
    }
    if (!res.ok) {
      const msg = typeof json?.error === 'string' && json.error.trim()
        ? json.error
        : defaultStatusMessage(path, res.status, retryAfterMs);
      const code = typeof json?.code === 'string' ? json.code : undefined;
      throw new ApiError(msg, res.status, code, retryAfterMs);
    }
    return (json ?? {}) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (timedOut) {
      throw new ApiError(`Request to ${path} timed out after ${Math.round(timeoutMs / 1000)}s`, 408, 'TIMEOUT');
    }
    if (opts.signal?.aborted || isAbortError(err)) {
      const abortErr = new Error(`Request to ${path} aborted`);
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new ApiError(`Network error calling ${path}: ${msg}`, 0, 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
  }
}

async function rawApi<T>(path: string, opts: FetchJsonOptions = {}): Promise<T> {
  return fetchJsonWithTimeout<T>(path, { timeoutMs: DEFAULT_AUTH_TIMEOUT_MS, ...opts });
}

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

export const authApi = {
  me: () => rawApi<{ user: AuthUser | null }>('/api/auth/me'),
  config: () => rawApi<{ provider: string; firebase: FirebaseWebConfig | null; devLogin?: boolean }>('/api/auth/config'),
  guest: () => rawApi<{ user: AuthUser }>('/api/auth/guest', { body: {} }),
  google: (idToken: string, migrateProject?: ProjectDoc, claimProjectId?: string) =>
    rawApi<{ user: AuthUser; migratedProjectId?: string; claimedProjectId?: string; claimedRole?: string; expiresAt: string }>('/api/auth/google', { body: { idToken, migrateProject, claimProjectId } }),
  devLogin: (email: string, migrateProject?: ProjectDoc, claimProjectId?: string) =>
    rawApi<{ user: AuthUser; migratedProjectId?: string; claimedProjectId?: string; claimedRole?: string; expiresAt: string }>('/api/auth/dev-login', { body: { email, migrateProject, claimProjectId } }),
  logout: () => rawApi<{ ok: boolean }>('/api/auth/logout', { body: {} }),
};

// ── Guest local project persistence (IndexedDB + localStorage mirror) ────────
const LS_KEY = 'breadbox-local-projects-v1';
const IDB_NAME = 'breadbox-guest';
const IDB_STORE = 'projects';

function isRecord(v: unknown): v is Record<string, ProjectDoc> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function lsRead(): Record<string, ProjectDoc> {
  return safeLocalStorageGetJson<Record<string, ProjectDoc>>(LS_KEY, {}, isRecord);
}
function lsWrite(map: Record<string, ProjectDoc>): boolean {
  return safeLocalStorageSetJson(LS_KEY, map);
}

function openIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(doc: ProjectDoc): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      try {
        db.close();
      } catch {
        /* ignore */
      }
      resolve();
    };
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(doc);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}
async function idbDelete(id: string): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      try {
        db.close();
      } catch {
        /* ignore */
      }
      resolve();
    };
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}
async function idbGetAll(): Promise<ProjectDoc[]> {
  const db = await openIdb();
  if (!db) return [];
  return await new Promise<ProjectDoc[]>((resolve) => {
    let result: ProjectDoc[] = [];
    const finish = () => {
      try {
        db.close();
      } catch {
        /* ignore */
      }
      resolve(result);
    };
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        result = Array.isArray(req.result) ? (req.result as ProjectDoc[]) : [];
      };
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

export async function localProjectsList(): Promise<ProjectDoc[]> {
  const idb = await idbGetAll();
  const ls = lsRead();
  const byId = new Map<string, ProjectDoc>();
  for (const p of Object.values(ls)) {
    if (p && typeof p === 'object' && typeof p.id === 'string' && p.meta) byId.set(p.id, p);
  }
  for (const p of idb) {
    if (p && typeof p === 'object' && typeof p.id === 'string' && p.meta) byId.set(p.id, p);
  }
  return [...byId.values()].sort((a, b) => (a.meta.updatedAt < b.meta.updatedAt ? 1 : -1));
}

export async function localProjectGet(id: string): Promise<ProjectDoc | undefined> {
  const ls = lsRead();
  if (ls[id]) return ls[id];
  const all = await idbGetAll();
  return all.find((p) => p?.id === id);
}

export async function localProjectPut(doc: ProjectDoc): Promise<ProjectDoc> {
  const ls = lsRead();
  ls[doc.id] = doc;
  lsWrite(ls);
  await idbPut(doc);
  return doc;
}

export async function localProjectDelete(id: string): Promise<void> {
  const ls = lsRead();
  delete ls[id];
  lsWrite(ls);
  await idbDelete(id);
}

export function isAuthGateError(e: unknown): boolean {
  const err = e as ApiError;
  return err instanceof ApiError && (err.status === 401 || err.status === 403) && (err.code === 'AUTH_REQUIRED' || err.code === 'EMAIL_VERIFIED_REQUIRED' || err.code === 'NOT_A_MEMBER' || err.code === 'ROLE_FORBIDDEN');
}

export function makeLocalProject(opts: { name?: string; templateId?: string }, templates: TemplateSummary[]): ProjectDoc {
  const now = new Date().toISOString();
  const tpl = opts.templateId ? templates.find((t) => t.id === opts.templateId || t.id === `tpl-${opts.templateId}`) : undefined;
  const doc: ProjectDoc = tpl
    ? structuredClone(tpl.doc)
    : {
        schemaVersion: '0.1',
        id: '',
        meta: { name: opts.name ?? 'Untitled project', ownerId: 'local', createdAt: now, updatedAt: now, rev: 0 },
        catalogVersion: '0.1.0',
        components: {},
        mates: {},
        nets: {},
        wires: {},
        firmware: {
          board: 'arduino-uno-r3',
          framework: 'arduino',
          entry: 'sketch.ino',
          libraries: [],
          files: { 'sketch.ino': 'void setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n}\n' },
        },
      };
  doc.id = `proj_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
  doc.meta.name = opts.name ?? (tpl ? tpl.doc.meta.name : 'Untitled project');
  doc.meta.createdAt = now;
  doc.meta.updatedAt = now;
  doc.meta.rev = 0;
  doc.meta.ownerId = 'local';
  return doc;
}
