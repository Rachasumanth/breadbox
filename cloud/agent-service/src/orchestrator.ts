import { randomUUID } from 'node:crypto';
import type { Diagnostic, ProjectDoc } from '@breadbox/schema';
import { catalog as defaultCatalog, type Catalog } from '@breadbox/catalog';
import { verifyProject } from '@breadbox/verifiers';
import { TOOLS, TOOL_MAP, toOpenAITools, compactDiagnostic, type ToolResult } from '@breadbox/tool-registry';
import { chatCompletion, type ChatMessage, type FireworksConfig, loadFireworksConfig } from './fireworks.js';
import { buildSystemPrompt, buildUserPrompt } from './prompt.js';
import { diffProjects, type DiffSummary, type PatchOp } from './diff.js';

export type AgentEvent =
  | { type: 'turn'; turn: number }
  | { type: 'assistant'; content: string }
  | { type: 'tool_call'; name: string; args: unknown }
  | { type: 'tool_result'; name: string; ok: boolean; summary: string }
  | { type: 'verification'; errors: number; warnings: number }
  | { type: 'done'; proposalId: string; stopReason: string }
  | { type: 'error'; message: string };

export interface AgentProposal {
  id: string;
  prompt: string;
  createdAt: string;
  stagedDoc: ProjectDoc;
  diff: DiffSummary;
  patch: PatchOp[];
  verifier: { errors: number; warnings: number; info: number; diagnostics: Diagnostic[] };
  lastSimulation?: unknown;
  summary: string;
  turns: number;
  stopReason: 'completed' | 'max_turns' | 'token_budget' | 'error';
  error?: string;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number; costUsd: number };
  toolCalls: Array<{ name: string; ok: boolean; error?: string }>;
  model: string;
}

export interface AgentRunOptions {
  prompt: string;
  doc: ProjectDoc;
  catalog?: Catalog;
  config?: FireworksOrConfig;
  maxTurns?: number;
  maxTotalTokens?: number;
  modelTier?: 'fast' | 'mid' | 'frontier';
  lockedComponents?: string[];
  lockedNets?: string[];
  onEvent?: (ev: AgentEvent) => void;
}

type FireworksOrConfig = FireworksConfig;

function safeJsonParse(text: string): { ok: true; value: any } | { ok: false; error: string } {
  try {
    const value = text.trim() === '' ? {} : JSON.parse(text);
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: `Invalid JSON arguments: ${(e as Error).message}` };
  }
}

function summarizeResult(res: ToolResult): string {
  if (!res.ok) return `error: ${res.error ?? 'failed'}`;
  const data = res.data as any;
  if (data?.diagnostics && Array.isArray(data.diagnostics)) {
    const errs = data.diagnostics.filter((d: any) => d.severity === 'error').length;
    const warns = data.diagnostics.filter((d: any) => d.severity === 'warning').length;
    return `ok (${errs} errors, ${warns} warnings)`;
  }
  if (data?.success !== undefined) return data.success ? 'ok (compiled)' : 'failed (compile error)';
  if (data?.serial !== undefined) return `ok (ran ${data.timeMs} ms)`;
  return 'ok';
}

function truncate(s: string, max = 7000): string {
  if (s.length <= max) return s;
  return s.slice(0, max) + `… [truncated ${s.length - max} chars]`;
}

/**
 * Run the Breadbox agent loop against a staged copy of the project document.
 * The live document is never mutated; the returned proposal can be accepted or rejected.
 */
