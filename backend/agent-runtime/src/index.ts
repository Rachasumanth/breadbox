// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { catalog as defaultCatalog } from '@breadbox/catalog';
import { registerAgentCommandRoutes, expandAgentPrompt, normalizeGoal, listAgentSkills } from './commands.js';
import {
  runBreadboxAgent,
  createArenaProviders,
  createFireworksProvider,
  LocalFallbackProvider,
  parseArenaApiKeys,
  resolveRequestTimeoutMs,
  SequentialProvider,
  type AgentAttachment,
  type AgentEvent,
  type AgentMode,
  type AgentProjectSnapshot,
  type ModelProvider,
  type StagedProposal,
} from '@breadbox/agent-sdk';

export interface AgentRuntimeUser {
  id?: string;
  email?: string | null;
  verifiedEmail?: boolean;
  isAnonymous?: boolean;
}

export interface AgentRuntimeOptions {
  catalog?: typeof defaultCatalog;
  env?: NodeJS.ProcessEnv;
  getUser?: (req: any) => AgentRuntimeUser | null;
  /** Optional deployment-specific authorization override for shared skill mutations. */
  canManageSkills?: (user: AgentRuntimeUser, req: any) => boolean;
  /** Optional provider factory override (used by tests to script model responses). */
  resolveProvider?: (env: NodeJS.ProcessEnv, requested?: string) => ModelProvider;
}

