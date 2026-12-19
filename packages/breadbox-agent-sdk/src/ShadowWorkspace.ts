// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import type { AgentProjectSnapshot, ProjectDiff, ProjectFileDiff } from './types.js';

export function cloneSnapshot(snapshot: AgentProjectSnapshot): AgentProjectSnapshot {
  return structuredClone(snapshot);
}

export function lineDiff(before: string, after: string, maxLines = 300): { added: number; removed: number; unified: string[] } {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  if (a.length * b.length > 250_000) {
    const setA = new Set(a);
    const setB = new Set(b);
    return {
      added: b.filter((l) => !setA.has(l)).length,
      removed: a.filter((l) => !setB.has(l)).length,
      unified: [...a.slice(0, 50).map((l) => `- ${l}`), ...b.slice(0, 50).map((l) => `+ ${l}`)].slice(0, maxLines),
    };
  }
  const n = a.length;
  const m = b.length;
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const unified: string[] = [];
  let added = 0;
  let removed = 0;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      unified.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) {
      unified.push(`+ ${b[j]}`);
      added++;
      j++;
    } else {
      unified.push(`- ${a[i]}`);
      removed++;
      i++;
    }
    if (unified.length > maxLines) break;
  }
  return { added, removed, unified };
}

const refs = (conns: Array<{ componentId: string; pinId: string }>) => conns.map((c) => `${c.componentId}.${c.pinId}`).sort();

export function diffSnapshots(before: AgentProjectSnapshot, after: AgentProjectSnapshot): ProjectDiff {
  const b = before.doc;
  const a = after.doc;
  const design = { added: [] as any[], removed: [] as any[], moved: [] as any[], modified: [] as any[], cadChanged: false };
  for (const [id, c] of Object.entries(a.components)) {
    const prev = b.components[id];
    if (!prev) design.added.push({ id, partId: c.partId, label: c.label });
    else if (JSON.stringify(prev.transform.position) !== JSON.stringify(c.transform.position)) {
      design.moved.push({ id, from: prev.transform.position, to: c.transform.position });
    } else if (JSON.stringify(prev.transform.rotation) !== JSON.stringify(c.transform.rotation) || prev.label !== c.label || JSON.stringify((prev as any).layout2D) !== JSON.stringify((c as any).layout2D)) {
      design.modified.push({ id, label: c.label });
    }
  }
  for (const [id, c] of Object.entries(b.components)) if (!a.components[id]) design.removed.push({ id, partId: c.partId });
  design.cadChanged =
    JSON.stringify((b as any).build?.cad ?? null) !== JSON.stringify((a as any).build?.cad ?? null) ||
    JSON.stringify(before.cadSolids ?? []) !== JSON.stringify(after.cadSolids ?? []) ||
    JSON.stringify((b as any).build?.cadCutouts ?? null) !== JSON.stringify((a as any).build?.cadCutouts ?? null);

  const wire = { added: [] as any[], removed: [] as any[], changed: [] as any[] };
  for (const [id, n] of Object.entries(a.nets)) {
    const prev = b.nets[id];
    if (!prev) wire.added.push({ id, connections: refs(n.connections), kind: n.kind });
    else if (JSON.stringify(refs(prev.connections)) !== JSON.stringify(refs(n.connections)) || prev.kind !== n.kind) {
      wire.changed.push({ id, before: refs(prev.connections), after: refs(n.connections) });
    }
  }
  for (const [id, n] of Object.entries(b.nets)) if (!a.nets[id]) wire.removed.push({ id, connections: refs(n.connections) });
  for (const [id, w] of Object.entries(a.wires)) {
    if (!b.wires[id] || JSON.stringify(b.wires[id]) !== JSON.stringify(w)) wire.changed.push({ id, wire: true });
  }
  for (const id of Object.keys(b.wires)) if (!a.wires[id]) wire.changed.push({ id, wire: true, removed: true });

  // Firmware metadata (libraries, board, entry, framework) can change without touching file
  // contents (e.g. library_install) — it must still count as a staged change.
  const bfw = b.firmware as any;
  const afw = a.firmware as any;
  const firmwareMetaChanged =
    bfw.board !== afw.board ||
    bfw.entry !== afw.entry ||
    bfw.framework !== afw.framework ||
    JSON.stringify(bfw.libraries ?? []) !== JSON.stringify(afw.libraries ?? []);

  const files: ProjectFileDiff[] = [];
  const bf = b.firmware.files ?? {};
  const af = a.firmware.files ?? {};
  for (const [path, content] of Object.entries(af)) {
    if (!(path in bf)) {
      const d = lineDiff('', content);
      files.push({ path, status: 'added', added: d.added, removed: d.removed, unified: d.unified, before: '', after: content });
    } else if (bf[path] !== content) {
      const d = lineDiff(bf[path], content);
      files.push({ path, status: 'modified', added: d.added, removed: d.removed, unified: d.unified, before: bf[path], after: content });
    }
  }
  for (const [path, content] of Object.entries(bf)) {
    if (!(path in af)) {
      const d = lineDiff(content, '');
      files.push({ path, status: 'removed', added: d.added, removed: d.removed, unified: d.unified, before: content, after: '' });
    }
  }
  const simChanged =
    JSON.stringify(b.simulation ?? null) !== JSON.stringify(a.simulation ?? null) ||
    JSON.stringify(before.simConfig ?? {}) !== JSON.stringify(after.simConfig ?? {}) ||
    JSON.stringify(before.rlJobs ?? []) !== JSON.stringify(after.rlJobs ?? []);
  const counts = {
    partsAdded: design.added.length,
    partsRemoved: design.removed.length,
    partsMoved: design.moved.length,
    partsModified: design.modified.length,
    netsAdded: wire.added.length,
    netsRemoved: wire.removed.length,
    netsChanged: wire.changed.length,
    filesAdded: files.filter((f) => f.status === 'added').length,
    filesModified: files.filter((f) => f.status === 'modified').length,
    filesRemoved: files.filter((f) => f.status === 'removed').length,
    linesAdded: files.reduce((s, f) => s + f.added, 0),
    linesRemoved: files.reduce((s, f) => s + f.removed, 0),
  };
  const summaryLines: string[] = [];
  if (counts.partsAdded) summaryLines.push(`+${counts.partsAdded} part${counts.partsAdded === 1 ? '' : 's'}`);
  if (counts.partsRemoved) summaryLines.push(`-${counts.partsRemoved} part${counts.partsRemoved === 1 ? '' : 's'}`);
  if (counts.partsMoved) summaryLines.push(`~${counts.partsMoved} part${counts.partsMoved === 1 ? '' : 's'} moved`);
  if (counts.partsModified) summaryLines.push(`~${counts.partsModified} part${counts.partsModified === 1 ? '' : 's'} modified`);
  if (design.cadChanged) summaryLines.push('~ CAD changed');
  if (counts.netsAdded) summaryLines.push(`+${counts.netsAdded} net${counts.netsAdded === 1 ? '' : 's'}`);
  if (counts.netsRemoved) summaryLines.push(`-${counts.netsRemoved} net${counts.netsRemoved === 1 ? '' : 's'}`);
  if (counts.netsChanged) summaryLines.push(`~${counts.netsChanged} net${counts.netsChanged === 1 ? '' : 's'} changed`);
  if (counts.filesAdded) summaryLines.push(`+${counts.filesAdded} file${counts.filesAdded === 1 ? '' : 's'}`);
  if (counts.filesModified) summaryLines.push(`~${counts.filesModified} file${counts.filesModified === 1 ? '' : 's'} edited`);
  if (counts.filesRemoved) summaryLines.push(`-${counts.filesRemoved} file${counts.filesRemoved === 1 ? '' : 's'}`);
  if (firmwareMetaChanged) summaryLines.push('~ firmware config changed');
  if (simChanged) summaryLines.push('~ simulation config changed');
  const hasChanges = summaryLines.length > 0;
  return {
    hasChanges,
    summaryLines,
    shortSummary: hasChanges ? summaryLines.slice(0, 4).join(' · ') : 'No changes',
    design,
    wire,
    code: { files },
    sim: { changed: simChanged },
    counts,
  };
}

