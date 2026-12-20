// SPDX-License-Identifier: AGPL-3.0-only
import type { AgentAttachment, AgentEvent, AgentHistoryEntry, AgentMode, AgentProjectSnapshot } from './agentTypes';

export type { AgentAttachment };

export interface AgentRunRequest {
  prompt: string;
  snapshot: AgentProjectSnapshot;
  mode: AgentMode;
  activeTab?: string;
  selection?: string | null;
  modelTier?: 'fast' | 'reasoning';
  provider?: string;
  maxTurns?: number;
  maxCostUsd?: number;
  sessionId?: string;
  /** Prior conversation turns (max 40 enforced server-side) for follow-up continuity. */
  history?: AgentHistoryEntry[];
  /** Reference images / files attached to this prompt. */
  attachments?: AgentAttachment[];
  /** Explicit user-selected/pinned skill ids (force-loaded at turn 1). */
  skills?: string[];
  user?: { id?: string; email?: string | null; verifiedEmail?: boolean } | null;
}

export interface AgentStreamHandle {
  abort: () => void;
  sessionId?: string;
}

const STREAM_INTERRUPTED_MESSAGE =
  'Connection to the agent stream was interrupted (the server may have restarted or the network dropped). Your prompt is preserved — please retry.';
const STREAM_ENDED_EARLY_MESSAGE =
  'Agent stream ended before finishing (the server may have restarted or the connection closed early). Please retry.';
const RESUME_ATTEMPTS = 5;
const RESUME_BASE_DELAY_MS = 500;
const RESUME_MAX_DELAY_MS = 8_000;

export interface StreamReconnectInfo {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
}

export interface AgentStreamHandlers {
  onEvent: (ev: AgentEvent) => void;
  onSession?: (sessionId: string) => void;
  signal?: AbortSignal;
  /** Called before each automatic reconnect attempt after the SSE stream drops. */
  onReconnecting?: (info: StreamReconnectInfo) => void;
  /** Called when a reconnect succeeds and missed events are being replayed. */
  onReconnected?: () => void;
}

class StreamReadError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'StreamReadError';
  }
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return !!signal?.aborted || (err as { name?: string } | null)?.name === 'AbortError';
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseSseFrame(raw: string): { id?: number; data: string } | null {
  let id: number | undefined;
  const dataLines: string[] = [];
  for (const line of raw.split('\n')) {
    if (line.startsWith(':')) continue;
    if (line.startsWith('id:')) {
      const parsed = Number.parseInt(line.slice(3).trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) id = parsed;
    } else if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }
  if (dataLines.length === 0) return null;
  return { id, data: dataLines.join('\n') };
}

interface StreamCursor {
  signal?: AbortSignal;
  onEvent: (ev: AgentEvent) => void;
  onSession?: (sessionId: string) => void;
  sessionId?: string;
  lastSeq: number;
  sawTerminalEvent: boolean;
}