export async function runAgent(opts: AgentRunOptions): Promise<AgentProposal> {
  const catalog = opts.catalog ?? defaultCatalog;
  const config = opts.config ?? loadFireworksConfigSafe();
  const emit = (ev: AgentEvent) => {
    try {
      opts.onEvent?.(ev);
    } catch {
      /* listener errors must not break the run */
    }
  };
  const maxTurns = opts.maxTurns ?? Number.POSITIVE_INFINITY;
  const maxTotalTokens = opts.maxTotalTokens ?? Number.POSITIVE_INFINITY;
  const model = opts.modelTier === 'frontier' ? config.modelFrontier : config.model;

  const original = structuredClone(opts.doc);
  const staged = structuredClone(opts.doc);
  const ctx = { doc: staged, catalog };

  const lockedComponents = new Map<string, unknown>();
  for (const id of opts.lockedComponents ?? []) {
    if (original.components[id]) lockedComponents.set(id, structuredClone(original.components[id]));
  }
  const lockedNets = new Map<string, unknown>();
  for (const id of opts.lockedNets ?? []) {
    if (original.nets[id]) lockedNets.set(id, structuredClone(original.nets[id]));
  }
  const restoreLocks = (): string[] => {
    const violated: string[] = [];
    for (const [id, comp] of lockedComponents) {
      if (JSON.stringify(ctx.doc.components[id]) !== JSON.stringify(comp)) {
        (ctx.doc.components as any)[id] = structuredClone(comp);
        violated.push(`component:${id}`);
      }
    }
    for (const [id, net] of lockedNets) {
      if (JSON.stringify(ctx.doc.nets[id]) !== JSON.stringify(net)) {
        (ctx.doc.nets as any)[id] = structuredClone(net);
        violated.push(`net:${id}`);
      }
    }
    return violated;
  };

  // Scene summary for the user prompt (reuse the same tool the model sees)
  const summaryTool = TOOL_MAP['get_scene_summary'];
  const sceneSummary = (await summaryTool.handler(ctx, {})).data;

  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt(catalog, staged) },
    { role: 'user', content: buildUserPrompt(opts.prompt, sceneSummary) },
  ];
  const tools = toOpenAITools(TOOLS);

  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0, costUsd: 0 };
  const toolCallLog: Array<{ name: string; ok: boolean; error?: string }> = [];
  let turns = 0;
  let stopReason: AgentProposal['stopReason'] = 'max_turns';
  let finalContent = '';
  let lastSimulation: unknown;
  let errorMessage: string | undefined;
  let usedModel = model;

  try {
    for (let turn = 1; turn <= maxTurns; turn++) {
      turns = turn;
      emit({ type: 'turn', turn });
      const resp = await chatCompletion(config, { model, messages, tools, temperature: 0.1 });
      usedModel = resp.model;
      usage.promptTokens += resp.usage.promptTokens;
      usage.completionTokens += resp.usage.completionTokens;
      usage.totalTokens += resp.usage.totalTokens;
      usage.costUsd += resp.usage.costUsd ?? 0;

      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: resp.content || null,
        ...(resp.toolCalls.length > 0 ? { tool_calls: resp.toolCalls } : {}),
      };
      messages.push(assistantMsg);
      if (resp.content) emit({ type: 'assistant', content: resp.content });

      if (resp.toolCalls.length === 0) {
        finalContent = resp.content;
        stopReason = 'completed';
        break;
      }

      for (const tc of resp.toolCalls) {
        const name = tc.function?.name ?? '';
        const parsed = safeJsonParse(tc.function?.arguments ?? '{}');
        emit({ type: 'tool_call', name, args: parsed.ok ? parsed.value : tc.function?.arguments });
        const tool = TOOL_MAP[name];
        let result: ToolResult;
        if (!tool) {
          result = { ok: false, error: `Unknown tool "${name}".` };
        } else if (!parsed.ok) {
          result = { ok: false, error: parsed.error };
        } else {
          try {
            result = await tool.handler(ctx, parsed.value);
          } catch (e) {
            result = { ok: false, error: `Tool ${name} threw: ${(e as Error).message}` };
          }
        }

        // Enforce locked anchors after mutating tools
        let lockWarning = '';
        if (tool?.mutates) {
          const violated = restoreLocks();
          if (violated.length > 0) lockWarning = ` Locked anchors restored (${violated.join(', ')}). Do not modify locked components or nets.`;
        }

        if (name === 'run_simulation' && result.ok) lastSimulation = result.data;
        toolCallLog.push({ name, ok: result.ok, ...(result.ok ? {} : { error: result.error }) });
        emit({ type: 'tool_result', name, ok: result.ok, summary: summarizeResult(result) });

        const payload = {
          ok: result.ok,
          ...(result.error ? { error: result.error } : {}),
          ...(result.data !== undefined ? { data: result.data } : {}),
          ...(lockWarning ? { warning: lockWarning.trim() } : {}),
        };
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name,
          content: truncate(JSON.stringify(payload)),
        });
      }

      if (usage.totalTokens > maxTotalTokens) {
        stopReason = 'token_budget';
        break;
      }
    }
  } catch (e) {
    stopReason = 'error';
    errorMessage = (e as Error).message;
    emit({ type: 'error', message: errorMessage });
  }

  const verifier = verifyProject(staged, catalog);
  emit({ type: 'verification', errors: verifier.errors, warnings: verifier.warnings });
  const { summary: diff, patch } = diffProjects(original, staged);

  const proposal: AgentProposal = {
    id: `prop_${randomUUID()}`,
    prompt: opts.prompt,
    createdAt: new Date().toISOString(),
    stagedDoc: staged,
    diff,
    patch,
    verifier: {
      errors: verifier.errors,
      warnings: verifier.warnings,
      info: verifier.info,
      diagnostics: verifier.diagnostics.map(compactDiagnostic) as unknown as Diagnostic[],
    },
    lastSimulation,
    summary: finalContent || (errorMessage ? `Agent error: ${errorMessage}` : ''),
    turns,
    stopReason,
    ...(errorMessage ? { error: errorMessage } : {}),
    usage,
    toolCalls: toolCallLog,
    model: usedModel,
  };
  emit({ type: 'done', proposalId: proposal.id, stopReason });
  return proposal;
}

function loadFireworksConfigSafe(): FireworksConfig {
  return loadFireworksConfig(process.env);
}
