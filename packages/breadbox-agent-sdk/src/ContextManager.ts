// SPDX-License-Identifier: AGPL-3.0-only
import type { Catalog } from '@breadbox/catalog';
import type { AgentAttachment, AgentProjectSnapshot, ModelMessage, PlanStep } from './types.js';
import { inspectComponentCadIntegration } from './verifiers.js';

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

function quatToEulerDeg(q: number[] | undefined): [number, number, number] {
  const raw = Array.isArray(q) && q.length === 4 ? q : [0, 0, 0, 1];
  const len = Math.hypot(raw[0], raw[1], raw[2], raw[3]) || 1;
  const x = raw[0] / len, y = raw[1] / len, z = raw[2] / len, w = raw[3] / len;
  const sinr = 2 * (w * x + y * z);
  const cosr = 1 - 2 * (x * x + y * y);
  const rx = Math.atan2(sinr, cosr);
  const sinp = 2 * (w * y - z * x);
  const ry = Math.abs(sinp) >= 1 ? Math.sign(sinp) * (Math.PI / 2) : Math.asin(sinp);
  const siny = 2 * (w * z + x * y);
  const cosy = 1 - 2 * (y * y + z * z);
  const rz = Math.atan2(siny, cosy);
  const r = (v: number) => Math.round((v * 180) / Math.PI);
  return [r(rx), r(ry), r(rz)];
}

function worldBoundsSummary(pos: number[], q: number[] | undefined, bbox: number[]): string {
  const raw = Array.isArray(q) && q.length === 4 ? q : [0, 0, 0, 1];
  const len = Math.hypot(raw[0], raw[1], raw[2], raw[3]) || 1;
  const x = raw[0] / len, y = raw[1] / len, z = raw[2] / len, w = raw[3] / len;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  const axes: [number[], number[], number[]] = [
    [1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy)],
    [2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx)],
    [2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy)],
  ];
  const h = [bbox[0] / 2, bbox[1] / 2, bbox[2] / 2];
  const c = [pos[0], pos[1], pos[2] + h[2]];
  const ex = (k: number) => Math.abs(axes[0][k]) * h[0] + Math.abs(axes[1][k]) * h[1] + Math.abs(axes[2][k]) * h[2];
  const f = (v: number) => Math.round(v * 10) / 10;
  return `x[${f(c[0] - ex(0))}..${f(c[0] + ex(0))}] y[${f(c[1] - ex(1))}..${f(c[1] + ex(1))}] z[${f(c[2] - ex(2))}..${f(c[2] + ex(2))}]`;
}