/**
 * Transactional shadow workspace: every agent mutation targets the isolated
 * shadow snapshot; the live snapshot is never touched until an explicit commit.
 */
export class ShadowWorkspace {
  readonly live: AgentProjectSnapshot;
  shadow: AgentProjectSnapshot;
  readonly checkpoints = new Map<string, AgentProjectSnapshot>();
  private history: AgentProjectSnapshot[] = [];

  constructor(initial: AgentProjectSnapshot) {
    this.live = cloneSnapshot(initial);
    this.shadow = cloneSnapshot(initial);
  }

  reset(): void {
    this.shadow = cloneSnapshot(this.live);
    this.history = [];
  }

  /**
   * Snapshot the current shadow state BEFORE an in-place mutation (e.g. a tool handler
   * that mutates `ctx.shadow` directly). `rollback()` restores this pre-mutation state.
   */
  checkpoint(): void {
    this.history.push(cloneSnapshot(this.shadow));
    if (this.history.length > 40) this.history.shift();
  }

  mutate(fn: (draft: AgentProjectSnapshot) => void | AgentProjectSnapshot): void {
    this.checkpoint();
    const draft = cloneSnapshot(this.shadow);
    const result = fn(draft);
    this.shadow = result && result !== draft ? cloneSnapshot(result) : draft;
  }

  diff(): ProjectDiff {
    return diffSnapshots(this.live, this.shadow);
  }

  hasChanges(): boolean {
    return this.diff().hasChanges;
  }

  /** Return the staged shadow snapshot without touching live state. */
  stage(): AgentProjectSnapshot {
    return cloneSnapshot(this.shadow);
  }

  /** Atomically apply shadow onto a live target (returns the committed snapshot + checkpoint). */
  commit(): { snapshot: AgentProjectSnapshot; checkpointId: string } {
    const checkpointId = `chk_${randomUUID().slice(0, 8)}`;
    const committed = cloneSnapshot(this.shadow);
    this.checkpoints.set(checkpointId, cloneSnapshot(this.live));
    (this as { live: AgentProjectSnapshot }).live = committed;
    return { snapshot: committed, checkpointId };
  }

  rollback(checkpointId?: string): AgentProjectSnapshot {
    if (checkpointId && this.checkpoints.has(checkpointId)) {
      const snap = cloneSnapshot(this.checkpoints.get(checkpointId)!);
      (this as { live: AgentProjectSnapshot }).live = snap;
      this.shadow = cloneSnapshot(snap);
      return snap;
    }
    if (this.history.length > 0) {
      this.shadow = this.history.pop()!;
      return cloneSnapshot(this.shadow);
    }
    this.shadow = cloneSnapshot(this.live);
    return cloneSnapshot(this.shadow);
  }

  discard(): void {
    this.shadow = cloneSnapshot(this.live);
  }
}