async function consumeSseResponse(res: Response, cursor: StreamCursor): Promise<void> {
  if (!res.body) throw new Error('Agent stream unavailable in this browser');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const dispatch = (raw: string) => {
    const frame = parseSseFrame(raw);
    if (!frame) return;
    let ev: AgentEvent;
    try {
      ev = JSON.parse(frame.data) as AgentEvent;
    } catch {
      /* ignore malformed keep-alive frame */
      return;
    }
    if (frame.id !== undefined) cursor.lastSeq = frame.id;
    else cursor.lastSeq += 1;
    if (ev.type === 'done' || ev.type === 'error' || ev.type === 'proposal') {
      cursor.sawTerminalEvent = true;
    }
    if (ev.type === 'session') {
      cursor.sessionId = ev.sessionId;
      cursor.onSession?.(ev.sessionId);
    }
    cursor.onEvent(ev);
  };
  try {
    while (true) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch (err) {
        throw new StreamReadError(err);
      }
      if (result.done) break;
      buffer += decoder.decode(result.value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const rawFrame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        dispatch(rawFrame);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}

function toStreamError(cause: unknown): Error {
  const rawMsg = cause instanceof Error ? cause.message : cause === undefined ? '' : String(cause);
  if (
    rawMsg &&
    !/error in input stream|network ?error|premature close|failed to fetch|load failed|terminated|socket hang up|aborted/i.test(rawMsg)
  ) {
    return cause instanceof Error ? cause : new Error(rawMsg);
  }
  return new Error(STREAM_INTERRUPTED_MESSAGE);
}

async function resumeAgentStream(
  sessionId: string,
  cursor: StreamCursor,
  handlers: AgentStreamHandlers,
): Promise<'resumed' | 'not-found'> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= RESUME_ATTEMPTS; attempt++) {
    if (cursor.signal?.aborted) throw createAbortError();
    const delayMs = Math.min(RESUME_MAX_DELAY_MS, RESUME_BASE_DELAY_MS * 2 ** (attempt - 1));
    handlers.onReconnecting?.({ attempt, maxAttempts: RESUME_ATTEMPTS, delayMs });
    try {
      await sleep(delayMs, cursor.signal);
      const res = await fetch(`/api/agent/stream/${encodeURIComponent(sessionId)}?after=${cursor.lastSeq}`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'text/event-stream' },
        signal: cursor.signal,
      });
      if (res.status === 404) return 'not-found';
      if (res.status === 401 || res.status === 403) {
        let msg = `Agent stream resume failed (${res.status})`;
        try {
          const j = await res.json();
          if (j?.error) msg = j.error;
        } catch {
          /* ignore */
        }
        throw new Error(msg);
      }
      if (!res.ok) {
        lastError = new Error(`Agent stream resume failed (${res.status})`);
        continue;
      }
      handlers.onReconnected?.();
      await consumeSseResponse(res, cursor);
      if (cursor.sawTerminalEvent) return 'resumed';
      // The resumed stream closed early again; keep retrying with backoff.
    } catch (err) {
      if (isAbortError(err, cursor.signal)) throw err;
      if (!(err instanceof StreamReadError)) throw err;
      lastError = err;
    }
  }
  throw lastError ?? new Error(STREAM_INTERRUPTED_MESSAGE);
}

/**
 * Stream a Breadbox Agent SDK run over Server-Sent Events.
 * Events are dispatched as they arrive; resolves when the stream closes.
 *
 * If the connection drops mid-run (proxy idle limit, network hiccup, etc.), the
 * client reconnects to `/api/agent/stream/:sessionId?after=<lastSeq>` and replays
 * missed events instead of aborting the run and forcing the user to retry.
 */
export async function streamAgentRun(body: AgentRunRequest, handlers: AgentStreamHandlers): Promise<void> {
  const cursor: StreamCursor = {
    signal: handlers.signal,
    onEvent: handlers.onEvent,
    onSession: handlers.onSession,
    sessionId: body.sessionId,
    lastSeq: 0,
    sawTerminalEvent: false,
  };

  const tryResume = async (): Promise<boolean> => {
    if (!cursor.sessionId || cursor.sawTerminalEvent) return false;
    const outcome = await resumeAgentStream(cursor.sessionId, cursor, handlers);
    return outcome === 'resumed';
  };

  let res: Response;
  try {
    res = await fetch('/api/agent/run', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ ...body, stream: true }),
      signal: handlers.signal,
    });
  } catch (err) {
    if (isAbortError(err, handlers.signal)) throw err;
    // The POST may have reached the server even though its response did not.
    try {
      if (await tryResume()) return;
    } catch (resumeErr) {
      if (isAbortError(resumeErr, handlers.signal)) throw resumeErr;
      throw toStreamError(resumeErr);
    }
    throw toStreamError(err);
  }

  if (!res.ok) {
    let msg = `Agent request failed (${res.status})`;
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  if (!res.body) throw new Error('Agent stream unavailable in this browser');

  let interrupted: unknown = null;
  try {
    await consumeSseResponse(res, cursor);
  } catch (err) {
    if (isAbortError(err, handlers.signal)) throw err;
    if (!(err instanceof StreamReadError)) throw err;
    interrupted = err;
  }

  if (!cursor.sawTerminalEvent && !handlers.signal?.aborted) {
    // A clean EOF without a terminal frame also means the proxy cut the stream.
    try {
      if (await tryResume()) return;
    } catch (err) {
      if (isAbortError(err, handlers.signal)) throw err;
      throw toStreamError(err);
    }
  }

  if (cursor.sawTerminalEvent || handlers.signal?.aborted) return;

  if (interrupted) throw toStreamError(interrupted);
  throw new Error(STREAM_ENDED_EARLY_MESSAGE);
}