/** Compact always-on project manifest (<2k tokens): component table with rotation & world AABB, CAD DFM & solid faces, netlist, sim env, file tree. */
export function buildProjectManifest(snapshot: AgentProjectSnapshot, catalog: Catalog, opts: ManifestOptions = {}): string {
  const doc = snapshot.doc;
  const lines: string[] = [];
  const f = (v: number) => Math.round(v * 10) / 10;
  const integration = inspectComponentCadIntegration(snapshot, catalog);
  const collisionsByComp = new Map<string, typeof integration.collisions>();
  for (const col of integration.collisions) {
    const arr = collisionsByComp.get(col.componentId) ?? [];
    arr.push(col);
    collisionsByComp.set(col.componentId, arr);
  }

  lines.push(`PROJECT ${doc.meta.name} (${doc.id}) · activeTab=${opts.activeTab ?? 'design'} · selection=${opts.selection ?? 'none'}`);
  lines.push('COMPONENTS (id | partId | pos x,y,z mm | rot rx,ry,rz deg | world AABB mm | label):');
  for (const [id, c] of Object.entries(doc.components)) {
    const part = catalog.get(c.partId);
    const bbox = (part?.mechanical.bbox ?? [40, 30, 12]) as number[];
    const pos = c.transform.position.map((n) => Math.round(n * 10) / 10).join(',');
    const rot = quatToEulerDeg(c.transform.rotation as number[] | undefined).join(',');
    const aabb = worldBoundsSummary(c.transform.position as number[], c.transform.rotation as number[] | undefined, bbox);
    const flags: string[] = [];
    const cols = collisionsByComp.get(id);
    if (cols && cols.length > 0) {
      for (const col of cols.slice(0, 2)) {
        const maxPen = Math.max(...col.penetrationMm);
        flags.push(`CLIP:${col.solidName} ${f(maxPen)}mm`);
      }
      if (cols.length > 2) flags.push(`+${cols.length - 2} more`);
    }
    const sup = integration.supports[id];
    if (sup && !sup.supported && !(cols && cols.length > 0)) {
      flags.push(`FLOATING gap=${f(sup.gapMm)}mm`);
    }
    const flagSuffix = flags.length > 0 ? ` | [${flags.join(', ')}]` : '';
    lines.push(`- ${id} | ${c.partId} | ${pos} | ${rot} | ${aabb} | ${c.label ?? part?.name ?? '?'}${flagSuffix}`);
  }
  const MAX_CAD_MODELS = 24;
  const MAX_CAD_SUBSOLIDS = 16;
  if (integration.models.length > 0) {
    lines.push('CAD DFM & SOLID FACES:');
    for (const m of integration.models.slice(0, MAX_CAD_MODELS)) {
      const dfmBits: string[] = [];
      if (m.printReady !== undefined) dfmBits.push(`printReady=${m.printReady}`);
      if (m.watertight !== undefined) dfmBits.push(`watertight=${m.watertight}`);
      if (m.shells !== undefined) dfmBits.push(`shells=${m.shells}`);
      if (m.overhangPct !== undefined) dfmBits.push(`overhang=${f(m.overhangPct)}%`);
      if (m.minWallMm !== undefined) dfmBits.push(`minWall=${f(m.minWallMm)}mm`);
      const dfmStr = dfmBits.length > 0 ? ` | ${dfmBits.join(' ')}` : '';
      lines.push(
        `- ${m.label} | x[${f(m.min[0])}..${f(m.max[0])}] y[${f(m.min[1])}..${f(m.max[1])}] z[${f(m.min[2])}..${f(m.max[2])}] mm | topZ=[${m.topFaces.join(',')}] sideX=[${m.sideX.join(',')}] sideY=[${m.sideY.join(',')}]${dfmStr}`,
      );
      for (const s of m.solids.slice(0, MAX_CAD_SUBSOLIDS)) {
        if (m.solids.length === 1 && s.name === `${m.label}:body`) continue;
        lines.push(
          `  · ${s.name}: x[${f(s.min[0])}..${f(s.max[0])}] y[${f(s.min[1])}..${f(s.max[1])}] z[${f(s.min[2])}..${f(s.max[2])}] topZ=${f(s.topZ)}`,
        );
      }
      if (m.solids.length > MAX_CAD_SUBSOLIDS) {
        lines.push(`  · ... [${m.solids.length - MAX_CAD_SUBSOLIDS} more sub-solid(s) truncated; call get_diagnostics for full list]`);
      }
    }
    if (integration.models.length > MAX_CAD_MODELS) {
      lines.push(`- ... [${integration.models.length - MAX_CAD_MODELS} more CAD model(s) truncated; call get_diagnostics for full list]`);
    }
  } else {
    const cadPlan = ((doc as any).build?.cad ?? []) as Array<{ kind?: string; options?: Record<string, any> }>;
    if (cadPlan.length > 0) {
      lines.push('CAD DFM & SOLID FACES:');
      for (const item of cadPlan.slice(0, MAX_CAD_MODELS)) {
        const label = item.kind === 'custom' ? `custom:${item.options?.name ?? item.options?.custom?.name ?? 'custom'}` : item.kind ?? 'plate';
        lines.push(`- ${label} (pending geometry)`);
      }
      if (cadPlan.length > MAX_CAD_MODELS) {
        lines.push(`- ... [${cadPlan.length - MAX_CAD_MODELS} more pending CAD model(s) truncated]`);
      }
    }
  }
  const simArena = (snapshot.simConfig?.arena ?? (doc as any).build?.arena) as any;
  if (simArena?.environment || simArena?.spawn) {
    const sp = simArena?.spawn;
    const env = simArena?.environment;
    const parts: string[] = [];
    if (sp) parts.push(`spawn(${sp.x ?? 0},${sp.y ?? 0},${sp.z ?? 0}m yaw=${Math.round(((sp.yaw ?? 0) * 180) / Math.PI)}° pitch=${Math.round(((sp.pitch ?? 0) * 180) / Math.PI)}° roll=${Math.round(((sp.roll ?? 0) * 180) / Math.PI)}°)`);
    if (env?.light !== undefined) parts.push(`light=${Math.round(env.light * 100)}%`);
    if (env?.wind?.speedMps) parts.push(`wind=${env.wind.speedMps}m/s@${env.wind.dirDeg ?? 0}°`);
    if (env?.water?.enabled || env?.water?.rain) parts.push(`water=${env.water.enabled ? `${env.water.levelM}m` : 'off'} rain=${Math.round((env.water.rain ?? 0) * 100)}%`);
    if (env?.temperatureC !== undefined) parts.push(`temp=${env.temperatureC}°C`);
    if (parts.length > 0) lines.push(`SIM ARENA: ${parts.join(' · ')}`);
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
  private toolSchemaTokens = 0;
  private onCompacted?: (summary: string) => void;

  constructor(opts: { safeWindowTokens?: number; compactThreshold?: number; keepRecentTurns?: number; toolSchemaTokens?: number; onCompacted?: (summary: string) => void } = {}) {
    this.safeWindowTokens = opts.safeWindowTokens ?? 128_000;
    this.compactThreshold = opts.compactThreshold ?? 0.65;
    this.keepRecentTurns = opts.keepRecentTurns ?? 3;
    this.toolSchemaTokens = Math.max(0, opts.toolSchemaTokens ?? 0);
    this.onCompacted = opts.onCompacted;
  }

  /** Set tool-schema overhead (array of tool specs or precomputed token estimate) so compaction accounts for tool definitions. */
  setTools(tools: Array<{ name: string; description: string; parameters: Record<string, unknown> }> | number): void {
    this.toolSchemaTokens = typeof tools === 'number' ? Math.max(0, tools) : estimateTokens(JSON.stringify(tools));
  }

  setSystem(content: string): void {
    this.messages[0] = { role: 'system', content };
  }
  addSystem(content: string): void {
    this.messages.unshift({ role: 'system', content });
  }
  addUser(content: string, attachments?: AgentAttachment[]): void {
    this.messages.push({ role: 'user', content, ...(attachments?.length ? { attachments } : {}) });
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

  /** Prune verbose tool outputs older than 3 turns (keep part specs & pin maps much longer so wiring doesn't re-fetch). */
  pruneOldToolOutputs(): number {
    let pruned = 0;
    for (const meta of this.toolMeta) {
      const ttl = meta.name === 'inspect_part_specs' || meta.name === 'get_netlist' ? 20 : 3;
      if (this.turn - meta.turn <= ttl) continue;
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
    return (
      this.toolSchemaTokens +
      this.messages.reduce((sum, m) => {
        let t = estimateTokens(m.content ?? '');
        for (const a of m.attachments ?? []) {
          t += a.kind === 'image' ? 1500 : estimateTokens(a.text ?? '');
        }
        if (m.tool_calls) t += estimateTokens(JSON.stringify(m.tool_calls));
        return sum + t + 4;
      }, 0)
    );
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

    // Group non-system messages into atomic units that are always kept or dropped together.
    // A turn group = one assistant message (with optional tool_calls) + ALL immediately following
    // tool messages. A user message (or standalone assistant text message) is its own group.
    // This guarantees we never keep an assistant.tool_calls without every matching tool response
    // and never keep an orphan tool message (which would cause provider 400 errors).
    const groups: ModelMessage[][] = [];
    for (const m of this.messages) {
      if (m.role === 'system') continue;
      const lastGroup = groups[groups.length - 1];
      if (m.role === 'tool' && lastGroup) {
        // Tool responses stay attached to the preceding assistant turn group.
        lastGroup.push(m);
      } else if (m.role === 'assistant') {
        groups.push([m]);
      } else {
        groups.push([m]);
      }
    }

    // Preserve: system prompt(s), the original user task, working-memory summary, and the most
    // recent N complete turn groups (by keepRecentTurns).
    const system = this.messages.filter((m) => m.role === 'system');
    const firstUser = this.messages.find((m) => m.role === 'user');
    const candidateGroups = groups.filter((g) => !(g.length === 1 && g[0] === firstUser));
    const kept = candidateGroups.slice(-this.keepRecentTurns);
    // Tail fallback also preserves complete groups (never splits an assistant/tool group).
    const tailGroups = kept.length > 0 ? kept : candidateGroups.slice(-1);
    const compacted: ModelMessage[] = [
      ...system.slice(0, 2),
      ...(firstUser ? [firstUser] : []),
      { role: 'user', content: summary },
      ...tailGroups.flat(),
    ];
    // Preserve original toolMeta turn numbers so surviving tool outputs keep their real TTLs.
    const prevTurnByMsg = new Map<ModelMessage, number>();
    for (const meta of this.toolMeta) {
      const msg = this.messages[meta.index];
      if (msg) prevTurnByMsg.set(msg, meta.turn);
    }
    // Rebuild tool metadata indexes for the new message array.
    this.messages = compacted;
    this.toolMeta = [];
    this.messages.forEach((m, i) => {
      if (m.role === 'tool' && m.name) this.toolMeta.push({ index: i, turn: prevTurnByMsg.get(m) ?? this.turn, name: m.name });
    });
    this.compactions++;
    this.onCompacted?.(summary);
    return { compacted: true, summary, tokensBefore: before, tokensAfter: this.tokenEstimate() };
  }

  stats(): ContextStats {
    return { tokens: this.tokenEstimate(), messages: this.messages.length, compactions: this.compactions, prunedToolOutputs: this.prunedToolOutputs };
  }
}
