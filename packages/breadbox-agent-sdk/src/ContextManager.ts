// SPDX-License-Identifier: AGPL-3.0-only
import type { Catalog } from '@breadbox/catalog';
import type { AgentProjectSnapshot, ModelMessage, PlanStep } from './types.js';

export function estimateTokens(text: string): number {
  return Math.ceil((text?.length ?? 0) / 4);
}

export interface ManifestOptions {
  activeTab?: string;
  selection?: string | null;
  lastBuild?: string;
  lastSim?: string;
  faultCodes?: string[];
}

/** Compact always-on project manifest (<2k tokens): component table, netlist adjacency, file tree only. */
export function buildProjectManifest(snapshot: AgentProjectSnapshot, catalog: Catalog, opts: ManifestOptions = {}): string {
  const doc = snapshot.doc;
  const lines: string[] = [];
  lines.push(`PROJECT ${doc.meta.name} (${doc.id}) · activeTab=${opts.activeTab ?? 'design'} · selection=${opts.selection ?? 'none'}`);
  lines.push('COMPONENTS (id | partId | pose mm x,y,z | rot deg | key):');
  for (const [id, c] of Object.entries(doc.components)) {
    const part = catalog.get(c.partId);
    const pos = c.transform.position.map((n) => Math.round(n * 10) / 10).join(',');
    lines.push(`- ${id} | ${c.partId} | ${pos} | ${c.label ?? ''} | ${part?.name ?? '?'} (${part?.mechanical.bbox.join('×')} mm)`);
  }
  lines.push('NETLIST (netId kind: pins):');
  for (const net of Object.values(doc.nets)) {
    lines.push(`- ${net.id} ${net.kind}: ${net.connections.map((c) => `${c.componentId}.${c.pinId}`).join(',')}`);
  }
  const files = Object.entries(doc.firmware.files ?? {});
  lines.push(`VFS (${files.length} files, paths+sizes only):`);
  for (const [p, c] of files.slice(0, 60)) lines.push(`- ${p} (${c.length} B)`);
  if (opts.lastBuild) lines.push(`LAST BUILD: ${optBuild(opts.lastBuild)}`);
  if (opts.lastSim) lines.push(`LAST SIM: ${opts.lastSim}`);
  if (opts.faultCodes?.length) lines.push(`ACTIVE FAULT CODES: ${opts.faultCodes.slice(0, 20).join(', ')}`);
  return lines.join('\n');
}
function optBuild(s: string): string {
  return s.slice(0, 240);
}

function summarizeToolPayload(name: string, content: string): string {
  const errorLines = content
    .split('\n')
    .filter((l) => /ERR_|error|warning|\.(cpp|ino|h|py):\d+|FW_COMPILE|DFM_|PWR_|ERC_/.test(l))
    .slice(0, 8);
  const head = content.slice(0, 320);
  const summary = `[pruned tool output ${name}] ${head}${content.length > 320 ? '…' : ''}${errorLines.length ? ` | signals: ${errorLines.join(' ; ').slice(0, 400)}` : ''}`;
  return summary;
}

export interface ContextStats {
  tokens: number;
  messages: number;
  compactions: number;
  prunedToolOutputs: number;
}

/**
 * Hardware-aware context manager: compact manifest, progressive reads,
 * pruning of verbose tool outputs after 3 turns and auto-compaction above 65%
 * of the model's safe working window.
 */
export class ContextManager {
  messages: ModelMessage[] = [];
  workingMemory = '';
  private safeWindowTokens: number;
  private compactThreshold: number;
  private keepRecentTurns: number;
  private compactions = 0;
  private prunedToolOutputs = 0;
  private toolMeta: Array<{ index: number; turn: number; name: string }> = [];
  private plan: PlanStep[] = [];
  private turn = 0;
  private onCompacted?: (summary: string) => void;

  constructor(opts: { safeWindowTokens?: number; compactThreshold?: number; keepRecentTurns?: number; onCompacted?: (summary: string) => void } = {}) {
    this.safeWindowTokens = opts.safeWindowTokens ?? 128_000;
    this.compactThreshold = opts.compactThreshold ?? 0.65;
    this.keepRecentTurns = opts.keepRecentTurns ?? 3;
    this.onCompacted = opts.onCompacted;
  }

  setSystem(content: string): void {
    this.messages[0] = { role: 'system', content };
  }
  addSystem(content: string): void {
    this.messages.unshift({ role: 'system', content });
  }
  addUser(content: string): void {
    this.messages.push({ role: 'user', content });
  }
  addAssistant(content: string, toolCalls?: ModelMessage['tool_calls']): void {
    this.messages.push({ role: 'assistant', content: content || null, ...(toolCalls?.length ? { tool_calls: toolCalls } : {}) });
  }
  addTool(toolCallId: string, name: string, content: string): void {
    this.messages.push({ role: 'tool', tool_call_id: toolCallId, name, content });
    this.toolMeta.push({ index: this.messages.length - 1, turn: this.turn, name });
  }
  startTurn(turn: number): void {
    this.turn = turn;
  }
  setPlan(plan: PlanStep[]): void {
    this.plan = plan;
  }

