// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Version history DAG builder, topological ordering, common-ancestor lookup,
 * cycle rejection, and compact lane-assignment layout for visual rendering.
 * Pure and dependency-free so both Fastify handlers and UI renderers can use it.
 */

export class HistoryGraphError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'HistoryGraphError';
    this.code = code;
  }
}

export class HistoryCycleError extends HistoryGraphError {
  readonly cycle: string[];

  constructor(cycle: string[], message?: string) {
    super(
      message ?? `History DAG cycle detected: ${cycle.join(' -> ')}`,
      'HISTORY_CYCLE_ERROR',
    );
    this.name = 'HistoryCycleError';
    this.cycle = cycle;
  }
}

export class HistoryValidationError extends HistoryGraphError {
  constructor(message: string) {
    super(message, 'HISTORY_VALIDATION_ERROR');
    this.name = 'HistoryValidationError';
  }
}

export interface HistoryCommitInput {
  id: string;
  /** Zero parents for root commits, one for regular commits, two or more for merges. */
  parentIds: readonly string[];
  message: string;
  authorId: string;
  authorDisplayName?: string | null;
  timestamp: string;
  branch?: string | null;
  tag?: string | null;
}

export interface HistoryBranchRef {
  name: string;
  commitId: string;
  isDefault?: boolean;
}

export interface HistoryNode {
  id: string;
  parentIds: string[];
  childIds: string[];
  message: string;
  authorId: string;
  authorDisplayName: string | null;
  timestamp: string;
  branch: string | null;
  tag: string | null;
  branches: string[];
  isMerge: boolean;
  isRoot: boolean;
  depth: number;
  /** Topological index from oldest (0) to newest (N - 1). */
  topoIndex: number;
}

export interface HistoryGraphEdge {
  fromCommitId: string;
  toCommitId: string;
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
  isMergeParent: boolean;
}

export interface HistoryLayoutNode {
  id: string;
  /** Visual row index: 0 = newest (top), N-1 = oldest (bottom). */
  row: number;
  /** Horizontal lane index: 0 = primary lane, growing minimally for parallel branches. */
  lane: number;
  parentIds: string[];
  childIds: string[];
  message: string;
  authorId: string;
  authorDisplayName: string | null;
  timestamp: string;
  branch: string | null;
  tag: string | null;
  branches: string[];
  isMerge: boolean;
  isRoot: boolean;
  depth: number;
}

export interface HistoryGraphLayout {
  nodes: HistoryLayoutNode[];
  edges: HistoryGraphEdge[];
  laneCount: number;
  rowCount: number;
}

export interface HistoryDag {
  nodes: Map<string, HistoryNode>;
  roots: string[];
  heads: string[];
  branches: Map<string, string>;
  /** Oldest-first topological order (every parent appears before its children). */
  topoOrder: string[];
  /** Newest-first reverse topological order (every child appears before its parents). */
  reverseTopoOrder: string[];
}

export interface BuildHistoryDagOptions {
  /** Reject commits referencing a parent ID that is not in the commit list. Defaults to true. */
  strictParents?: boolean;
  branches?: readonly HistoryBranchRef[];
}

function compareCommitsOldestFirst(a: HistoryCommitInput, b: HistoryCommitInput): number {
  if (a.timestamp !== b.timestamp) return a.timestamp.localeCompare(b.timestamp);
  return a.id.localeCompare(b.id);
}

function compareCommitsNewestFirst(
  a: Pick<HistoryCommitInput, 'timestamp' | 'id'>,
  b: Pick<HistoryCommitInput, 'timestamp' | 'id'>,
): number {
  if (a.timestamp !== b.timestamp) return b.timestamp.localeCompare(a.timestamp);
  return a.id.localeCompare(b.id);
}

/**
 * Find a concrete cycle path in `parentIdsById` using three-color DFS, or return null if acyclic.
 */