export interface AgentHistoryEntry {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentRunRequestBody {
  prompt?: string;
  snapshot?: AgentProjectSnapshot;
  doc?: AgentProjectSnapshot['doc'];
  mode?: AgentMode;
  activeTab?: string;
  selection?: string | null;
  modelTier?: 'fast' | 'reasoning';
  provider?: string;
  /** Persistent goal automatically included in every run until cleared (max 500 chars). */
  goal?: string;
  maxTurns?: number;
  /** Maximum cumulative prompt + completion tokens for this run. */
  maxTotalTokens?: number;
  maxCostUsd?: number;
  sessionId?: string;
  history?: AgentHistoryEntry[];
  attachments?: unknown;
  /** Optional explicitly pinned/selected skill ids from the user/UI. */
  skills?: string[];
  stream?: boolean;
}

interface PendingScreenshot {
  resolve: (res: { ok: boolean; dataUrl?: string; view?: string; error?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface StreamEvent {
  seq: number;
  event: AgentEvent;
}

interface StreamSubscriber {
  raw: ServerResponse;
  nextSeq: number;
  pump: ReturnType<typeof setInterval>;
  heartbeat: ReturnType<typeof setInterval>;
  closed: boolean;
}

interface ActiveRun {
  sessionId: string;
  ownerId: string;
  abort: AbortController;
  steerQueue: string[];
  pendingScreenshots: Map<string, PendingScreenshot>;
  startedAt: number;
  /** Fastify-derived peer IP for the shared anonymous/unverified concurrency cap. */
  guestIp?: string;
  /** Capped event log for GET /api/agent/session/:id polling. */
  events: AgentEvent[];
  /** Ordered, seq-tagged SSE replay log (shadow-coalesced and capped). */
  streamLog: StreamEvent[];
  /** Highest sequence number assigned to an SSE event in this run. */
  seq: number;
  subscribers: Set<StreamSubscriber>;
  disconnectTimer?: ReturnType<typeof setTimeout>;
  finished: boolean;
  proposalEmitted: boolean;
  doneEmitted: boolean;
  completion: Promise<void>;
}

interface CompletedRun {
  proposal: StagedProposal;
  completedAt: number;
  ownerId: string;
  /** Replay log retained so a dropped client can still collect the final result. */
  streamLog: StreamEvent[];
  seq: number;
}

const DEFAULT_MAX_ACTIVE_RUNS_PER_USER = 2;
const DEFAULT_GUEST_IP_MAX_ACTIVE_RUNS = 2;
const DEFAULT_MAX_TURNS = 100;
const DEFAULT_MAX_TOTAL_TOKENS = 4_000_000;
const DEFAULT_MAX_COST_USD = 5;
const DEFAULT_GUEST_MAX_TURNS = 60;
const DEFAULT_GUEST_MAX_TOTAL_TOKENS = 2_000_000;
const DEFAULT_GUEST_MAX_COST_USD = 1;
const MAX_TURNS_CEILING = 100_000;
const MAX_TOTAL_TOKENS_CEILING = 10_000_000;
const MAX_COST_CEILING_USD = 1_000;
const MAX_COMPLETED_RUNS = 100;
const COMPLETED_TTL_MS = 30 * 60 * 1000;
const MAX_STREAM_LOG_EVENTS = 5_000;
const MAX_COMPLETED_STREAM_EVENTS = 500;
const DEFAULT_DISCONNECT_GRACE_MS = 120_000;
const SSE_PUMP_INTERVAL_MS = 35;
const SSE_HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;
const MAX_HISTORY_ENTRIES = 40;
const MAX_HISTORY_CONTENT_CHARS = 8000;
const MAX_SESSION_ID_CHARS = 100;
const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_NAME_CHARS = 200;
const MAX_ATTACHMENT_MIME_CHARS = 100;
const MAX_ATTACHMENT_IMAGE_DATA_URL_CHARS = 6_000_000;
const MAX_ATTACHMENT_FILE_TEXT_CHARS = 100_000;
const MAX_ATTACHMENTS_TOTAL_CHARS = 8 * 1024 * 1024;
const ALLOWED_PROVIDERS = new Set(['auto', 'fireworks', 'arena', 'local']);
const ALLOWED_MODES = new Set<AgentMode>(['guide', 'cobuild', 'autopilot']);
const DATA_DIR = resolve(import.meta.dirname, '../../../.data');

export interface RunLimits {
  maxTurns: number;
  maxTotalTokens: number;
  maxCostUsd: number;
}

export interface ParseRunLimitsOptions {
  env?: NodeJS.ProcessEnv;
  /** Anonymous and unverified sessions use the lower guest ceilings. */
  guest?: boolean;
}

function finitePositive(value: unknown): number | undefined {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function envLimit(env: NodeJS.ProcessEnv, key: string, fallback: number, ceiling: number): number {
  return Math.min(finitePositive(env[key]) ?? fallback, ceiling);
}

/**
 * Resolve finite server-enforced run budgets. Client values may lower, but never
 * raise, the configured ceiling for their role. Missing/invalid/non-positive
 * values select the role default rather than disabling budget enforcement.
 */
export function parseRunLimits(
  body: { maxTurns?: unknown; maxTotalTokens?: unknown; maxCostUsd?: unknown },
  options: ParseRunLimitsOptions = {},
): RunLimits {
  const env = options.env ?? {};
  const globalTurns = envLimit(env, 'AGENT_MAX_TURNS', DEFAULT_MAX_TURNS, MAX_TURNS_CEILING);
  const globalTokens = envLimit(env, 'AGENT_MAX_TOTAL_TOKENS', DEFAULT_MAX_TOTAL_TOKENS, MAX_TOTAL_TOKENS_CEILING);
  const globalCost = envLimit(env, 'AGENT_MAX_COST_USD', DEFAULT_MAX_COST_USD, MAX_COST_CEILING_USD);
  const turnCeiling = options.guest
    ? Math.min(globalTurns, envLimit(env, 'AGENT_GUEST_MAX_TURNS', DEFAULT_GUEST_MAX_TURNS, MAX_TURNS_CEILING))
    : globalTurns;
  const tokenCeiling = options.guest
    ? Math.min(globalTokens, envLimit(env, 'AGENT_GUEST_MAX_TOTAL_TOKENS', DEFAULT_GUEST_MAX_TOTAL_TOKENS, MAX_TOTAL_TOKENS_CEILING))
    : globalTokens;
  const costCeiling = options.guest
    ? Math.min(globalCost, envLimit(env, 'AGENT_GUEST_MAX_COST_USD', DEFAULT_GUEST_MAX_COST_USD, MAX_COST_CEILING_USD))
    : globalCost;
  const requestedTurns = finitePositive(body.maxTurns);
  const requestedTokens = finitePositive(body.maxTotalTokens);
  const requestedCost = finitePositive(body.maxCostUsd);
  return {
    maxTurns: Math.max(1, Math.floor(Math.min(requestedTurns ?? turnCeiling, turnCeiling))),
    maxTotalTokens: Math.max(1, Math.floor(Math.min(requestedTokens ?? tokenCeiling, tokenCeiling))),
    maxCostUsd: Math.min(requestedCost ?? costCeiling, costCeiling),
  };
}

function activeRunLimit(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  return Math.max(1, Math.floor(envLimit(env, key, fallback, 1_000)));
}

function sanitizeHistory(raw: unknown): AgentHistoryEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const entries: AgentHistoryEntry[] = [];
  for (const item of raw.slice(-MAX_HISTORY_ENTRIES)) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if (role !== 'user' && role !== 'assistant') continue;
    if (typeof content !== 'string') continue;
    const trimmed = content.trim().slice(0, MAX_HISTORY_CONTENT_CHARS);
    if (!trimmed) continue;
    entries.push({ role, content: trimmed });
  }
  return entries;
}

function sanitizeAttachments(raw: unknown): { ok: true; attachments?: AgentAttachment[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true };
  if (!Array.isArray(raw)) return { ok: false, error: 'attachments must be an array' };
  if (raw.length === 0) return { ok: true };
  if (raw.length > MAX_ATTACHMENTS) return { ok: false, error: `Too many attachments (max ${MAX_ATTACHMENTS})` };
  const attachments: AgentAttachment[] = [];
  let totalChars = 0;
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `Attachment ${i + 1} is malformed` };
    }
    const rec = item as Record<string, unknown>;
    const kind = rec.kind;
    if (kind !== 'image' && kind !== 'file') {
      return { ok: false, error: `Attachment ${i + 1} has an invalid kind` };
    }
    if (typeof rec.name !== 'string' || typeof rec.mime !== 'string') {
      return { ok: false, error: `Attachment ${i + 1} must include string name and mime` };
    }
    const name = rec.name.slice(0, MAX_ATTACHMENT_NAME_CHARS);
    const mime = rec.mime.slice(0, MAX_ATTACHMENT_MIME_CHARS);
    const size = typeof rec.size === 'number' && Number.isFinite(rec.size) ? Math.max(0, Math.floor(rec.size)) : undefined;
    if (kind === 'image') {
      if (typeof rec.dataUrl !== 'string' || !rec.dataUrl.startsWith('data:image/')) {
        return { ok: false, error: `Image attachment ${i + 1} requires a data:image/... URL` };
      }
      if (rec.dataUrl.length > MAX_ATTACHMENT_IMAGE_DATA_URL_CHARS) {
        return { ok: false, error: `Image attachment ${i + 1} is too large` };
      }
      totalChars += rec.dataUrl.length + name.length + mime.length;
      attachments.push({ kind, name, mime, dataUrl: rec.dataUrl, ...(size !== undefined ? { size } : {}) });
    } else {
      if (typeof rec.text !== 'string') {
        return { ok: false, error: `File attachment ${i + 1} requires text content` };
      }
      if (rec.text.length > MAX_ATTACHMENT_FILE_TEXT_CHARS) {
        return { ok: false, error: `File attachment ${i + 1} is too large (max ${MAX_ATTACHMENT_FILE_TEXT_CHARS} chars)` };
      }
      totalChars += rec.text.length + name.length + mime.length;
      attachments.push({ kind, name, mime, text: rec.text, ...(size !== undefined ? { size } : {}) });
    }
    if (totalChars > MAX_ATTACHMENTS_TOTAL_CHARS) {
      return { ok: false, error: 'Attachments are too large in total (max 8 MB)' };
    }
  }
  return { ok: true, attachments };
}

function ownerIdFor(user: { id?: string; email?: string | null } | null | undefined): string | null {
  if (!user) return null;
  if (typeof user.id === 'string' && user.id.trim()) return user.id.trim();
  if (typeof user.email === 'string' && user.email.trim()) return `email:${user.email.trim()}`;
  return null;
}

export class FallbackModelProvider implements ModelProvider {
  readonly name = 'auto';
  private primaries: ModelProvider[];
  private fallback = new LocalFallbackProvider();
  /** Error message from the most recent remote-provider failure that triggered local fallback. */
  lastFallbackError?: string;
  /** Which provider actually served the most recent completion request. */
  lastProviderUsed: 'primary' | 'fallback' | 'none' = 'none';
  /** Name of the primary provider that last served a request (e.g. fireworks / arena). */
  lastPrimaryName?: string;

  /** Optional callback invoked whenever all remote providers fail and local fallback is used. */
  onFallback?: (info: { reason: string; failures: string[] }) => void;

