// SPDX-License-Identifier: AGPL-3.0-only
import type { ProjectDoc } from '@breadbox/schema';
import type { Catalog } from '@breadbox/catalog';

export type AgentMode = 'guide' | 'cobuild' | 'autopilot';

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
  stopReason: 'completed' | 'max_turns' | 'token_budget' | 'cost_budget' | 'loop_guard' | 'aborted' | 'error' | 'clarification';
  error?: string;
  model: string;
  provider: string;
  autoApplied?: boolean;
  undoCheckpointId?: string;
  authRequired?: boolean;
  clientActions?: Array<{ type: string; params?: Record<string, unknown>; jobId?: string }>;
  createdAt: string;
}

export type AgentEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'turn'; turn: number }
  | { type: 'skill'; skills: string[] }
  | { type: 'plan'; plan: PlanStep[] }
  | { type: 'assistant'; content: string }
  | { type: 'reasoning'; content: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; error?: string; errorCode?: string; summary?: string; durationMs: number; rawResult?: unknown }
  | { type: 'verifier'; result: VerifierResult }
  | { type: 'diff'; diff: ProjectDiff }
  | { type: 'compacted'; summary: string }
  | { type: 'guard'; kind: 'loop' | 'budget' | 'steer'; message: string }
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