export function findHistoryCycle(
  parentIdsById: ReadonlyMap<string, readonly string[]>,
): string[] | null {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;

  const color = new Map<string, number>();
  const stack: string[] = [];
  const stackIndex = new Map<string, number>();

  for (const id of parentIdsById.keys()) {
    color.set(id, WHITE);
  }

  const dfs = (nodeId: string): string[] | null => {
    color.set(nodeId, GRAY);
    stackIndex.set(nodeId, stack.length);
    stack.push(nodeId);

    const parents = parentIdsById.get(nodeId) ?? [];
    for (const parentId of parents) {
      if (!parentIdsById.has(parentId)) continue;
      if (parentId === nodeId) {
        return [nodeId, nodeId];
      }
      const state = color.get(parentId) ?? WHITE;
      if (state === GRAY) {
        const idx = stackIndex.get(parentId) ?? 0;
        return [...stack.slice(idx), parentId];
      }
      if (state === WHITE) {
        const found = dfs(parentId);
        if (found) return found;
      }
    }

    stack.pop();
    stackIndex.delete(nodeId);
    color.set(nodeId, BLACK);
    return null;
  };

  for (const id of parentIdsById.keys()) {
    if ((color.get(id) ?? WHITE) === WHITE) {
      const cycle = dfs(id);
      if (cycle) return cycle;
    }
  }

  return null;
}

/**
 * Compute deterministic oldest-first topological ordering (parents precede children)
 * using Kahn's algorithm. Throws `HistoryCycleError` if the graph contains a cycle.
 */
export function topologicalSortCommits(
  commits: readonly HistoryCommitInput[],
): string[] {
  const byId = new Map<string, HistoryCommitInput>();
  const parentMap = new Map<string, string[]>();

  for (const commit of commits) {
    const id = commit.id.trim();
    if (!id) throw new HistoryValidationError('Commit id must not be empty');
    if (byId.has(id)) {
      throw new HistoryValidationError(`Duplicate commit id "${id}"`);
    }
    byId.set(id, commit);
    const dedupedParents: string[] = [];
    const seen = new Set<string>();
    for (const rawParent of commit.parentIds) {
      const parentId = rawParent.trim();
      if (!parentId) {
        throw new HistoryValidationError(`Commit "${id}" contains an empty parent id`);
      }
      if (parentId === id) {
        throw new HistoryCycleError([id, id], `Commit "${id}" cannot be its own parent`);
      }
      if (!seen.has(parentId)) {
        seen.add(parentId);
        dedupedParents.push(parentId);
      }
    }
    parentMap.set(id, dedupedParents);
  }

  const inDegree = new Map<string, number>();
  const childrenById = new Map<string, string[]>();

  for (const id of byId.keys()) {
    inDegree.set(id, 0);
    childrenById.set(id, []);
  }

  for (const [id, parents] of parentMap) {
    for (const parentId of parents) {
      if (!byId.has(parentId)) continue;
      inDegree.set(id, (inDegree.get(id) ?? 0) + 1);
      childrenById.get(parentId)!.push(id);
    }
  }

  const ready: HistoryCommitInput[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) ready.push(byId.get(id)!);
  }
  ready.sort(compareCommitsOldestFirst);

  const order: string[] = [];
  while (ready.length > 0) {
    const current = ready.shift()!;
    order.push(current.id);
    for (const childId of childrenById.get(current.id) ?? []) {
      const nextDeg = (inDegree.get(childId) ?? 1) - 1;
      inDegree.set(childId, nextDeg);
      if (nextDeg === 0) {
        ready.push(byId.get(childId)!);
        ready.sort(compareCommitsOldestFirst);
      }
    }
  }

  if (order.length !== byId.size) {
    const cycle = findHistoryCycle(parentMap) ?? ['unknown'];
    throw new HistoryCycleError(cycle);
  }

  return order;
}

/**
 * Validate and build a complete commit/branch/merge DAG with topological ordering,
 * parent/child adjacency lists, depths, roots, heads, and branch refs.
 */