  constructor(primary: ModelProvider | Array<ModelProvider | null | undefined> | null) {
    const list = Array.isArray(primary) ? primary : [primary];
    this.primaries = list.filter((p): p is ModelProvider => !!p);
  }

  get usedFallback(): boolean {
    return this.lastProviderUsed === 'fallback';
  }

  resolveModel(tier: 'fast' | 'reasoning'): string {
    for (const p of this.primaries) {
      if (p.resolveModel) return p.resolveModel(tier);
    }
    return this.fallback.name;
  }

  async complete(req: Parameters<ModelProvider['complete']>[0]) {
    if (this.primaries.length === 0) {
      this.lastProviderUsed = 'fallback';
      this.lastFallbackError = undefined;
      return this.fallback.complete(req);
    }
    const failures: string[] = [];
    let nonFallbackError: Error | undefined;
    for (const primary of this.primaries) {
      try {
        const res = await primary.complete(req);
        this.lastProviderUsed = 'primary';
        this.lastFallbackError = undefined;
        this.lastPrimaryName = primary.name;
        return res;
      } catch (e) {
        // User cancellation must stop the run — never silently fall back to the local provider.
        if (req.signal?.aborted) throw e;
        const err = e instanceof Error ? e : new Error(String(e));
        const message = String(err.message ?? e);
        this.lastFallbackError = message.slice(0, 120);
        failures.push(`${primary.name}: ${message.slice(0, 120)}`);
        // Do NOT silently swallow HTTP 400 schema / bad-request errors into LocalFallbackProvider.
        if (/\b(?:API error|HTTP)\s+400\b|\bstatus[:\s]+400\b|\b400\s+Bad Request\b/i.test(message)) {
          nonFallbackError = err;
        }
      }
    }
    if (nonFallbackError) {
      this.lastProviderUsed = 'none';
      throw nonFallbackError;
    }
    // All remote providers failed with transient/auth/availability errors — fall back visibly.
    this.lastProviderUsed = 'fallback';
    const why = failures.join('; ').slice(0, 240);
    this.onFallback?.({ reason: why, failures });
    const res = await this.fallback.complete(req);
    return {
      ...res,
      model: `${res.model}${why ? ` (fallback after ${why})` : ''}`,
    };
  }
}

const TOKEN_BUDGET_ERROR = 'Agent token budget exhausted.';

/** Runtime-side token enforcement; the SDK currently accepts but does not enforce this option. */
class TokenBudgetModelProvider implements ModelProvider {
  readonly name: string;
  private usedTokens = 0;
  private notified = false;
  exceeded = false;

  constructor(
    private readonly delegate: ModelProvider,
    private readonly maxTotalTokens: number,
    private readonly onExceeded: () => void,
  ) {
    this.name = delegate.name;
  }

  resolveModel(tier: 'fast' | 'reasoning'): string {
    return this.delegate.resolveModel?.(tier) ?? this.delegate.name;
  }

  private markExceeded(): void {
    this.exceeded = true;
    if (this.notified) return;
    this.notified = true;
    this.onExceeded();
  }

  async complete(req: Parameters<ModelProvider['complete']>[0]): ReturnType<ModelProvider['complete']> {
    if (this.usedTokens >= this.maxTotalTokens) {
      this.markExceeded();
      throw new Error(TOKEN_BUDGET_ERROR);
    }
    const response = await this.delegate.complete(req);
    const tokens = response.usage?.totalTokens;
    if (Number.isFinite(tokens) && tokens > 0) this.usedTokens += tokens;
    return response;
  }
}

function tokenBudgetProposal(proposal: StagedProposal): StagedProposal {
  // Never corrupt a proposal whose verifiers already passed with zero subsequent mutations.
  if (proposal.verifiers.pass && proposal.verifiers.results.length > 0 && proposal.verifiers.errors.length === 0) {
    return {
      ...proposal,
      stopReason: 'token_budget',
      error: undefined,
    };
  }
  const hasChanges = proposal.diff?.hasChanges ?? false;
  const cleanedErrors = proposal.verifiers.errors.map((err) => {
    if (err.includes(TOKEN_BUDGET_ERROR)) {
      return hasChanges
        ? 'Token budget reached before final verification — staged changes are not verified.'
        : 'Token budget reached before completing the task (no changes were staged).';
    }
    return err;
  });
  return {
    ...proposal,
    stopReason: 'token_budget',
    error: undefined,
    verifiers: { ...proposal.verifiers, errors: cleanedErrors },
  };
}

/** Resolve dynamic model IDs and request timeout strictly from environment variables. */
export function resolveAgentModels(env: NodeJS.ProcessEnv = process.env): {
  fireworksModel: string | null;
  fireworksReasoningModel: string | null;
  fireworksVisionModel: string | null;
  arenaModel: string | null;
  arenaReasoningModel: string | null;
  arenaVisionModel: string | null;
  requestTimeoutMs: number;
} {
  const fireworksModel = env.FIREWORKS_MODEL?.trim() || null;
  const fireworksReasoningModel = env.FIREWORKS_MODEL_FRONTIER?.trim() || fireworksModel;
  const fireworksVisionModel = env.FIREWORKS_MODEL_VISION?.trim() || fireworksModel;
  const arenaModel = env.ARENA_MODEL?.trim() || null;
  const arenaReasoningModel = env.ARENA_MODEL_REASONING?.trim() || arenaModel;
  const arenaVisionModel = env.ARENA_MODEL_VISION?.trim() || arenaModel;
  return {
    fireworksModel,
    fireworksReasoningModel,
    fireworksVisionModel,
    arenaModel,
    arenaReasoningModel,
    arenaVisionModel,
    requestTimeoutMs: resolveRequestTimeoutMs(undefined, env),
  };
}

