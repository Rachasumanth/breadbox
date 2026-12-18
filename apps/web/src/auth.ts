import type { ProjectDoc, TemplateSummary } from './types';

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

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function rawApi<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    credentials: 'include',
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(`API ${path} returned non-JSON (${res.status})`, res.status);
  }
  if (!res.ok) throw new ApiError(json.error ?? `API ${path} failed (${res.status})`, res.status, json.code);
  return json as T;
}

export const authApi = {
  me: () => rawApi<{ user: AuthUser | null }>('/api/auth/me'),
  guest: () => rawApi<{ user: AuthUser }>('/api/auth/guest', { body: {} }),
  requestOtp: (email: string) => rawApi<{ ok: boolean; expiresAt: string; delivered: boolean; devCode?: string; devBanner?: string; warning?: string }>('/api/auth/request-otp', { body: { email } }),
  verifyOtp: (email: string, code: string, migrateProject?: ProjectDoc) =>
    rawApi<{ user: AuthUser; migratedProjectId?: string; expiresAt: string }>('/api/auth/verify-otp', { body: { email, code, migrateProject } }),
  magicLink: (email: string, redirect?: string) => rawApi<{ ok: boolean; expiresAt: string; delivered: boolean; devLink?: string; devBanner?: string }>('/api/auth/magic-link', { body: { email, redirect } }),
  logout: () => rawApi<{ ok: boolean }>('/api/auth/logout', { body: {} }),
};

// ── Guest local project persistence (IndexedDB + localStorage mirror) ────────
const LS_KEY = 'breadbox-local-projects-v1';
const IDB_NAME = 'breadbox-guest';
const IDB_STORE = 'projects';

function lsRead(): Record<string, ProjectDoc> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? '{}');
  } catch {
    return {};
  }
}
function lsWrite(map: Record<string, ProjectDoc>): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(map));
  } catch {
    /* quota */
  }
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
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(doc: ProjectDoc): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(doc);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
async function idbDelete(id: string): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
async function idbGetAll(): Promise<ProjectDoc[]> {
  const db = await openIdb();
  if (!db) return [];
  return await new Promise<ProjectDoc[]>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result ?? []) as ProjectDoc[]);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function localProjectsList(): Promise<ProjectDoc[]> {
  const idb = await idbGetAll();
  const ls = lsRead();
  const byId = new Map<string, ProjectDoc>();
  for (const p of Object.values(ls)) byId.set(p.id, p);
  for (const p of idb) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => (a.meta.updatedAt < b.meta.updatedAt ? 1 : -1));
}

export async function localProjectGet(id: string): Promise<ProjectDoc | undefined> {
  const ls = lsRead();
  if (ls[id]) return ls[id];
  const all = await idbGetAll();
  return all.find((p) => p.id === id);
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
