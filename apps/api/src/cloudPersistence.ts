// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Optional Cloudflare D1 snapshot persistence for single-node failover.
 * Files are gzip-compressed and stored as base64 rows in D1 so a replacement
 * instance can restore accounts/projects before opening its local databases.
 */
import { readFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { atomicWriteFileSync } from './persistence.js';

interface CloudPersistenceConfig {
  accountId: string;
  databaseId: string;
  apiToken: string;
  apiBase: string;
}

interface SyncState {
  lastSyncedAt: number | null;
  lastError: string | null;
  lastPayloadHash: string | null;
}

interface SyncEntry extends SyncState {
  localPath: string;
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  dirty: boolean;
}

const entries = new Map<string, SyncEntry>();
const MAX_ATTEMPTS = 5;
const WRITE_DEBOUNCE_MS = 1_500;

function config(): CloudPersistenceConfig | null {
  const accountId = process.env.CLOUDFLARE_D1_ACCOUNT_ID?.trim();
  const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_D1_API_TOKEN?.trim();
  if (!accountId || !databaseId || !apiToken) return null;
  return {
    accountId,
    databaseId,
    apiToken,
    apiBase: (process.env.CLOUDFLARE_D1_API_BASE?.trim() || 'https://api.cloudflare.com/client/v4').replace(/\/$/, ''),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function encodeSnapshot(data: Buffer): string {
  return `gz:${gzipSync(data, { level: 6 }).toString('base64')}`;
}

function decodeSnapshot(payload: string): Buffer {
  if (payload.startsWith('gz:')) return gunzipSync(Buffer.from(payload.slice(3), 'base64'));
  return Buffer.from(payload, 'base64');
}

async function d1Query(cfg: CloudPersistenceConfig, sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
  const url = `${cfg.apiBase}/accounts/${encodeURIComponent(cfg.accountId)}/d1/database/${encodeURIComponent(cfg.databaseId)}/query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  let payload: any;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`Cloudflare D1 returned HTTP ${res.status} with a non-JSON body`);
  }
  if (!res.ok || !payload?.success) {
    const detail = payload?.errors?.map((e: any) => e?.message).filter(Boolean).join('; ') || `HTTP ${res.status}`;
    throw new Error(`Cloudflare D1 request failed: ${detail}`);
  }
  const result = Array.isArray(payload.result) ? payload.result[0] : null;
  if (result && result.success === false) {
    throw new Error(`Cloudflare D1 query failed: ${result.error ?? 'unknown error'}`);
  }
  return Array.isArray(result?.results) ? result.results : [];
}

/** Restore a file from D1 before local state is opened. Missing rows start a fresh deployment. */
export async function restoreCloudFile(localPath: string, key: string): Promise<{ configured: boolean; restored: boolean }> {
  const cfg = config();
  if (!cfg) return { configured: false, restored: false };
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const rows = await d1Query(cfg, 'SELECT content_b64 FROM snapshots WHERE key = ?', [key]);
      const encoded = typeof rows[0]?.content_b64 === 'string' ? rows[0].content_b64 : null;
      if (!encoded) {
        console.info(`[cloud] no remote snapshot for ${key}; starting fresh`);
        return { configured: true, restored: false };
      }
      const content = decodeSnapshot(encoded);
      atomicWriteFileSync(localPath, content, { mode: 0o600 });
      console.info(`[cloud] restored ${key} from Cloudflare D1 (${content.length} bytes)`);
      return { configured: true, restored: true };
    } catch (error) {
      lastError = error;
      if (attempt < MAX_ATTEMPTS) await sleep(400 * 2 ** (attempt - 1));
    }
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Could not restore ${key} from Cloudflare D1; refusing to start with empty user data: ${message}`);
  }
  console.error(`[cloud] restore failed for ${key}; continuing in development: ${message}`);
  return { configured: true, restored: false };
}

async function syncEntry(key: string, entry: SyncEntry): Promise<void> {
  if (entry.running) {
    entry.dirty = true;
    return;
  }
  const cfg = config();
  if (!cfg) return;
  entry.running = true;
  try {
    do {
      entry.dirty = false;
      const content = readFileSync(entry.localPath);
      const encoded = encodeSnapshot(content);
      if (encoded === entry.lastPayloadHash) continue;
      let lastError: unknown;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        try {
          await d1Query(
            cfg,
            'INSERT INTO snapshots (key, content_b64, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET content_b64 = excluded.content_b64, updated_at = excluded.updated_at',
            [key, encoded, new Date().toISOString()],
          );
          entry.lastPayloadHash = encoded;
          entry.lastSyncedAt = Date.now();
          entry.lastError = null;
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
          if (attempt < MAX_ATTEMPTS) await sleep(400 * 2 ** (attempt - 1));
        }
      }
      if (lastError) {
        entry.lastError = lastError instanceof Error ? lastError.message : String(lastError);
        entry.dirty = true;
        console.error(`[cloud] sync failed for ${key}: ${entry.lastError}`);
      }
    } while (entry.dirty);
  } catch (error) {
    entry.lastError = error instanceof Error ? error.message : String(error);
    console.error(`[cloud] snapshot read failed for ${key}: ${entry.lastError}`);
  } finally {
    entry.running = false;
  }
}

/** Debounced, retrying D1 upload after a local atomic write. */
export function scheduleCloudFileWrite(localPath: string, key: string): void {
  if (!config()) return;
  let entry = entries.get(key);
  if (!entry) {
    entry = { localPath, timer: null, running: false, dirty: false, lastSyncedAt: null, lastError: null, lastPayloadHash: null };
    entries.set(key, entry);
  }
  entry.localPath = localPath;
  entry.dirty = true;
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    entry!.timer = null;
    void syncEntry(key, entry!);
  }, WRITE_DEBOUNCE_MS);
  entry.timer.unref?.();
}

/** Flush pending writes during graceful shutdown. */
export async function flushCloudWrites(timeoutMs = 5_000): Promise<void> {
  const jobs: Array<Promise<void>> = [];
  for (const [key, entry] of entries) {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (entry.dirty || entry.running) jobs.push(syncEntry(key, entry));
  }
  if (jobs.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(jobs),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function getCloudPersistenceStatus() {
  return {
    configured: !!config(),
    files: Object.fromEntries(
      [...entries.entries()].map(([key, state]) => [
        key,
        {
          lastSyncedAt: state.lastSyncedAt ? new Date(state.lastSyncedAt).toISOString() : null,
          pending: state.dirty || state.running,
          lastError: state.lastError,
        },
      ]),
    ),
  };
}
