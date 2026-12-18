// SPDX-License-Identifier: AGPL-3.0-only
import type { AgentEvent, AgentMode, AgentProjectSnapshot } from './agentTypes';

export interface AgentRunRequest {
  prompt: string;
  snapshot: AgentProjectSnapshot;
  mode: AgentMode;
  activeTab?: string;
  selection?: string | null;
  modelTier?: 'fast' | 'reasoning';
  provider?: string;
  maxTurns?: number;
  maxTotalTokens?: number;
  maxCostUsd?: number;
  sessionId?: string;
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
  const dispatch = (raw: string) => {
    const lines = raw.split('\n');
    let data = '';
    for (const line of lines) {
      if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) return;
    try {
      const ev = JSON.parse(data) as AgentEvent;
      if (ev.type === 'session') handlers.onSession?.(ev.sessionId);
      handlers.onEvent(ev);
    } catch {
      /* ignore malformed keep-alive frame */
    }
  };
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
  if (buffer.trim()) dispatch(buffer);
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
  model: string;
  modelFrontier: string;
  activeRuns: number;
}> {
  const res = await fetch('/api/agent/health', { credentials: 'include' });
  if (!res.ok) throw new Error(`agent health failed (${res.status})`);
  return res.json();
}
