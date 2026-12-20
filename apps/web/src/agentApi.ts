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

/**
 * Stream a Breadbox Agent SDK run over Server-Sent Events.
 * Events are dispatched as they arrive; resolves when the stream closes.
 */
export async function streamAgentRun(
  body: AgentRunRequest,
  handlers: {
    onEvent: (ev: AgentEvent) => void;
    onSession?: (sessionId: string) => void;
    signal?: AbortSignal;
  },
): Promise<void> {
  const res = await fetch('/api/agent/run', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ ...body, stream: true }),
    signal: handlers.signal,
  });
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
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawTerminalEvent = false;
  const dispatch = (raw: string) => {
    const lines = raw.split('\n');
    let data = '';
    for (const line of lines) {
      if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) return;
    try {
      const ev = JSON.parse(data) as AgentEvent;
      if (ev.type === 'done' || ev.type === 'error' || ev.type === 'proposal') {
        sawTerminalEvent = true;
      }
      if (ev.type === 'session') handlers.onSession?.(ev.sessionId);
      handlers.onEvent(ev);
    } catch {
      /* ignore malformed keep-alive frame */
    }
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        dispatch(frame);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } catch (err) {
    if (handlers.signal?.aborted || (err as { name?: string })?.name === 'AbortError') {
      throw err;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (/error in input stream|network ?error|premature close|failed to fetch|load failed|terminated|socket hang up/i.test(rawMsg)) {
      throw new Error(
        'Connection to the agent stream was interrupted (the server may have restarted or the network dropped). Your prompt is preserved — please retry.',
      );
    }
    throw err;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
  if (!sawTerminalEvent && !handlers.signal?.aborted) {
    throw new Error(
      'Agent stream ended before finishing (the server may have restarted or the connection closed early). Please retry.',
    );
  }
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
