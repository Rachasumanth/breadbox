// SPDX-License-Identifier: AGPL-3.0-only
import type { ProjectDoc } from './types';

export type AgentMode = 'guide' | 'cobuild' | 'autopilot';

export interface AgentAttachment {
  kind: 'image' | 'file';
  name: string;
  mime: string;
  dataUrl?: string; // for kind 'image': data:image/...;base64,...
  text?: string; // for kind 'file': extracted UTF-8 text
  size?: number; // bytes
}

/** One message of prior conversation replayed to the agent for multi-turn continuity. */
export interface AgentHistoryEntry {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentProjectSnapshot {
  doc: ProjectDoc;
  cadSolids?: any[];
  simConfig?: Record<string, unknown>;
  rlJobs?: any[];
}

export interface ProjectFileDiff {
  path: string;
  status: 'added' | 'modified' | 'removed';
  added: number;
  removed: number;
  unified: string[];
  before: string;
  after: string;
}

export interface ProjectDiff {
  hasChanges: boolean;
  summaryLines: string[];
  shortSummary: string;
  design: { added: any[]; removed: any[]; moved: any[]; modified: any[]; cadChanged: boolean };
  wire: { added: any[]; removed: any[]; changed: any[] };
  code: { files: ProjectFileDiff[] };
  sim: { changed: boolean };
  counts: Record<string, number>;
}

export interface PlanStep {
  id: string;
  title: string;
  status: 'pending' | 'active' | 'done' | 'failed' | 'skipped';
}

export interface ToolCallRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  error?: string;
  errorCode?: string;
  summary?: string;
  durationMs: number;
  rawResult?: unknown;
}

export interface VerifierResult {
  id: 'mechanical' | 'cad' | 'erc' | 'compile' | 'sim';
  label: string;
  pass: boolean;
  skipped?: boolean;
  summary: string;
  errors: string[];
  warnings: string[];
  data?: Record<string, unknown>;
  durationMs: number;
}

export interface VerifierReport {
  pass: boolean;
  results: VerifierResult[];
  errors: string[];
  warnings: string[];
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface StagedProposal {
  id: string;
  sessionId: string;
  mode: AgentMode;
  prompt: string;
  summary: string;
  plan: PlanStep[];
  skills: string[];
  shadow: AgentProjectSnapshot;
  diff: ProjectDiff;
  verifiers: VerifierReport;
  toolCalls: ToolCallRecord[];
  usage: TokenUsage;
  turns: number;
  stopReason: string;
  error?: string;
  model: string;
  provider: string;
  autoApplied?: boolean;
  undoCheckpointId?: string;
  authRequired?: boolean;
  clientActions?: Array<{ type: string; params?: Record<string, unknown>; jobId?: string }>;
  /** Structured clarification pause (stopReason === 'clarification'): question + optional clickable choices. */
  clarification?: { question: string; choices?: string[] };
  createdAt: string;
}

export type AgentEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'turn'; turn: number }
  | { type: 'skill'; skills: string[] }
  | { type: 'plan'; plan: PlanStep[] }
  | { type: 'assistant'; content: string }
  | { type: 'assistant_delta'; content: string }
  | { type: 'reasoning'; content: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; error?: string; errorCode?: string; summary?: string; durationMs: number; rawResult?: unknown }
  | { type: 'verifier'; result: VerifierResult }
  | { type: 'diff'; diff: ProjectDiff }
  | { type: 'compacted'; summary: string }
  | { type: 'guard'; kind: 'loop' | 'budget' | 'steer'; message: string }
  | { type: 'clarification'; question: string; choices?: string[] }
  | { type: 'screenshot_request'; requestId: string; view: 'design' | 'simulate' | 'wire' | 'auto'; angle?: 'current' | 'iso' | 'top' | 'front' | 'side'; note?: string }
  | { type: 'shadow'; snapshot: AgentProjectSnapshot }
  | { type: 'proposal'; proposal: StagedProposal }
  | { type: 'done'; sessionId: string; stopReason: string }
  | { type: 'error'; message: string; code?: string }
  | { type: 'user'; content: string; attachments?: AgentAttachment[] };

export interface AgentSessionRecord {
  id: string;
  title: string;
  prompt: string;
  createdAt: string;
  mode: AgentMode;
  events: AgentEvent[];
  proposal?: StagedProposal | null;
  provider?: string;
  /** Project id the session was staged against (stale-proposal safety). */
  docId?: string;
  /** Live document revision when the run started (stale-proposal safety). */
  docRev?: number;
  /** Content hash of the document the run was staged against (survives rev bumps from undo/redo saves). */
  docHash?: string;
}