export function buildHistoryDag(
  commits: readonly HistoryCommitInput[],
  options: BuildHistoryDagOptions = {},
): HistoryDag {
  const strictParents = options.strictParents ?? true;
  const byId = new Map<string, HistoryCommitInput>();
  const parentIdsById = new Map<string, string[]>();

  for (const commit of commits) {
    const id = commit.id?.trim();
    if (!id) throw new HistoryValidationError('Commit id must not be empty');
    if (byId.has(id)) {
      throw new HistoryValidationError(`Duplicate commit id "${id}"`);
    }
    const dedupedParents: string[] = [];
    const seen = new Set<string>();
    for (const rawParent of commit.parentIds ?? []) {
      const parentId = rawParent.trim();
      if (!parentId) {
        throw new HistoryValidationError(`Commit "${id}" contains an empty parent id`);
      }
      if (parentId === id) {
        throw new HistoryCycleError([id, id], `Commit "${id}" cannot be its own parent`);
      }
      if (!seen.has(parentId)) {
        seen.add(parentId);
        dedupedParents.push(parentId);
      }
    }
    byId.set(id, { ...commit, id });
    parentIdsById.set(id, dedupedParents);
  }

  if (strictParents) {
    for (const [id, parents] of parentIdsById) {
      for (const parentId of parents) {
        if (!byId.has(parentId)) {
          throw new HistoryValidationError(
            `Commit "${id}" references missing parent commit "${parentId}"`,
          );
        }
      }
    }
  }

  const topoOrder = topologicalSortCommits(commits);
  const childIdsById = new Map<string, string[]>();
  for (const id of byId.keys()) {
    childIdsById.set(id, []);
  }
  for (const [id, parents] of parentIdsById) {
    for (const parentId of parents) {
      if (childIdsById.has(parentId)) {
        childIdsById.get(parentId)!.push(id);
      }
    }
  }
  for (const children of childIdsById.values()) {
    children.sort((a, b) => compareCommitsOldestFirst(byId.get(a)!, byId.get(b)!));
  }

  const branchNamesByCommit = new Map<string, string[]>();
  const branches = new Map<string, string>();
  for (const ref of options.branches ?? []) {
    const name = ref.name?.trim();
    const commitId = ref.commitId?.trim();
    if (!name || !commitId) {
      throw new HistoryValidationError('Branch ref must include non-empty name and commitId');
    }
    if (!byId.has(commitId)) {
      throw new HistoryValidationError(
        `Branch "${name}" references unknown commit "${commitId}"`,
      );
    }
    branches.set(name, commitId);
    const list = branchNamesByCommit.get(commitId) ?? [];
    if (!list.includes(name)) list.push(name);
    branchNamesByCommit.set(commitId, list);
  }

  const nodes = new Map<string, HistoryNode>();
  for (let i = 0; i < topoOrder.length; i++) {
    const id = topoOrder[i];
    const input = byId.get(id)!;
    const knownParents = parentIdsById.get(id)!.filter((p) => byId.has(p));
    let depth = 0;
    for (const p of knownParents) {
      const parentNode = nodes.get(p);
      if (parentNode && parentNode.depth + 1 > depth) {
        depth = parentNode.depth + 1;
      }
    }
    const childIds = childIdsById.get(id) ?? [];
    const nodeBranches = [...(branchNamesByCommit.get(id) ?? [])].sort();
    nodes.set(id, {
      id,
      parentIds: knownParents,
      childIds,
      message: input.message,
      authorId: input.authorId,
      authorDisplayName: input.authorDisplayName?.trim() || null,
      timestamp: input.timestamp,
      branch: input.branch?.trim() || null,
      tag: input.tag?.trim() || null,
      branches: nodeBranches,
      isMerge: knownParents.length > 1,
      isRoot: knownParents.length === 0,
      depth,
      topoIndex: i,
    });
  }

  const roots = topoOrder.filter((id) => nodes.get(id)!.isRoot);
  const heads = topoOrder.filter((id) => nodes.get(id)!.childIds.length === 0);
  const reverseTopoOrder = [...topoOrder].reverse();

  return {
    nodes,
    roots,
    heads,
    branches,
    topoOrder,
    reverseTopoOrder,
  };
}

/**
 * Check whether inserting a new commit with `parentIds` would keep `dag` acyclic.
 * Returns null if valid, or the cycle path if rejected.
 */
export function validateCommitAddition(
  dag: HistoryDag,
  commitId: string,
  parentIds: readonly string[],
): string[] | null {
  if (parentIds.includes(commitId)) {
    return [commitId, commitId];
  }
  const map = new Map<string, readonly string[]>();
  for (const [id, node] of dag.nodes) {
    map.set(id, node.parentIds);
  }
  map.set(commitId, [...parentIds]);
  return findHistoryCycle(map);
}

