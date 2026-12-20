// SPDX-License-Identifier: AGPL-3.0-only
import type { UsageRecord } from './ui/CostDashboard';

export const AGENT_USAGE_STORAGE_KEY = 'breadbox.agent.usage.v1';
export const AGENT_USAGE_MAX_RECORDS = 200;
export const AGENT_BUDGET_STORAGE_KEY = 'breadbox.agent.budgetUsd.v1';

export type AgentUsageListener = (records: UsageRecord[]) => void;

const listeners = new Set<AgentUsageListener>();
let lastStorageError: string | null = null;

/** Returns the most recent localStorage write/remove error message, or null if last write succeeded. */
export function getLastAgentUsageStorageError(): string | null {
  return lastStorageError;
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return null;
    const store = globalThis.localStorage;
    if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') return null;
    return store;
  } catch {
    return null;
  }
}

function sanitizeRecord(raw: unknown): UsageRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.timestamp !== 'string' || !r.timestamp.trim()) return null;
  if (typeof r.model !== 'string' || !r.model.trim()) return null;
  if (!isNonNegativeFinite(r.inputTokens)) return null;
  if (!isNonNegativeFinite(r.outputTokens)) return null;
  if (!isNonNegativeFinite(r.costUsd)) return null;

  const clean: UsageRecord = {
    timestamp: r.timestamp.trim(),
    model: r.model.trim(),
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    costUsd: r.costUsd,
  };
  if (typeof r.id === 'string' && r.id.trim()) {
    clean.id = r.id.trim();
  }
  if (r.latencyMs !== undefined && isNonNegativeFinite(r.latencyMs)) {
    clean.latencyMs = r.latencyMs;
  }
  return clean;
}

function notify(records: UsageRecord[]): void {
  for (const fn of listeners) {
    try {
      fn(records);
    } catch {
      /* ignore listener errors */
    }
  }
}

/**
 * Loads validated agent usage records from localStorage.
 * Immune to missing localStorage, SecurityError, and corrupt/non-array JSON.
 */
export function loadAgentUsage(storageKey = AGENT_USAGE_STORAGE_KEY): UsageRecord[] {
  const store = getStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: UsageRecord[] = [];
    for (const item of parsed) {
      const rec = sanitizeRecord(item);
      if (rec) valid.push(rec);
    }
    return valid.length > AGENT_USAGE_MAX_RECORDS
      ? valid.slice(valid.length - AGENT_USAGE_MAX_RECORDS)
      : valid;
  } catch {
    return [];
  }
}

function persistAgentUsage(records: UsageRecord[], storageKey = AGENT_USAGE_STORAGE_KEY): boolean {
  const store = getStorage();
  if (!store) {
    lastStorageError = 'Local storage is unavailable; agent usage could not be saved.';
    return false;
  }
  try {
    store.setItem(storageKey, JSON.stringify(records));
    lastStorageError = null;
    return true;
  } catch (err) {
    lastStorageError =
      err instanceof Error && err.message
        ? `Could not save agent usage: ${err.message}`
        : 'Could not save agent usage (storage quota or permission error).';
    return false;
  }
}

/**
 * Appends a real usage record (never fabricates missing fields) and trims to AGENT_USAGE_MAX_RECORDS.
 * Deduplicates by `id` when provided. Returns the updated list.
 */
export function recordAgentUsage(
  record: UsageRecord,
  storageKey = AGENT_USAGE_STORAGE_KEY,
): UsageRecord[] {
  const current = loadAgentUsage(storageKey);
  const clean = sanitizeRecord(record);
  if (!clean) return current;

  const next = clean.id
    ? [...current.filter((item) => item.id !== clean.id), clean]
    : [...current, clean];
  const capped =
    next.length > AGENT_USAGE_MAX_RECORDS
      ? next.slice(next.length - AGENT_USAGE_MAX_RECORDS)
      : next;

  persistAgentUsage(capped, storageKey);
  notify(capped);
  return capped;
}

/** Clears all stored agent usage records. */
export function clearAgentUsage(storageKey = AGENT_USAGE_STORAGE_KEY): void {
  const store = getStorage();
  if (store) {
    try {
      store.removeItem(storageKey);
      lastStorageError = null;
    } catch (err) {
      lastStorageError =
        err instanceof Error && err.message
          ? `Could not clear agent usage: ${err.message}`
          : 'Could not clear agent usage.';
    }
  }
  notify([]);
}

/** Subscribes to in-tab usage updates. Returns an unsubscribe function. */
export function subscribeAgentUsage(listener: AgentUsageListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Loads the persisted optional monthly/session USD budget for CostDashboard. */
export function loadAgentBudgetUsd(storageKey = AGENT_BUDGET_STORAGE_KEY): number | null {
  const store = getStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(storageKey);
    if (!raw || !raw.trim()) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n;
  } catch {
    return null;
  }
}

/** Persists or clears the optional USD budget, reporting whether storage succeeded. */
export function saveAgentBudgetUsdResult(
  budgetUsd: number | null,
  storageKey = AGENT_BUDGET_STORAGE_KEY,
): { ok: boolean; error?: string } {
  const store = getStorage();
  if (!store) {
    const error = 'Local storage is unavailable; budget could not be saved.';
    lastStorageError = error;
    return { ok: false, error };
  }
  try {
    if (budgetUsd === null || !Number.isFinite(budgetUsd) || budgetUsd <= 0) {
      store.removeItem(storageKey);
    } else {
      store.setItem(storageKey, String(budgetUsd));
    }
    lastStorageError = null;
    return { ok: true };
  } catch (err) {
    const error =
      err instanceof Error && err.message
        ? `Could not save budget: ${err.message}`
        : 'Could not save budget (storage quota or permission error).';
    lastStorageError = error;
    return { ok: false, error };
  }
}

/** Persists or clears the optional USD budget for CostDashboard. */
export function saveAgentBudgetUsd(budgetUsd: number | null, storageKey = AGENT_BUDGET_STORAGE_KEY): void {
  saveAgentBudgetUsdResult(budgetUsd, storageKey);
}
