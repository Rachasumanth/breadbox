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
}