/**
 * Collect all ancestor commit IDs (including `startId`) with their shortest
 * distance from `startId`.
 */
export function collectAncestors(dag: HistoryDag, startId: string): Map<string, number> {
  if (!dag.nodes.has(startId)) {
    throw new HistoryValidationError(`Unknown commit "${startId}"`);
  }
  const distances = new Map<string, number>([[startId, 0]]);
  const queue: string[] = [startId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const dist = distances.get(currentId)!;
    const node = dag.nodes.get(currentId);
    if (!node) continue;
    for (const parentId of node.parentIds) {
      if (!distances.has(parentId)) {
        distances.set(parentId, dist + 1);
        queue.push(parentId);
      }
    }
  }

  return distances;
}

/**
 * Find the lowest common ancestor(s) (merge bases) between two commits.
 * Returns an array sorted deterministically (multiple entries occur in criss-cross merges).
 * Returns an empty array if the two commits share no common history.
 */
export function findCommonAncestors(
  dag: HistoryDag,
  commitA: string,
  commitB: string,
): string[] {
  const ancestorsA = collectAncestors(dag, commitA);
  const ancestorsB = collectAncestors(dag, commitB);

  const common = new Set<string>();
  for (const id of ancestorsA.keys()) {
    if (ancestorsB.has(id)) common.add(id);
  }
  if (common.size === 0) return [];

  // A common ancestor is "lowest" (a merge base) if none of its descendants are also common.
  const isStrictAncestorOfAnotherCommon = (candidate: string): boolean => {
    const queue = [...(dag.nodes.get(candidate)?.childIds ?? [])];
    const seen = new Set<string>();
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (seen.has(next)) continue;
      seen.add(next);
      if (common.has(next)) return true;
      for (const childId of dag.nodes.get(next)?.childIds ?? []) {
        if (!seen.has(childId)) queue.push(childId);
      }
    }
    return false;
  };

  const mergeBases: string[] = [];
  for (const id of common) {
    if (!isStrictAncestorOfAnotherCommon(id)) {
      mergeBases.push(id);
    }
  }

  mergeBases.sort((a, b) => {
    const nodeA = dag.nodes.get(a)!;
    const nodeB = dag.nodes.get(b)!;
    return compareCommitsNewestFirst(nodeA, nodeB);
  });

  return mergeBases;
}

/**
 * Return the single best (most recent, shortest combined path) common ancestor
 * between two commits, or null if disjoint.
 */
export function findLowestCommonAncestor(
  dag: HistoryDag,
  commitA: string,
  commitB: string,
): string | null {
  const bases = findCommonAncestors(dag, commitA, commitB);
  if (bases.length === 0) return null;
  if (bases.length === 1) return bases[0];

  const distA = collectAncestors(dag, commitA);
  const distB = collectAncestors(dag, commitB);
  bases.sort((a, b) => {
    const sumA = (distA.get(a) ?? Infinity) + (distB.get(a) ?? Infinity);
    const sumB = (distA.get(b) ?? Infinity) + (distB.get(b) ?? Infinity);
    if (sumA !== sumB) return sumA - sumB;
    return compareCommitsNewestFirst(dag.nodes.get(a)!, dag.nodes.get(b)!);
  });
  return bases[0];
}

/**
 * Compute a compact lane-assignment layout (newest commit on row 0, oldest on row N-1).
 * Reuses freed lanes greedily so linear histories stay in 1 lane and branches stay compact.
 */
