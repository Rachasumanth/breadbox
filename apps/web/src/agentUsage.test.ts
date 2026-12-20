// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_BUDGET_STORAGE_KEY,
  AGENT_USAGE_MAX_RECORDS,
  AGENT_USAGE_STORAGE_KEY,
  clearAgentUsage,
  getLastAgentUsageStorageError,
  loadAgentBudgetUsd,
  loadAgentUsage,
  recordAgentUsage,
  saveAgentBudgetUsd,
  saveAgentBudgetUsdResult,
  subscribeAgentUsage,
} from './agentUsage';
import type { UsageRecord } from './ui/CostDashboard';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

describe('agentUsage store', () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: storage,
    });
  });

  afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
    vi.restoreAllMocks();
  });

  it('records, loads, and clears valid usage records', () => {
    const rec: UsageRecord = {
      id: 'run-1',
      timestamp: '2026-12-20T10:00:00.000Z',
      model: 'accounts/fireworks/models/deepseek-v3',
      inputTokens: 1200,
      outputTokens: 350,
      costUsd: 0.0024,
      latencyMs: 1450,
    };
    const after = recordAgentUsage(rec);
    expect(after).toEqual([rec]);
    expect(loadAgentUsage()).toEqual([rec]);
    expect(JSON.parse(storage.getItem(AGENT_USAGE_STORAGE_KEY)!)).toEqual([rec]);

    // Recording same id replaces instead of duplicating
    const updated = { ...rec, costUsd: 0.003 };
    expect(recordAgentUsage(updated)).toEqual([updated]);

    clearAgentUsage();
    expect(loadAgentUsage()).toEqual([]);
    expect(storage.getItem(AGENT_USAGE_STORAGE_KEY)).toBeNull();
  });

  it('caps stored records at 200 entries keeping the most recent', () => {
    for (let i = 0; i < AGENT_USAGE_MAX_RECORDS + 25; i++) {
      recordAgentUsage({
        id: `run-${i}`,
        timestamp: '2026-12-20T10:00:00.000Z',
        model: 'test-model',
        inputTokens: i,
        outputTokens: 10,
        costUsd: 0.001,
      });
    }
    const loaded = loadAgentUsage();
    expect(loaded.length).toBe(AGENT_USAGE_MAX_RECORDS);
    expect(loaded[0].id).toBe('run-25');
    expect(loaded[loaded.length - 1].id).toBe(`run-${AGENT_USAGE_MAX_RECORDS + 24}`);
  });

  it('rejects invalid/non-finite/negative records without poisoning storage', () => {
    recordAgentUsage({
      id: 'bad-nan',
      timestamp: '2026-12-20T10:00:00.000Z',
      model: 'm',
      inputTokens: Number.NaN,
      outputTokens: 10,
      costUsd: 0.01,
    });
    recordAgentUsage({
      id: 'bad-neg',
      timestamp: '2026-12-20T10:00:00.000Z',
      model: 'm',
      inputTokens: 10,
      outputTokens: -5,
      costUsd: 0.01,
    });
    recordAgentUsage({
      id: 'bad-model',
      timestamp: '2026-12-20T10:00:00.000Z',
      model: '   ',
      inputTokens: 10,
      outputTokens: 5,
      costUsd: 0.01,
    });
    expect(loadAgentUsage()).toEqual([]);
  });

  it('drops invalid optional latencyMs while preserving valid record fields', () => {
    recordAgentUsage({
      id: 'r-lat',
      timestamp: '2026-12-20T10:00:00.000Z',
      model: 'test-model',
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.005,
      latencyMs: Number.POSITIVE_INFINITY,
    });
    expect(loadAgentUsage()).toEqual([
      {
        id: 'r-lat',
        timestamp: '2026-12-20T10:00:00.000Z',
        model: 'test-model',
        inputTokens: 100,
        outputTokens: 50,
        costUsd: 0.005,
      },
    ]);
  });

  it('survives corrupt JSON, non-array payloads, and throwing storage', () => {
    storage.setItem(AGENT_USAGE_STORAGE_KEY, '{not-json');
    expect(loadAgentUsage()).toEqual([]);

    storage.setItem(AGENT_USAGE_STORAGE_KEY, JSON.stringify({ nope: true }));
    expect(loadAgentUsage()).toEqual([]);

    storage.setItem(
      AGENT_USAGE_STORAGE_KEY,
      JSON.stringify([
        null,
        { model: 'm', timestamp: '2026-12-20', inputTokens: 1, outputTokens: 2, costUsd: 0.1 },
        { model: 'm', timestamp: '2026-12-20', inputTokens: -1, outputTokens: 2, costUsd: 0.1 },
      ]),
    );
    expect(loadAgentUsage().length).toBe(1);

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    expect(() => loadAgentUsage()).not.toThrow();
    expect(loadAgentUsage()).toEqual([]);
    expect(() =>
      recordAgentUsage({
        timestamp: '2026-12-20',
        model: 'm',
        inputTokens: 10,
        outputTokens: 10,
        costUsd: 0.01,
      }),
    ).not.toThrow();
    expect(() => clearAgentUsage()).not.toThrow();
  });

  it('notifies subscribers on record and clear', () => {
    const spy = vi.fn();
    const unsub = subscribeAgentUsage(spy);
    recordAgentUsage({
      id: 'sub-1',
      timestamp: '2026-12-20T12:00:00.000Z',
      model: 'm',
      inputTokens: 20,
      outputTokens: 30,
      costUsd: 0.001,
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toHaveLength(1);
    clearAgentUsage();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1][0]).toEqual([]);
    unsub();
    recordAgentUsage({
      id: 'sub-2',
      timestamp: '2026-12-20T12:01:00.000Z',
      model: 'm',
      inputTokens: 5,
      outputTokens: 5,
      costUsd: 0.0001,
    });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('persists and validates optional USD budget', () => {
    expect(loadAgentBudgetUsd()).toBeNull();
    saveAgentBudgetUsd(12.5);
    expect(loadAgentBudgetUsd()).toBe(12.5);
    expect(storage.getItem(AGENT_BUDGET_STORAGE_KEY)).toBe('12.5');
    saveAgentBudgetUsd(0);
    expect(loadAgentBudgetUsd()).toBeNull();
    storage.setItem(AGENT_BUDGET_STORAGE_KEY, '-3');
    expect(loadAgentBudgetUsd()).toBeNull();
    storage.setItem(AGENT_BUDGET_STORAGE_KEY, 'abc');
    expect(loadAgentBudgetUsd()).toBeNull();
  });

  it('reports QuotaExceededError via getLastAgentUsageStorageError and saveAgentBudgetUsdResult', () => {
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    recordAgentUsage({
      id: 'q-1',
      timestamp: '2026-12-20T12:00:00.000Z',
      model: 'test-model',
      inputTokens: 10,
      outputTokens: 10,
      costUsd: 0.001,
    });
    expect(getLastAgentUsageStorageError()).toContain('QuotaExceededError');

    const res = saveAgentBudgetUsdResult(5);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('QuotaExceededError');
    expect(getLastAgentUsageStorageError()).toContain('QuotaExceededError');
  });
});