// ── Undo / redo workspace snapshots ──────────────────────────────────────────
// The undo/redo stacks store snapshots of both the ProjectDoc and the AI
// chat/agent UI state so document history and chat history stay in sync.

/** Agent/chat UI state captured alongside a document snapshot. */
export interface AgentUiSnapshot {
  events: AgentEvent[];
  proposal: StagedProposal | null;
  plan: PlanStep[];
  skills: string[];
  sessionId: string | null;
  agentLog: string | null;
  agentError: string | null;
  /** Pre-run document JSON for the Auto-Pilot "Undo Run" action (if a run is applied). */
  undoDoc?: string | null;
}

/** One undo/redo snapshot: the project document plus the AI chat/agent state. */
export interface HistorySnapshot {
  doc: ProjectDoc;
  /** Null for legacy entries that stored only a bare ProjectDoc JSON string. */
  agent: AgentUiSnapshot | null;
}

export const HISTORY_LIMIT = 60;

export function emptyAgentUiSnapshot(): AgentUiSnapshot {
  return {
    events: [],
    proposal: null,
    plan: [],
    skills: [],
    sessionId: null,
    agentLog: null,
    agentError: null,
    undoDoc: null,
  };
}

export function normalizeAgentUiSnapshot(raw: unknown): AgentUiSnapshot {
  const a = raw && typeof raw === 'object' ? (raw as Partial<AgentUiSnapshot>) : {};
  return {
    events: Array.isArray(a.events) ? a.events : [],
    proposal: a.proposal ?? null,
    plan: Array.isArray(a.plan) ? a.plan : [],
    skills: Array.isArray(a.skills) ? a.skills : [],
    sessionId: typeof a.sessionId === 'string' ? a.sessionId : null,
    agentLog: typeof a.agentLog === 'string' ? a.agentLog : null,
    agentError: typeof a.agentError === 'string' ? a.agentError : null,
    undoDoc: typeof a.undoDoc === 'string' ? a.undoDoc : null,
  };
}

export function serializeHistorySnapshot(snapshot: HistorySnapshot): string {
  return JSON.stringify(snapshot);
}

export function parseHistorySnapshot(raw: string): HistorySnapshot | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  // Current format: { doc, agent }.
  if (obj.doc && typeof obj.doc === 'object' && !Array.isArray(obj.doc) && (obj.doc as Record<string, unknown>).components) {
    return {
      doc: obj.doc as ProjectDoc,
      agent: obj.agent === null || obj.agent === undefined ? null : normalizeAgentUiSnapshot(obj.agent),
    };
  }
  // Legacy format: a bare ProjectDoc JSON string.
  if (obj.components && obj.meta) {
    return { doc: parsed as ProjectDoc, agent: null };
  }
  return null;
}

/** Push a snapshot of the state *before* an action; clears the redo stack. */
export function pushUndoSnapshot(history: string[], future: string[], snapshot: string, limit = HISTORY_LIMIT): void {
  history.push(snapshot);
  if (history.length > limit) history.shift();
  future.length = 0;
}

/** Move the current snapshot onto the redo stack and return the snapshot to restore. */
export function undoSnapshot(history: string[], future: string[], current: string, limit = HISTORY_LIMIT): HistorySnapshot | null {
  const raw = history.pop();
  if (!raw) return null;
  const snapshot = parseHistorySnapshot(raw);
  if (!snapshot) return null;
  future.push(current);
  if (future.length > limit) future.shift();
  return snapshot;
}

/** Move the current snapshot back onto the undo stack and return the snapshot to restore. */
export function redoSnapshot(history: string[], future: string[], current: string, limit = HISTORY_LIMIT): HistorySnapshot | null {
  const raw = future.pop();
  if (!raw) return null;
  const snapshot = parseHistorySnapshot(raw);
  if (!snapshot) return null;
  history.push(current);
  if (history.length > limit) history.shift();
  return snapshot;
}

/** Keep the live document's revision metadata when restoring an older snapshot. */
export function withPreservedDocMeta(restored: ProjectDoc, current: ProjectDoc | null): ProjectDoc {
  if (!current) return restored;
  return {
    ...restored,
    meta: {
      ...restored.meta,
      rev: current.meta.rev,
      ownerId: current.meta.ownerId,
      createdAt: current.meta.createdAt,
    },
  };
}

/** Stable content fingerprint of a ProjectDoc, ignoring save metadata (rev/updatedAt). */
export function projectDocContentHash(doc: ProjectDoc): string {
  const meta: Record<string, unknown> = { ...(doc.meta ?? {}) };
  delete meta.rev;
  delete meta.updatedAt;
  const content = JSON.stringify({ ...doc, meta });
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < content.length; i++) {
    const c = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
}