export function resolveAgentProvider(env: NodeJS.ProcessEnv, requested?: string): ModelProvider {
  const candidate = requested ?? env.AGENT_PROVIDER ?? 'auto';
  const mode = ALLOWED_PROVIDERS.has(candidate) ? candidate : 'auto';
  if (mode === 'local') return new LocalFallbackProvider();
  const models = resolveAgentModels(env);
  const fireworksKey = env.FIREWORKS_API_KEY?.trim();
  const fireworks = fireworksKey && models.fireworksModel
    ? createFireworksProvider({
        apiKey: fireworksKey,
        baseUrl: env.FIREWORKS_BASE_URL?.trim() || undefined,
        model: models.fireworksModel,
        reasoningModel: models.fireworksReasoningModel ?? undefined,
        visionModel: models.fireworksVisionModel ?? undefined,
        timeoutMs: models.requestTimeoutMs,
      })
    : null;
  if (mode === 'fireworks') return fireworks ?? new LocalFallbackProvider();
  // Arena AI keys, tried in order behind (or instead of) Fireworks.
  const arenaProviders = createArenaProviders(env);
  if (mode === 'arena') {
    return arenaProviders.length > 0 ? new SequentialProvider(arenaProviders) : new LocalFallbackProvider();
  }
  // auto: Fireworks → Arena (per key) → local deterministic fallback.
  const primaries = [fireworks, ...arenaProviders].filter((p): p is ModelProvider => !!p);
  if (primaries.length === 0) return new LocalFallbackProvider();
  return new FallbackModelProvider(primaries);
}