export function assignHistoryLanes(dag: HistoryDag): HistoryGraphLayout {
  if (dag.nodes.size === 0) {
    return { nodes: [], edges: [], laneCount: 0, rowCount: 0 };
  }

  // Order rows newest-first while strictly preserving topological constraint:
  // every child must be placed in a smaller row index than all of its parents.
  const remainingChildren = new Map<string, number>();
  for (const [id, node] of dag.nodes) {
    remainingChildren.set(id, node.childIds.length);
  }

  const ready: HistoryNode[] = [];
  for (const id of dag.heads) {
    ready.push(dag.nodes.get(id)!);
  }
  ready.sort(compareCommitsNewestFirst);

  const orderedIds: string[] = [];
  while (ready.length > 0) {
    const node = ready.shift()!;
    orderedIds.push(node.id);
    for (const parentId of node.parentIds) {
      const nextCount = (remainingChildren.get(parentId) ?? 1) - 1;
      remainingChildren.set(parentId, nextCount);
      if (nextCount === 0) {
        ready.push(dag.nodes.get(parentId)!);
        ready.sort(compareCommitsNewestFirst);
      }
    }
  }

  // Active lanes hold the commit ID currently expected to appear next in that lane.
  const activeLanes: Array<string | null> = [];
  const laneByCommit = new Map<string, number>();
  const rowByCommit = new Map<string, number>();
  let maxLanes = 0;

  const firstFreeLane = (): number => {
    const freeIdx = activeLanes.indexOf(null);
    if (freeIdx !== -1) return freeIdx;
    activeLanes.push(null);
    return activeLanes.length - 1;
  };

  const layoutNodes: HistoryLayoutNode[] = [];

  for (let row = 0; row < orderedIds.length; row++) {
    const id = orderedIds[row];
    const node = dag.nodes.get(id)!;

    // Locate all active lanes waiting on this commit (happens on branch join / fork point).
    const waitingLanes: number[] = [];
    for (let l = 0; l < activeLanes.length; l++) {
      if (activeLanes[l] === id) waitingLanes.push(l);
    }

    let lane: number;
    if (waitingLanes.length > 0) {
      lane = waitingLanes[0];
      // Collapse secondary lanes that converge into this commit so they can be reused.
      for (let i = 1; i < waitingLanes.length; i++) {
        activeLanes[waitingLanes[i]] = null;
      }
    } else {
      lane = firstFreeLane();
    }

    laneByCommit.set(id, lane);
    rowByCommit.set(id, row);

    // Assign parent lane reservations: first parent inherits this lane when unclaimed.
    if (node.parentIds.length === 0) {
      activeLanes[lane] = null;
    } else {
      const [firstParent, ...mergeParents] = node.parentIds;
      const existingFirstIdx = activeLanes.indexOf(firstParent);
      if (existingFirstIdx !== -1 && existingFirstIdx !== lane) {
        // First parent already owns another lane; release current lane for reuse.
        activeLanes[lane] = null;
      } else {
        activeLanes[lane] = firstParent;
      }

      for (const mergeParent of mergeParents) {
        if (activeLanes.includes(mergeParent)) continue;
        const mergeLane = firstFreeLane();
        activeLanes[mergeLane] = mergeParent;
      }
    }

    // Track peak active lane width before trailing null cleanup.
    for (let l = activeLanes.length - 1; l >= 0; l--) {
      if (activeLanes[l] !== null) {
        maxLanes = Math.max(maxLanes, l + 1);
        break;
      }
    }
    maxLanes = Math.max(maxLanes, lane + 1);

    // Trim trailing null slots to keep activeLanes compact.
    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop();
    }

    layoutNodes.push({
      id: node.id,
      row,
      lane,
      parentIds: [...node.parentIds],
      childIds: [...node.childIds],
      message: node.message,
      authorId: node.authorId,
      authorDisplayName: node.authorDisplayName,
      timestamp: node.timestamp,
      branch: node.branch,
      tag: node.tag,
      branches: [...node.branches],
      isMerge: node.isMerge,
      isRoot: node.isRoot,
      depth: node.depth,
    });
  }

  const edges: HistoryGraphEdge[] = [];
  for (const node of layoutNodes) {
    for (let i = 0; i < node.parentIds.length; i++) {
      const parentId = node.parentIds[i];
      const toRow = rowByCommit.get(parentId);
      const toLane = laneByCommit.get(parentId);
      if (toRow === undefined || toLane === undefined) continue;
      edges.push({
        fromCommitId: node.id,
        toCommitId: parentId,
        fromRow: node.row,
        fromLane: node.lane,
        toRow,
        toLane,
        isMergeParent: i > 0,
      });
    }
  }

  return {
    nodes: layoutNodes,
    edges,
    laneCount: maxLanes,
    rowCount: layoutNodes.length,
  };
}