export async function steerAgent(sessionId: string, message: string): Promise<{ ok: boolean; queued?: number; error?: string }> {
  const res = await fetch('/api/agent/steer', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, message }),
  });
  const json = await res.json().catch(() => ({}));
  return res.ok ? json : { ok: false, error: json.error ?? `steer failed (${res.status})` };
}

export async function stopAgent(sessionId: string): Promise<{ ok: boolean; stopped?: boolean }> {
  const res = await fetch('/api/agent/stop', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  const json = await res.json().catch(() => ({}));
  return res.ok ? json : { ok: false };
}

export async function getAgentHealth(): Promise<{
  ok: boolean;
  provider: string;
  fireworksConfigured: boolean;
  arenaConfigured?: boolean;
  arenaKeys?: number;
  arenaModel?: string;
  fallbackChain?: string[];
  model: string;
  modelFrontier: string;
  activeRuns: number;
}> {
  const res = await fetch('/api/agent/health', { credentials: 'include' });
  if (!res.ok) throw new Error(`agent health failed (${res.status})`);
  return res.json();
}

// ── Skill library API helpers ────────────────────────────────────────────────
export interface SkillLibraryEntry {
  id: string;
  name: string;
  description: string;
  triggers?: string[];
  tools: string[];
  verificationContract: string[];
  requiresVerifiedEmail?: boolean;
  source: 'builtin' | 'bundled' | 'installed' | string;
  url?: string;
}

export interface SkillsLibraryResponse {
  bundled: SkillLibraryEntry[];
  installed: SkillLibraryEntry[];
  skills: SkillLibraryEntry[];
}

export async function getSkillsLibrary(): Promise<SkillsLibraryResponse> {
  const res = await fetch('/api/agent/skills/library', { credentials: 'include' });
  if (!res.ok) throw new Error(`skills library failed (${res.status})`);
  const json = (await res.json()) as Partial<SkillsLibraryResponse>;
  return {
    bundled: Array.isArray(json.bundled) ? json.bundled : [],
    installed: Array.isArray(json.installed) ? json.installed : [],
    skills: Array.isArray(json.skills) ? json.skills : [...(json.bundled ?? []), ...(json.installed ?? [])],
  };
}

export async function installSkill(
  url: string,
): Promise<{ ok: boolean; skill?: SkillLibraryEntry; error?: string } & Partial<SkillsLibraryResponse>> {
  const res = await fetch('/api/agent/skills/install', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: json.error ?? `install failed (${res.status})` };
  return { ok: true, ...json };
}

export async function sendAgentScreenshotResponse(payload: {
  sessionId: string;
  requestId: string;
  dataUrl?: string;
  view?: string;
  error?: string;
}): Promise<{ ok: boolean }> {
  const res = await fetch('/api/agent/screenshot', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => ({ ok: false }));
}

export async function installCustomSkill(
  content: string,
  format?: 'markdown' | 'json',
): Promise<{ ok: boolean; skill?: SkillLibraryEntry; error?: string } & Partial<SkillsLibraryResponse>> {
  const res = await fetch('/api/agent/skills/custom', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, ...(format ? { format } : {}) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: json.error ?? `custom skill failed (${res.status})` };
  return { ok: true, ...json };
}

export async function removeInstalledSkill(
  id: string,
): Promise<{ ok: boolean; removed?: string; error?: string } & Partial<SkillsLibraryResponse>> {
  const res = await fetch(`/api/agent/skills/installed/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: json.error ?? `remove failed (${res.status})` };
  return { ok: true, ...json };
}