export function registerAgentRuntime(
  app: FastifyInstance,
  opts: AgentRuntimeOptions = {},
): { activeRuns: Map<string, ActiveRun>; closeActiveRuns: (reason?: string) => void } {
  const env = opts.env ?? process.env;
  const catalog = opts.catalog ?? defaultCatalog;
  const activeRuns = new Map<string, ActiveRun>();
  const activeStreams = new Set<(reason?: string) => void>();
  const completedRuns = new Map<string, CompletedRun>();
  const disconnectGraceMs = Math.max(
    10,
    Math.min(10 * 60_000, Math.floor(finitePositive(env.AGENT_DISCONNECT_GRACE_MS) ?? DEFAULT_DISCONNECT_GRACE_MS)),
  );
  const closeActiveRuns = (reason = 'Server restarting — please retry.') => {
    for (const closeStream of [...activeStreams]) {
      try {
        closeStream(reason);
      } catch {
        /* ignore stream teardown errors */
      }
    }
    for (const run of [...activeRuns.values()]) {
      try {
        if (run.disconnectTimer) {
          clearTimeout(run.disconnectTimer);
          run.disconnectTimer = undefined;
        }
        run.abort.abort();
      } catch {
        /* ignore abort errors */
      }
    }
  };
  const getUser = opts.getUser ?? (() => null);
  const providerFactory = opts.resolveProvider ?? resolveAgentProvider;
  const maxActiveRunsPerUser = activeRunLimit(env, 'AGENT_MAX_ACTIVE_RUNS', DEFAULT_MAX_ACTIVE_RUNS_PER_USER);
  const guestMaxActiveRunsPerUser = Math.min(
    maxActiveRunsPerUser,
    activeRunLimit(env, 'AGENT_GUEST_MAX_ACTIVE_RUNS', DEFAULT_MAX_ACTIVE_RUNS_PER_USER),
  );
  const guestIpMaxActiveRuns = activeRunLimit(env, 'AGENT_GUEST_IP_MAX_ACTIVE_RUNS', DEFAULT_GUEST_IP_MAX_ACTIVE_RUNS);
  // Skill-library routes + best-effort dynamic skill loading at startup.
  registerAgentCommandRoutes(app, { dataDir: DATA_DIR, getUser, ...(opts.canManageSkills ? { canManageSkills: opts.canManageSkills } : {}) });

  const pruneCompletedRuns = () => {
    const now = Date.now();
    for (const [id, entry] of completedRuns) {
      if (now - entry.completedAt > COMPLETED_TTL_MS) completedRuns.delete(id);
    }
    while (completedRuns.size > MAX_COMPLETED_RUNS) {
      const first = completedRuns.keys().next().value;
      if (first === undefined) break;
      completedRuns.delete(first);
    }
  };

  const writeSseEvent = (raw: ServerResponse, seq: number, ev: AgentEvent): boolean => {
    if (raw.writableEnded || raw.destroyed) return false;
    try {
      raw.write(`event: ${ev.type}\nid: ${seq}\ndata: ${JSON.stringify(ev)}\n\n`);
      return true;
    } catch {
      return false;
    }
  };

  const findFirstSeqIndex = (log: StreamEvent[], minSeq: number): number => {
    let lo = 0;
    let hi = log.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (log[mid].seq < minSeq) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const parseAfterSeq = (value: unknown): number => {
    const raw = Array.isArray(value) ? value[0] : value;
    const parsed = Number.parseInt(String(raw ?? ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };

  const startSseResponse = (raw: ServerResponse) => {
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
  };

  const endSseWithError = (raw: ServerResponse, message: string) => {
    if (raw.writableEnded || raw.destroyed) return;
    try {
      raw.write(`event: error\ndata: ${JSON.stringify({ type: 'error', message })}\n\n`);
      raw.end();
    } catch {
      /* ignore writes to closed sockets */
    }
  };

  const scheduleDisconnectAbort = (run: ActiveRun) => {
    if (run.finished || run.disconnectTimer) return;
    run.disconnectTimer = setTimeout(() => {
      run.disconnectTimer = undefined;
      if (run.finished || run.subscribers.size > 0) return;
      // No client reconnected inside the grace window — stop the run so an
      // abandoned stream does not keep burning model tokens.
      run.abort.abort();
    }, disconnectGraceMs);
    run.disconnectTimer.unref?.();
  };

  const attachSseSubscriber = (
    run: ActiveRun,
    raw: ServerResponse,
    afterSeq: number,
  ): { sub: StreamSubscriber; drain: () => void; cleanup: () => void } => {
    if (run.disconnectTimer) {
      clearTimeout(run.disconnectTimer);
      run.disconnectTimer = undefined;
    }
    const safeAfter = afterSeq > 0 ? Math.min(Math.floor(afterSeq), run.seq) : 0;
    const sub: StreamSubscriber = {
      raw,
      nextSeq: safeAfter + 1,
      pump: undefined as unknown as ReturnType<typeof setInterval>,
      heartbeat: undefined as unknown as ReturnType<typeof setInterval>,
      closed: false,
    };
    run.subscribers.add(sub);

    const cleanup = () => {
      if (sub.closed) return;
      sub.closed = true;
      clearInterval(sub.pump);
      clearInterval(sub.heartbeat);
      run.subscribers.delete(sub);
      if (!run.finished && run.subscribers.size === 0) scheduleDisconnectAbort(run);
    };

    const drain = () => {
      if (sub.closed) return;
      if (raw.writableEnded || raw.destroyed) {
        cleanup();
        return;
      }
      let idx = findFirstSeqIndex(run.streamLog, sub.nextSeq);
      if (idx === run.streamLog.length) return;
      if (run.streamLog[idx].seq > sub.nextSeq) {
        // Earlier events fell out of the capped replay window; resume from the
        // oldest event still available instead of stalling the subscriber.
        sub.nextSeq = run.streamLog[idx].seq;
      }
      for (; idx < run.streamLog.length; idx++) {
        const entry = run.streamLog[idx];
        if (entry.seq < sub.nextSeq) continue;
        if (!writeSseEvent(raw, entry.seq, entry.event)) {
          cleanup();
          return;
        }
        sub.nextSeq = entry.seq + 1;
      }
    };

    sub.pump = setInterval(drain, SSE_PUMP_INTERVAL_MS);
    sub.heartbeat = setInterval(() => {
      if (sub.closed) return;
      if (raw.writableEnded || raw.destroyed) {
        cleanup();
        return;
      }
      try {
        raw.write(': keepalive\n\n');
      } catch {
        cleanup();
      }
    }, SSE_HEARTBEAT_INTERVAL_MS);
    raw.on('close', cleanup);
    drain();
    return { sub, drain, cleanup };
  };

  const requireOwner = (req: any): { user: NonNullable<ReturnType<typeof getUser>>; ownerId: string } | null => {
    const user = getUser(req);
    if (!user) return null;
    return { user, ownerId: ownerIdFor(user) ?? 'session' };
  };

  app.get('/api/agent/health', async () => {
    const models = resolveAgentModels(env);
    const configured = !!(env.FIREWORKS_API_KEY?.trim() && models.fireworksModel);
    const arenaKeys = parseArenaApiKeys(env);
    const remoteConfigured = configured || arenaKeys.length > 0;
    const fallbackChain = [
      ...(configured ? ['fireworks'] : []),
      ...(arenaKeys.length > 0 ? [`arena ×${arenaKeys.length}`] : []),
      'local',
    ];
    return {
      ok: true,
      provider: env.AGENT_PROVIDER ?? (remoteConfigured ? 'auto' : 'local'),
      fireworksConfigured: configured,
      arenaConfigured: arenaKeys.length > 0,
      arenaKeys: arenaKeys.length,
      arenaModel: models.arenaModel,
      arenaModelReasoning: models.arenaReasoningModel,
      arenaModelVision: models.arenaVisionModel,
      fallbackChain,
      model: models.fireworksModel,
      modelFrontier: models.fireworksReasoningModel,
      modelVision: models.fireworksVisionModel,
      requestTimeoutMs: models.requestTimeoutMs,
      skills: ['hardware-architect', 'cad-engineer', 'wiring-engineer', 'firmware-vibecoder', 'sim-debugger', 'rl-trainer'],
      budgets: {
        verified: parseRunLimits({}, { env }),
        guest: parseRunLimits({}, { env, guest: true }),
      },
      activeRuns: activeRuns.size,
    };
  });

  app.post('/api/agent/run', async (req, reply) => {
    const auth = requireOwner(req);
    if (!auth) return reply.code(401).send({ error: 'A session is required to run the agent', code: 'AUTH_REQUIRED' });
    const authUser = auth.user;
    const ownerId = auth.ownerId;
    const guest = authUser.verifiedEmail !== true || authUser.isAnonymous === true;
    // Fastify derives req.ip from the socket (and trusted proxy config when enabled).
    // Never trust a client-supplied forwarding header directly for this security cap.
    const guestIp = guest ? String(req.ip ?? req.socket?.remoteAddress ?? 'unknown') : undefined;

    const body = (req.body ?? {}) as AgentRunRequestBody;
    const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    // Slash-command expansion: persistent /goal directive + `/swarm` prefix → Auto-Pilot swarm directive.
    const goal = normalizeGoal(body.goal);
    const expanded = expandAgentPrompt({ prompt: rawPrompt, goal });
    const prompt = expanded.prompt;
    let snapshot: AgentProjectSnapshot | undefined;
    if (
      body.snapshot &&
      typeof body.snapshot === 'object' &&
      !Array.isArray(body.snapshot) &&
      body.snapshot.doc &&
      typeof body.snapshot.doc === 'object' &&
      !Array.isArray(body.snapshot.doc)
    ) {
      snapshot = body.snapshot;
    } else if (body.doc && typeof body.doc === 'object' && !Array.isArray(body.doc)) {
      snapshot = { doc: body.doc };
    }
    if (!prompt || !snapshot?.doc) {
      return reply.code(400).send({ error: 'Missing prompt or project snapshot', code: 'INVALID_REQUEST' });
    }
    let snapshotBytes: number;
    try {
      snapshotBytes = Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
    } catch {
      return reply.code(400).send({ error: 'Invalid project snapshot', code: 'INVALID_REQUEST' });
    }
    if (snapshotBytes > MAX_SNAPSHOT_BYTES) {
      return reply.code(413).send({ error: 'Project snapshot is too large (max 8 MB)', code: 'SNAPSHOT_TOO_LARGE' });
    }
    const sanitizedAttachments = sanitizeAttachments(body.attachments);
    if (!sanitizedAttachments.ok) {
      return reply.code(400).send({ error: sanitizedAttachments.error, code: 'INVALID_ATTACHMENTS' });
    }

    const rawSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const sessionId =
      rawSessionId && rawSessionId.length <= MAX_SESSION_ID_CHARS && /^[A-Za-z0-9._:-]+$/.test(rawSessionId)
        ? rawSessionId
        : `sess_${randomUUID().slice(0, 8)}`;

    const existing = activeRuns.get(sessionId);
    if (existing && existing.ownerId !== ownerId) {
      return reply.code(403).send({ error: 'Session belongs to another user', code: 'FORBIDDEN' });
    }
    pruneCompletedRuns();
    const completedExisting = completedRuns.get(sessionId);
    if (!existing && completedExisting && completedExisting.ownerId !== ownerId) {
      return reply.code(403).send({ error: 'Session belongs to another user', code: 'FORBIDDEN' });
    }
    const otherRuns = [...activeRuns.values()].filter((r) => r.sessionId !== sessionId);
    const perUserLimit = guest ? guestMaxActiveRunsPerUser : maxActiveRunsPerUser;
    const otherActiveCount = otherRuns.filter((r) => r.ownerId === ownerId).length;
    if (otherActiveCount >= perUserLimit) {
      return reply.code(429).send({
        error: `Too many active agent runs for this user (max ${perUserLimit}). Stop an active run before starting another.`,
        code: 'TOO_MANY_ACTIVE_RUNS',
      });
    }
    // A fresh guest cookie must not reset the concurrency allowance. Apply a
    // second, shared per-IP cap across all anonymous/unverified guest identities.
    const guestIpActiveCount = guestIp ? otherRuns.filter((r) => r.guestIp === guestIp).length : 0;
    if (guestIp && guestIpActiveCount >= guestIpMaxActiveRuns) {
      return reply.code(429).send({
        error: `Too many active guest agent runs from this network (max ${guestIpMaxActiveRuns}). Stop an active run before starting another.`,
        code: 'TOO_MANY_ACTIVE_RUNS',
      });
    }
    // Reusing a sessionId for a follow-up replaces the previous active entry.
    if (existing) existing.abort.abort();

    const abort = new AbortController();
    let resolveCompletion!: () => void;
    const run: ActiveRun = {
      sessionId,
      ownerId,
      abort,
      steerQueue: [],
      pendingScreenshots: new Map(),
      startedAt: Date.now(),
      ...(guestIp ? { guestIp } : {}),
      events: [],
      streamLog: [],
      seq: 0,
      subscribers: new Set(),
      finished: false,
      proposalEmitted: false,
      doneEmitted: false,
      completion: new Promise<void>((resolve) => {
        resolveCompletion = resolve;
      }),
    };
    activeRuns.set(sessionId, run);
    // The session event is the first replayable frame so a reconnecting client
    // (or one that missed the opening frame) always learns the session id.
    run.streamLog.push({ seq: ++run.seq, event: { type: 'session', sessionId } });

    const requestedProvider = typeof body.provider === 'string' && ALLOWED_PROVIDERS.has(body.provider) ? body.provider : undefined;
    const baseProvider = providerFactory(env, requestedProvider);
    let mode: AgentMode = typeof body.mode === 'string' && ALLOWED_MODES.has(body.mode) ? body.mode : 'cobuild';
    const modelTier = body.modelTier === 'fast' || body.modelTier === 'reasoning' ? body.modelTier : undefined;
    const { maxTurns, maxTotalTokens, maxCostUsd } = parseRunLimits(body, { env, guest });
    // Cumulative totalTokens re-counts cached prompt context every turn, so normal runs are
    // governed by maxTurns and real dollar spend (maxCostUsd) instead of hard-stopping on
    // cached token volume. Explicit request/env token caps still enforce strictly.
    const hasExplicitTokenCap =
      finitePositive(body.maxTotalTokens) !== undefined ||
      finitePositive(env.AGENT_MAX_TOTAL_TOKENS) !== undefined ||
      (guest && finitePositive(env.AGENT_GUEST_MAX_TOTAL_TOKENS) !== undefined);
    const budgetProvider = hasExplicitTokenCap
      ? new TokenBudgetModelProvider(baseProvider, maxTotalTokens, () => {
          onEvent({ type: 'guard', kind: 'budget', message: `Reached max total tokens (${maxTotalTokens}).` });
        })
      : null;
    const provider: ModelProvider = budgetProvider ?? baseProvider;
    const isTokenExceeded = () => Boolean(budgetProvider?.exceeded);
    if (expanded.swarm) {
      // `/swarm <task>` → Auto-Pilot specialist-team execution (honors explicit maxTurns).
      mode = 'autopilot';
    }
    const history = sanitizeHistory(body.history);
    const rlApiBaseUrl = env.RL_ENGINE_URL ?? 'http://127.0.0.1:8000';
    const stream = body.stream !== false && !String(req.headers.accept ?? '').includes('application/json');

    const appendStreamEvent = (event: AgentEvent) => {
      if (event.type === 'proposal') run.proposalEmitted = true;
      if (event.type === 'done') run.doneEmitted = true;
      if (event.type === 'shadow') {
        // Live shadow snapshots are large and cumulative: only the newest one
        // matters for live sync or reconnect, so supersede any earlier shadow.
        for (let i = run.streamLog.length - 1; i >= 0; i--) {
          if (run.streamLog[i].event.type === 'shadow') run.streamLog.splice(i, 1);
        }
      }
      run.streamLog.push({ seq: ++run.seq, event });
      if (run.streamLog.length > MAX_STREAM_LOG_EVENTS) {
        run.streamLog.splice(0, run.streamLog.length - MAX_STREAM_LOG_EVENTS);
      }
    };

    const onEvent = (ev: AgentEvent) => {
      // Token exhaustion is an expected budget stop, not a model-provider failure.
      if (ev.type === 'error' && ev.code === 'ERR_MODEL' && isTokenExceeded() && ev.message === TOKEN_BUDGET_ERROR) return;
      const event: AgentEvent = ev.type === 'proposal' && isTokenExceeded() ? { ...ev, proposal: tokenBudgetProposal(ev.proposal) } : ev;
      if (event.type === 'shadow') {
        // Keep large shadow snapshots out of the capped polling log, but include
        // them (coalesced) in the SSE replay log.
        appendStreamEvent(event);
        return;
      }
      run.events.push(event);
      if (run.events.length > 400) run.events.shift();
      // The runtime seeds the replay log with the opening session frame so a
      // client always has it; skip the SDK's duplicate copy on the wire.
      if (event.type === 'session' && event.sessionId === sessionId) return;
      appendStreamEvent(event);
    };

    if (baseProvider instanceof FallbackModelProvider) {
      let fallbackWarned = false;
      baseProvider.onFallback = ({ reason }) => {
        if (fallbackWarned) return;
        fallbackWarned = true;
        onEvent({
          type: 'guard',
          kind: 'steer',
          message: `WARNING: Remote model provider failed (${reason || 'unavailable'}). Falling back to offline LocalFallbackProvider (limited CAD/tool capabilities).`,
        });
      };
    }

    const pinnedSkills = Array.isArray(body.skills)
      ? [...new Set(body.skills.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim().slice(0, 64)))]
      : undefined;

    const captureScreenshot = stream
      ? (reqSpec: { view: 'design' | 'simulate' | 'wire' | 'auto'; angle?: 'current' | 'iso' | 'top' | 'front' | 'side'; note?: string }) =>
          new Promise<{ ok: boolean; dataUrl?: string; view?: string; error?: string }>((resolveShot) => {
            if (abort.signal.aborted) {
              resolveShot({ ok: false, error: 'Run aborted before screenshot capture.' });
              return;
            }
            const requestId = `shot_${randomUUID().slice(0, 10)}`;
            const timer = setTimeout(() => {
              run.pendingScreenshots.delete(requestId);
              resolveShot({ ok: false, error: 'Timed out waiting for browser screenshot (20s).' });
            }, 20_000);
            const onAbort = () => {
              const p = run.pendingScreenshots.get(requestId);
              if (!p) return;
              clearTimeout(p.timer);
              run.pendingScreenshots.delete(requestId);
              resolveShot({ ok: false, error: 'Run aborted during screenshot capture.' });
            };
            abort.signal.addEventListener('abort', onAbort, { once: true });
            run.pendingScreenshots.set(requestId, {
              timer,
              resolve: (res) => {
                abort.signal.removeEventListener('abort', onAbort);
                resolveShot(res);
              },
            });
            onEvent({
              type: 'screenshot_request',
              requestId,
              view: reqSpec.view,
              ...(reqSpec.angle ? { angle: reqSpec.angle } : {}),
              ...(reqSpec.note ? { note: reqSpec.note } : {}),
            });
          })
      : undefined;

    const runOptions: Parameters<typeof runBreadboxAgent>[0] & { history?: AgentHistoryEntry[] } = {
      prompt,
      snapshot,
      catalog,
      mode,
      activeTab: typeof body.activeTab === 'string' ? body.activeTab : undefined,
      selection: typeof body.selection === 'string' ? body.selection : null,
      provider,
      modelTier,
      maxTurns,
      maxTotalTokens,
      maxCostUsd,
      sessionId,
      history,
      ...(pinnedSkills?.length ? { pinnedSkills } : {}),
      ...(sanitizedAttachments.attachments?.length ? { attachments: sanitizedAttachments.attachments } : {}),
      ...(captureScreenshot ? { captureScreenshot } : {}),
      rlApiBaseUrl,
      user: authUser,
      signal: abort.signal,
      steerQueue: run.steerQueue,
      onEvent,
    };

    const finalizeRun = (proposal: StagedProposal | undefined, stopReason?: string) => {
      if (run.finished) return;
      // The SDK normally emits proposal + done itself. Cover unexpected exits so
      // every stream and every reconnect sees a terminal frame.
      if (proposal && !run.proposalEmitted) {
        const proposalEvent: AgentEvent = { type: 'proposal', proposal };
        run.events.push(proposalEvent);
        if (run.events.length > 400) run.events.shift();
        appendStreamEvent(proposalEvent);
      }
      if (!run.doneEmitted) {
        const doneEvent: AgentEvent = {
          type: 'done',
          sessionId,
          stopReason: stopReason ?? proposal?.stopReason ?? 'completed',
        };
        run.events.push(doneEvent);
        if (run.events.length > 400) run.events.shift();
        appendStreamEvent(doneEvent);
      }
      if (proposal && activeRuns.get(sessionId) === run) {
        completedRuns.delete(sessionId);
        completedRuns.set(sessionId, {
          proposal,
          completedAt: Date.now(),
          ownerId,
          // Shadows are superseded by the proposal; drop them to keep the
          // completed-run cache small while retaining terminal events.
          streamLog: run.streamLog.filter((entry) => entry.event.type !== 'shadow').slice(-MAX_COMPLETED_STREAM_EVENTS),
          seq: run.seq,
        });
        pruneCompletedRuns();
      }
      run.finished = true;
      if (run.disconnectTimer) {
        clearTimeout(run.disconnectTimer);
        run.disconnectTimer = undefined;
      }
      resolveCompletion();
    };

    const runPromise = runBreadboxAgent(runOptions)
      .then((proposal) => {
        const finalProposal = isTokenExceeded() ? tokenBudgetProposal(proposal) : proposal;
        finalizeRun(finalProposal, finalProposal.stopReason);
        return finalProposal;
      })
      .catch((e) => {
        // runBreadboxAgent handles expected failures internally; this covers an
        // unexpected rejection. Publish the error to the replay log before ending.
        const message = (e as Error)?.message ?? 'Agent run crashed';
        const errorEvent: AgentEvent = { type: 'error', message };
        run.events.push(errorEvent);
        if (run.events.length > 400) run.events.shift();
        appendStreamEvent(errorEvent);
        finalizeRun(undefined, 'error');
        throw e;
      })
      .finally(() => {
        for (const [, p] of run.pendingScreenshots) {
          clearTimeout(p.timer);
          p.resolve({ ok: false, error: 'Agent run finished.' });
        }
        run.pendingScreenshots.clear();
        if (activeRuns.get(sessionId) === run) activeRuns.delete(sessionId);
      });

    if (!stream) {
      try {
        const proposal = await runPromise;
        return { proposal, events: run.events };
      } catch (e) {
        return reply.code(500).send({ error: (e as Error).message });
      }
    }

    // Server-Sent Events stream: events are appended to the run's replay log and
    // each subscriber drains its own cursor, so a dropped client can reconnect
    // without restarting the run.
    reply.hijack();
    const raw = reply.raw;
    startSseResponse(raw);
    const { drain, cleanup } = attachSseSubscriber(run, raw, 0);
    let streamClosedByShutdown = false;
    const closeStream = (reason = 'Server restarting — please retry.') => {
      streamClosedByShutdown = true;
      endSseWithError(raw, reason);
      cleanup();
    };
    activeStreams.add(closeStream);
    // If the run rejects unexpectedly, finalizeRun has already logged the error.
    void runPromise.catch(() => {});
    try {
      await run.completion;
      if (!streamClosedByShutdown) {
        drain();
        if (!raw.writableEnded && !raw.destroyed) raw.end();
      }
    } finally {
      activeStreams.delete(closeStream);
      cleanup();
    }
  });

  app.post('/api/agent/steer', async (req, reply) => {
    const auth = requireOwner(req);
    if (!auth) return reply.code(401).send({ error: 'A session is required to steer the agent', code: 'AUTH_REQUIRED' });
    pruneCompletedRuns();
    const body = (req.body ?? {}) as { sessionId?: string; message?: string };
    if (!body.sessionId || !body.message?.trim()) return reply.code(400).send({ error: 'Missing sessionId or message' });
    const run = activeRuns.get(body.sessionId);
    if (!run) return reply.code(404).send({ error: 'No active run for this session' });
    if (run.ownerId !== auth.ownerId) return reply.code(403).send({ error: 'You do not own this session', code: 'FORBIDDEN' });
    run.steerQueue.push(body.message.trim());
    return { ok: true, queued: run.steerQueue.length };
  });

  app.post('/api/agent/screenshot', async (req, reply) => {
    const auth = requireOwner(req);
    if (!auth) return reply.code(401).send({ error: 'A session is required to respond to screenshot requests', code: 'AUTH_REQUIRED' });
    const body = (req.body ?? {}) as { sessionId?: string; requestId?: string; dataUrl?: string; view?: string; error?: string };
    if (!body.sessionId || !body.requestId) return reply.code(400).send({ error: 'Missing sessionId or requestId' });
    const run = activeRuns.get(body.sessionId);
    if (!run) return reply.code(404).send({ error: 'No active run for this session' });
    if (run.ownerId !== auth.ownerId) return reply.code(403).send({ error: 'You do not own this session', code: 'FORBIDDEN' });
    const pending = run.pendingScreenshots.get(body.requestId);
    if (!pending) return reply.code(404).send({ error: 'Screenshot request expired or not found' });
    const hasValidDataUrl =
      typeof body.dataUrl === 'string' &&
      body.dataUrl.startsWith('data:image/') &&
      body.dataUrl.length <= MAX_ATTACHMENT_IMAGE_DATA_URL_CHARS;
    if (hasValidDataUrl) {
      clearTimeout(pending.timer);
      run.pendingScreenshots.delete(body.requestId);
      pending.resolve({ ok: true, dataUrl: body.dataUrl, view: typeof body.view === 'string' ? body.view : undefined });
      return { ok: true };
    }
    if (typeof body.error === 'string' && body.error.trim().length > 0 && body.dataUrl === undefined) {
      clearTimeout(pending.timer);
      run.pendingScreenshots.delete(body.requestId);
      pending.resolve({ ok: false, error: body.error.trim() });
      return { ok: false, error: body.error.trim() };
    }
    return reply.code(400).send({ error: typeof body.error === 'string' ? body.error : 'Invalid screenshot dataUrl.' });
  });

  app.post('/api/agent/stop', async (req, reply) => {
    const auth = requireOwner(req);
    if (!auth) return reply.code(401).send({ error: 'A session is required to stop the agent', code: 'AUTH_REQUIRED' });
    pruneCompletedRuns();
    const body = (req.body ?? {}) as { sessionId?: string };
    if (!body.sessionId) return reply.code(400).send({ error: 'Missing sessionId' });
    const run = activeRuns.get(body.sessionId);
    if (!run) {
      const completed = completedRuns.get(body.sessionId);
      if (completed && completed.ownerId !== auth.ownerId) {
        return reply.code(403).send({ error: 'You do not own this session', code: 'FORBIDDEN' });
      }
      return { ok: true, stopped: false, note: 'Run already finished or not active' };
    }
    if (run.ownerId !== auth.ownerId) return reply.code(403).send({ error: 'You do not own this session', code: 'FORBIDDEN' });
    run.abort.abort();
    return { ok: true, stopped: true };
  });

  app.get('/api/agent/session/:id', async (req, reply) => {
    const auth = requireOwner(req);
    if (!auth) return reply.code(401).send({ error: 'A session is required to read agent sessions', code: 'AUTH_REQUIRED' });
    pruneCompletedRuns();
    const { id } = req.params as { id: string };
    const active = activeRuns.get(id);
    if (active) {
      if (active.ownerId !== auth.ownerId) return reply.code(403).send({ error: 'You do not own this session', code: 'FORBIDDEN' });
      return { sessionId: id, active: true, events: active.events, steerQueue: active.steerQueue };
    }
    const completed = completedRuns.get(id);
    if (completed) {
      if (completed.ownerId !== auth.ownerId) return reply.code(403).send({ error: 'You do not own this session', code: 'FORBIDDEN' });
      return { sessionId: id, active: false, proposal: completed.proposal };
    }
    return reply.code(404).send({ error: 'Session not found' });
  });

  // Reconnect/resume endpoint for an agent SSE stream. Replays every event after
  // `after` (or Last-Event-ID), then either follows the live run or closes after
  // replaying a completed run's retained tail. This is what lets the browser
  // survive Cloudflare/proxy drops and network hiccups without restarting the run.
  app.get('/api/agent/stream/:id', async (req, reply) => {
    const auth = requireOwner(req);
    if (!auth) return reply.code(401).send({ error: 'A session is required to stream agent sessions', code: 'AUTH_REQUIRED' });
    pruneCompletedRuns();
    const { id } = req.params as { id: string };
    const query = (req.query ?? {}) as Record<string, unknown>;
    const afterSeq = parseAfterSeq(query.after ?? req.headers['last-event-id']);

    const active = activeRuns.get(id);
    if (active) {
      if (active.ownerId !== auth.ownerId) return reply.code(403).send({ error: 'You do not own this session', code: 'FORBIDDEN' });
      reply.hijack();
      const raw = reply.raw;
      startSseResponse(raw);
      const { drain, cleanup } = attachSseSubscriber(active, raw, afterSeq);
      let closedByShutdown = false;
      const closeStream = (reason = 'Server restarting — please retry.') => {
        closedByShutdown = true;
        endSseWithError(raw, reason);
        cleanup();
      };
      activeStreams.add(closeStream);
      try {
        await active.completion;
        if (!closedByShutdown) {
          drain();
          if (!raw.writableEnded && !raw.destroyed) raw.end();
        }
      } finally {
        activeStreams.delete(closeStream);
        cleanup();
      }
      return;
    }

    const completed = completedRuns.get(id);
    if (completed) {
      if (completed.ownerId !== auth.ownerId) return reply.code(403).send({ error: 'You do not own this session', code: 'FORBIDDEN' });
      reply.hijack();
      const raw = reply.raw;
      startSseResponse(raw);
      const safeAfter = afterSeq > 0 ? Math.min(afterSeq, completed.seq) : 0;
      for (const entry of completed.streamLog) {
        if (entry.seq <= safeAfter) continue;
        if (!writeSseEvent(raw, entry.seq, entry.event)) break;
      }
      if (!raw.writableEnded && !raw.destroyed) raw.end();
      return;
    }

    return reply.code(404).send({ error: 'Session not found', code: 'SESSION_NOT_FOUND' });
  });

  app.get('/api/agent/skills', async () => {
    // Built-in SKILLS + dynamic (bundled library + installed) skills.
    return { skills: await listAgentSkills(DATA_DIR) };
  });

  return { activeRuns, closeActiveRuns };
}