  /** Prune verbose tool outputs older than 3 turns, preserving error signatures and file/line pointers. */
  pruneOldToolOutputs(): number {
    let pruned = 0;
    for (const meta of this.toolMeta) {
      if (this.turn - meta.turn <= 3) continue;
      const msg = this.messages[meta.index];
      if (!msg || msg.role !== 'tool' || !msg.content) continue;
      if (msg.content.startsWith('[pruned tool output')) continue;
      if (msg.content.length > 600) {
        msg.content = summarizeToolPayload(meta.name, msg.content);
        pruned++;
      }
    }
    this.prunedToolOutputs += pruned;
    return pruned;
  }

  tokenEstimate(): number {
    return this.messages.reduce((sum, m) => {
      let t = estimateTokens(m.content ?? '');
      if (m.tool_calls) t += estimateTokens(JSON.stringify(m.tool_calls));
      return sum + t + 4;
    }, 0);
  }

  buildWorkingMemorySummary(extra?: string): string {
    const done = this.plan.filter((p) => p.status === 'done').map((p) => p.title);
    const active = this.plan.filter((p) => p.status === 'active' || p.status === 'pending').map((p) => p.title);
    const failed = this.plan.filter((p) => p.status === 'failed').map((p) => p.title);
    const recentTools = this.toolMeta.slice(-12).map((m) => m.name);
    const signals = this.messages
      .filter((m) => m.role === 'tool' && m.content)
      .flatMap((m) => (m.content ?? '').split('\n').filter((l) => /ERR_|FW_COMPILE|DFM_|PWR_|ERC_/.test(l)))
      .slice(-8);
    const lines = [
      'WORKING MEMORY SUMMARY (compacted older turns):',
      `Completed steps: ${done.join('; ') || 'none'}`,
      `Remaining checklist: ${active.join('; ') || 'none'}`,
      `Failed steps: ${failed.join('; ') || 'none'}`,
      `Recent tools: ${recentTools.join(', ') || 'none'}`,
      `Key error signatures / invariants: ${signals.join(' | ') || 'none'}`,
    ];
    if (extra) lines.push(`Latest verifier summary: ${extra}`);
    return lines.join('\n');
  }

  /** Auto-compact when context exceeds the configured fraction of the safe window. */
  maybeCompact(verifierSummary?: string): { compacted: boolean; summary?: string; tokensBefore: number; tokensAfter: number } {
    const before = this.tokenEstimate();
    const threshold = Math.floor(this.safeWindowTokens * this.compactThreshold);
    if (before <= threshold) return { compacted: false, tokensBefore: before, tokensAfter: before };
    this.pruneOldToolOutputs();
    if (this.tokenEstimate() <= threshold) return { compacted: false, tokensBefore: before, tokensAfter: this.tokenEstimate() };
    const summary = this.buildWorkingMemorySummary(verifierSummary);
    this.workingMemory = summary;
    // Preserve the system prompt, the original user task, working memory and the last N turns of messages.
    const system = this.messages.filter((m) => m.role === 'system');
    const firstUser = this.messages.find((m) => m.role === 'user');
    const cutoffTurn = this.turn - this.keepRecentTurns;
    const recent = this.messages.filter((m, i) => i > 0 && m.role !== 'system' && !(m === firstUser) && this.turn - (this.toolMeta.find((tm) => tm.index === i)?.turn ?? this.turn) < this.keepRecentTurns);
    // Also keep last 6 messages if the turn-based slice is too small.
    const tail = recent.length >= 2 ? recent : this.messages.slice(-6).filter((m) => m.role !== 'system');
    const compacted: ModelMessage[] = [
      ...system.slice(0, 2),
      ...(firstUser ? [firstUser] : []),
      { role: 'user', content: summary },
      ...tail,
    ];
    // rebuild tool metadata indexes
    this.messages = compacted;
    this.toolMeta = [];
    this.messages.forEach((m, i) => {
      if (m.role === 'tool' && m.name) this.toolMeta.push({ index: i, turn: this.turn, name: m.name });
    });
    this.compactions++;
    this.onCompacted?.(summary);
    return { compacted: true, summary, tokensBefore: before, tokensAfter: this.tokenEstimate() };
  }

  stats(): ContextStats {
    return { tokens: this.tokenEstimate(), messages: this.messages.length, compactions: this.compactions, prunedToolOutputs: this.prunedToolOutputs };
  }
}
