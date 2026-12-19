// SPDX-License-Identifier: AGPL-3.0-only
import type { ProjectDoc } from '@breadbox/schema';
import type { Catalog } from '@breadbox/catalog';

export type AgentMode = 'guide' | 'cobuild' | 'autopilot';

export interface AgentAttachment {
  kind: 'image' | 'file';
  name: string;
  mime: string;
  dataUrl?: string; // for kind 'image': data:image/...;base64,...
  text?: string; // for kind 'file': extracted UTF-8 text
  size?: number; // bytes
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
  /** Human-readable roll-up (e.g. `mechanical:PASS · sim:SKIPPED(not verified)`). */
  summary?: string;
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
  stopReason: 'completed' | 'max_turns' | 'token_budget' | 'cost_budget' | 'loop_guard' | 'aborted' | 'error' | 'clarification';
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
  | { type: 'error'; message: string; code?: string };

export interface ModelToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  attachments?: AgentAttachment[];
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
  name?: string;
}

export interface ModelRequest {
  model: string;
  messages: ModelMessage[];
  tools: ModelToolSpec[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Optional streaming delta callback — providers may invoke as tokens arrive. */
  onDelta?: (delta: string) => void;
}

export interface ModelResponse {
  model: string;
  content: string;
  reasoning?: string;
  toolCalls: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
  finishReason: string;
  usage: TokenUsage;
}

export interface ModelProvider {
  name: string;
  /** Optional tier-aware model resolution (fast vs reasoning/frontier). */
  resolveModel?(tier: 'fast' | 'reasoning'): string;
  complete(req: ModelRequest): Promise<ModelResponse>;
}

export interface AgentRunOptions {
  prompt: string;
  snapshot: AgentProjectSnapshot;
  catalog: Catalog;
  mode?: AgentMode;
  activeTab?: string;
  selection?: string | null;
  provider?: ModelProvider;
  modelTier?: 'fast' | 'reasoning';
  maxTurns?: number;
  maxTotalTokens?: number;
  maxCostUsd?: number;
  toolTimeoutMs?: number;
  safeContextWindow?: number;
  autoCompactThreshold?: number;
  sessionId?: string;
  user?: { id?: string; email?: string | null; verifiedEmail?: boolean } | null;
  signal?: AbortSignal;
  onEvent?: (ev: AgentEvent) => void;
  /** Optional live commit hook used by Auto-Pilot once all verifiers pass. */
  applyLive?: (snapshot: AgentProjectSnapshot, proposal: StagedProposal) => void | Promise<void>;
  /** Skip expensive verifiers (unit tests may stub). */
  skipVerifiers?: string[];
  rlApiBaseUrl?: string;
  /** Live steer queue — server/UI may push corrections while a run is active. */
  steerQueue?: string[];
  /** Internal: prevents recursive sub-agent spawning. */
  disableSubagents?: boolean;
  /** Prior conversation turns for multi-turn continuity, seeded after the system prompt and before `prompt`. */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** Reference images / files attached to the new user prompt. */
  attachments?: AgentAttachment[];
  /** Explicit user-selected/pinned skill ids (force-loaded at turn 1 and retained across compaction). */
  pinnedSkills?: string[];
  /** Live mid-run screenshot RPC hook (wired by the SSE runtime when a browser client is attached). */
  captureScreenshot?: (req: {
    view: 'design' | 'simulate' | 'wire' | 'auto';
    angle?: 'current' | 'iso' | 'top' | 'front' | 'side';
    note?: string;
  }) => Promise<{ ok: boolean; dataUrl?: string; view?: string; error?: string }>;
}

export interface ToolContext {
  shadow: AgentProjectSnapshot;
  original: AgentProjectSnapshot;
  catalog: Catalog;
  mode: AgentMode;
  user?: AgentRunOptions['user'];
  plan: PlanStep[];
  skills: string[];
  activeTab?: string;
  selection?: string | null;
  rlApiBaseUrl?: string;
  steerQueue: string[];
  emit?: (ev: AgentEvent) => void;
  loadedTools?: Set<string>;
  /** Live mid-run screenshot RPC callback (when connected to a browser client). */
  captureScreenshot?: AgentRunOptions['captureScreenshot'];
  /** Queue a captured image attachment to be fed directly to the model as a vision message on the next turn. */
  queueImage?: (attachment: AgentAttachment, caption: string) => void;
}

export interface AgentTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  schema: any; // Zod schema
  kind: 'inspect' | 'design' | 'cad' | 'wire' | 'code' | 'sim' | 'verify' | 'orchestrate';
  mutates: boolean;
  parallelSafe?: boolean;
  handler: (ctx: ToolContext, args: any) => Promise<{ ok: boolean; data?: unknown; error?: string; errorCode?: string; summary?: string }> | { ok: boolean; data?: unknown; error?: string; errorCode?: string; summary?: string };
}
