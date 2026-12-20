// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import type { TokenUsage } from './types.js';

export interface LoopGuardResult {
  tripped: boolean;
  count: number;
  message?: string;
}

/** Detects repeated identical failing tool calls / oscillation and forces a root-cause rethink. */
export class LoopGuard {
  private counts = new Map<string, number>();
  private recent: string[] = [];
  private threshold: number;

  constructor(threshold = 3) {
    this.threshold = threshold;
  }

  static signature(toolName: string, args: unknown, verifierErrorSignature = ''): string {
    const normalized = normalize(args);
    return createHash('sha256').update(`${toolName}|${normalized}|${verifierErrorSignature}`).digest('hex').slice(0, 16);
  }

  record(toolName: string, args: unknown, ok: boolean, verifierErrorSignature = ''): LoopGuardResult {
    const sig = LoopGuard.signature(toolName, args, verifierErrorSignature);
    this.recent.push(sig);
    if (this.recent.length > 24) this.recent.shift();
    if (ok && !verifierErrorSignature) {
      this.counts.delete(sig);
      return { tripped: false, count: 0 };
    }
    const count = (this.counts.get(sig) ?? 0) + 1;
    this.counts.set(sig, count);
    if (count >= this.threshold) {
      return {
        tripped: true,
        count,
        message: `Loop guard tripped: tool "${toolName}" failed ${count} times with the same arguments and error signature. Stop and rethink the root cause before calling more tools.`,
      };
    }
    return { tripped: false, count };
  }

  /** Detect two-step oscillation between two failing actions. */
  isOscillating(): boolean {
    if (this.recent.length < 4) return false;
    const [a, b, c, d] = this.recent.slice(-4);
    return a === c && b === d && a !== b;
  }

  reset(): void {
    this.counts.clear();
    this.recent = [];
  }
}

function normalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(normalize).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${normalize(obj[k])}`)
    .join(',')}}`;
}

export interface BudgetLimits {
  /** Max agent turns per run. `Infinity` (the default) = unlimited. */
  maxTurns: number;
  /** @deprecated Token budget enforcement was removed. Kept for backwards compatibility; never stops a run. */
  maxTotalTokens: number;
  /** Cost ceiling in USD. `Infinity` (the default) = unlimited. */
  maxCostUsd: number;
  /** Per-tool-call timeout in ms. `Infinity` (the default) = no timeout (still abortable). */
  toolTimeoutMs: number;
}

export interface BudgetState {
  turns: number;
  usage: TokenUsage;
  startedAt: number;
}

export class BudgetGuard {
  readonly limits: BudgetLimits;
  private state: BudgetState;

  constructor(limits: Partial<BudgetLimits> = {}) {
    this.limits = {
      // Unlimited by default: the agent runs until it finishes, asks a question,
      // errors out, or the user stops it. Explicit finite values still enforce caps.
      maxTurns: limits.maxTurns ?? Number.POSITIVE_INFINITY,
      maxTotalTokens: limits.maxTotalTokens ?? Number.POSITIVE_INFINITY,
      maxCostUsd: limits.maxCostUsd ?? Number.POSITIVE_INFINITY,
      toolTimeoutMs: limits.toolTimeoutMs ?? Number.POSITIVE_INFINITY,
    };
    this.state = { turns: 0, usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, costUsd: 0 }, startedAt: Date.now() };
  }

  addUsage(usage: TokenUsage): void {
    this.state.usage.promptTokens += usage.promptTokens;
    this.state.usage.completionTokens += usage.completionTokens;
    this.state.usage.totalTokens += usage.totalTokens;
    this.state.usage.costUsd += usage.costUsd;
  }

  setTurns(turns: number): void {
    this.state.turns = turns;
  }

  check(signal?: AbortSignal): { ok: boolean; reason?: 'aborted' | 'max_turns' | 'token_budget' | 'cost_budget'; message?: string } {
    if (signal?.aborted) return { ok: false, reason: 'aborted', message: 'Run cancelled by user.' };
    // Explicit finite limits still stop a run; Infinity (the default) never does.
    if (Number.isFinite(this.limits.maxTurns) && this.state.turns >= this.limits.maxTurns) return { ok: false, reason: 'max_turns', message: `Reached max turns (${this.limits.maxTurns}).` };
    // Token budget enforcement is intentionally removed: token usage is still tracked via addUsage(),
    // but nothing token-related may ever stop a run.
    if (Number.isFinite(this.limits.maxCostUsd) && this.state.usage.costUsd >= this.limits.maxCostUsd) return { ok: false, reason: 'cost_budget', message: `Cost budget exceeded ($${this.state.usage.costUsd.toFixed(4)} >= $${this.limits.maxCostUsd}).` };
    return { ok: true };
  }

  usage(): TokenUsage {
    return { ...this.state.usage };
  }
  turns(): number {
    return this.state.turns;
  }
}

export async function withTimeout<T>(promise: Promise<T>, ms: number, label: string, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new Error(`Aborted before ${label}`);
  // No timeout (Infinity / 0 / NaN): the call runs until it settles or the run is aborted.
  if (!Number.isFinite(ms) || ms <= 0) {
    if (!signal) return promise;
    return Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error(`Tool "${label}" aborted`)), { once: true });
      }),
    ]);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortHandler: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Tool "${label}" timed out after ${ms} ms`)), ms);
        if (signal) {
          abortHandler = () => reject(new Error(`Tool "${label}" aborted`));
          signal.addEventListener('abort', abortHandler, { once: true });
        }
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
  }
}

export function withExponentialBackoff<T>(fn: (attempt: number) => Promise<T>, opts: { maxAttempts?: number; baseMs?: number; maxMs?: number; signal?: AbortSignal; onRetry?: (attempt: number, err: Error, delayMs: number) => void } = {}): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 4;
  const baseMs = opts.baseMs ?? 500;
  const maxMs = opts.maxMs ?? 8000;
  return (async () => {
    let lastErr: Error | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (opts.signal?.aborted) throw new Error('Aborted');
      try {
        return await fn(attempt);
      } catch (e) {
        lastErr = e as Error;
        const msg = lastErr.message ?? '';
        const retryable = /\b(429|500|502|503|504)\b|rate.?limit|timeout|ECONNRESET|ETIMEDOUT|EPIPE|UND_ERR_SOCKET|socket hang up|input stream|premature close|terminated|fetch failed/i.test(msg);
        if (!retryable || attempt === maxAttempts) throw lastErr;
        const delay = Math.min(maxMs, baseMs * 2 ** (attempt - 1)) + Math.floor(Math.random() * 100);
        opts.onRetry?.(attempt, lastErr, delay);
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, delay);
          opts.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new Error('Aborted'));
          }, { once: true });
        });
      }
    }
    throw lastErr ?? new Error('Request failed');
  })();
}
