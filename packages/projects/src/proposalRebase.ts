/**
 * Pure, immutable RFC 6902-compatible 3-way JSON proposal rebase engine.
 *
 * Enforces strict prototype-pollution guards (`__proto__`, `constructor`, `prototype`),
 * never mutates input documents or patches, detects true conflicts (`both_modified`,
 * `delete_vs_modify`, `add_mismatch`) with exact JSON Pointer paths, and supports
 * explicit `ours` / `theirs` / `manual` resolution.
 */

export type JsonPatchOp =
  | { op: 'add'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'replace'; path: string; value: unknown };

export type ConflictKind = 'both_modified' | 'delete_vs_modify' | 'add_mismatch';

export interface RebaseConflict {
  path: string;
  kind: ConflictKind;
  hasBase: boolean;
  baseValue?: unknown;
  hasOurs: boolean;
  oursValue?: unknown;
  hasTheirs: boolean;
  theirsValue?: unknown;
  deletedBy?: 'ours' | 'theirs';
  resolved: boolean;
  resolution?: 'ours' | 'theirs' | 'manual';
}

export type ConflictResolution =
  | { choice: 'ours' }
  | { choice: 'theirs' }
  | { choice: 'manual'; value: unknown }
  | { choice: 'manual'; delete: true };

export interface RebaseOptions {
  /**
   * Default policy when a conflict has no explicit entry in `resolutions`:
   * - `'manual'` (default): keep unresolved conflicts reported (`ok: false`), preview keeps `ours`.
   * - `'ours'`: resolve all unspecified conflicts with `current`.
   * - `'theirs'`: resolve all unspecified conflicts with `incoming`.
   */
  defaultResolution?: 'manual' | 'ours' | 'theirs';
  /** Per-path explicit resolutions keyed by exact RFC 6902 JSON Pointer. */
  resolutions?: Record<string, ConflictResolution>;
  /** Maximum object/array recursion depth (default: 64). */
  maxDepth?: number;
}

export interface RebaseStats {
  cleanMerges: number;
  autoConverged: number;
  conflicts: number;
  resolvedConflicts: number;
  unresolvedConflicts: number;
}

export interface RebaseResult<T = unknown> {
  ok: boolean;
  merged: T;
  conflicts: RebaseConflict[];
  unresolvedCount: number;
  appliedFromIncoming: JsonPatchOp[];
  oursOps: JsonPatchOp[];
  theirsOps: JsonPatchOp[];
  stats: RebaseStats;
}

export class ProposalSecurityError extends Error {
  readonly path: string;
  readonly token: string;

  constructor(path: string, token: string) {
    super(`Forbidden prototype-pollution key "${token}" at path "${path}"`);
    this.name = 'ProposalSecurityError';
    this.path = path;
    this.token = token;
  }
}

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const DEFAULT_MAX_DEPTH = 64;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}

export function escapeJsonPointerToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function unescapeJsonPointerToken(token: string): string {
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}

export function formatJsonPointer(tokens: readonly string[]): string {
  if (tokens.length === 0) return '';
  return `/${tokens.map(escapeJsonPointerToken).join('/')}`;
}

export function assertSafeJsonPointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) {
    throw new Error(`Invalid RFC 6902 JSON Pointer "${pointer}": must be "" or start with "/"`);
  }
  const tokens = pointer.slice(1).split('/').map(unescapeJsonPointerToken);
  for (const tok of tokens) {
    if (FORBIDDEN_KEYS.has(tok)) {
      throw new ProposalSecurityError(pointer, tok);
    }
  }
  return tokens;
}

export function parseJsonPointer(pointer: string): string[] {
  return assertSafeJsonPointer(pointer);
}

export function assertSafeObjectKeys(value: unknown, path = '', depth = 0, maxDepth = DEFAULT_MAX_DEPTH): void {
  if (depth > maxDepth) {
    throw new RangeError(`Maximum traversal depth (${maxDepth}) exceeded at path "${path}"`);
  }
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertSafeObjectKeys(value[i], `${path}/${i}`, depth + 1, maxDepth);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const key of Object.getOwnPropertyNames(value)) {
      const nextPath = `${path}/${escapeJsonPointerToken(key)}`;
      if (FORBIDDEN_KEYS.has(key)) {
        throw new ProposalSecurityError(nextPath, key);
      }
      assertSafeObjectKeys(value[key], nextPath, depth + 1, maxDepth);
    }
  }
}

function safeClone<T>(value: T, path = '', depth = 0, maxDepth = DEFAULT_MAX_DEPTH, seen = new WeakSet<object>()): T {
  if (depth > maxDepth) {
    throw new RangeError(`Maximum clone depth (${maxDepth}) exceeded at path "${path}"`);
  }
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value as object)) {
    throw new Error(`Circular reference detected at path "${path}"`);
  }
  seen.add(value as object);
  try {
    if (Array.isArray(value)) {
      const out = value.map((item, i) => safeClone(item, `${path}/${i}`, depth + 1, maxDepth, seen));
      return out as unknown as T;
    }
    if (isPlainObject(value)) {
      const out: Record<string, unknown> = {};
      for (const key of Object.getOwnPropertyNames(value)) {
        const nextPath = `${path}/${escapeJsonPointerToken(key)}`;
        if (FORBIDDEN_KEYS.has(key)) {
          throw new ProposalSecurityError(nextPath, key);
        }
        out[key] = safeClone(value[key], nextPath, depth + 1, maxDepth, seen);
      }
      return out as unknown as T;
    }
    return value;
  } finally {
    seen.delete(value as object);
  }
}

export function deepEqual(a: unknown, b: unknown, depth = 0, maxDepth = DEFAULT_MAX_DEPTH): boolean {
  if (depth > maxDepth) {
    throw new RangeError(`Maximum equality depth (${maxDepth}) exceeded`);
  }
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i], depth + 1, maxDepth)) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.getOwnPropertyNames(a);
    const keysB = Object.getOwnPropertyNames(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (FORBIDDEN_KEYS.has(k)) throw new ProposalSecurityError(`/${escapeJsonPointerToken(k)}`, k);
      if (!hasOwn(b, k)) return false;
      if (!deepEqual(a[k], b[k], depth + 1, maxDepth)) return false;
    }
    return true;
  }
  return false;
}

/**
 * Compute RFC 6902 patch operations (`add`, `remove`, `replace`) transforming `base` into `target`.
 */
export function diffJson(
  base: unknown,
  target: unknown,
  opts: { maxDepth?: number } = {},
): JsonPatchOp[] {
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  const ops: JsonPatchOp[] = [];

  const visit = (a: unknown, b: unknown, path: string, depth: number): void => {
    if (depth > maxDepth) {
      throw new RangeError(`Maximum diff depth (${maxDepth}) exceeded at path "${path}"`);
    }
    if (deepEqual(a, b, 0, maxDepth)) return;

    if (Array.isArray(a) && Array.isArray(b)) {
      const common = Math.min(a.length, b.length);
      for (let i = 0; i < common; i++) {
        visit(a[i], b[i], `${path}/${i}`, depth + 1);
      }
      if (b.length > a.length) {
        for (let i = a.length; i < b.length; i++) {
          ops.push({ op: 'add', path: `${path}/${i}`, value: safeClone(b[i], `${path}/${i}`, depth + 1, maxDepth) });
        }
      } else if (a.length > b.length) {
        // Emit removals from highest index down so sequential RFC 6902 apply stays valid.
        for (let i = a.length - 1; i >= b.length; i--) {
          ops.push({ op: 'remove', path: `${path}/${i}` });
        }
      }
      return;
    }

    if (isPlainObject(a) && isPlainObject(b)) {
      const allKeys = [...new Set([...Object.getOwnPropertyNames(a), ...Object.getOwnPropertyNames(b)])].sort();
      for (const key of allKeys) {
        const nextPath = `${path}/${escapeJsonPointerToken(key)}`;
        if (FORBIDDEN_KEYS.has(key)) throw new ProposalSecurityError(nextPath, key);
        const inA = hasOwn(a, key);
        const inB = hasOwn(b, key);
        if (inA && !inB) {
          ops.push({ op: 'remove', path: nextPath });
        } else if (!inA && inB) {
          ops.push({ op: 'add', path: nextPath, value: safeClone(b[key], nextPath, depth + 1, maxDepth) });
        } else {
          visit(a[key], b[key], nextPath, depth + 1);
        }
      }
      return;
    }

    ops.push({ op: 'replace', path, value: safeClone(b, path, depth, maxDepth) });
  };

  assertSafeObjectKeys(base, '', 0, maxDepth);
  assertSafeObjectKeys(target, '', 0, maxDepth);
  visit(base, target, '', 0);
  return ops;
}

/**
 * Pure, immutable RFC 6902 patch applier supporting `add`, `remove`, and `replace`.
 */
export function applyJsonPatch<T = unknown>(doc: T, ops: readonly JsonPatchOp[], opts: { maxDepth?: number } = {}): T {
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  let root: unknown = safeClone(doc, '', 0, maxDepth);

  for (const op of ops) {
    const tokens = parseJsonPointer(op.path);
    if (tokens.length === 0) {
      if (op.op === 'add' || op.op === 'replace') {
        root = safeClone(op.value, '', 0, maxDepth);
      } else {
        throw new Error('Cannot remove root document with path "".');
      }
      continue;
    }

    let parent: unknown = root;
    for (let i = 0; i < tokens.length - 1; i++) {
      const tok = tokens[i];
      if (Array.isArray(parent)) {
        const idx = Number(tok);
        if (!Number.isInteger(idx) || idx < 0 || idx >= parent.length) {
          throw new Error(`Array index "${tok}" out of range at "${op.path}"`);
        }
        parent = parent[idx];
      } else if (isPlainObject(parent)) {
        if (!hasOwn(parent, tok)) {
          throw new Error(`Missing parent key "${tok}" at "${op.path}"`);
        }
        parent = parent[tok];
      } else {
        throw new Error(`Cannot traverse non-container at "${op.path}"`);
      }
    }

    const last = tokens[tokens.length - 1];
    if (Array.isArray(parent)) {
      if (op.op === 'add' && last === '-') {
        parent.push(safeClone(op.value, op.path, 0, maxDepth));
        continue;
      }
      const idx = Number(last);
      if (!Number.isInteger(idx) || idx < 0) {
        throw new Error(`Invalid array index "${last}" at "${op.path}"`);
      }
      if (op.op === 'add') {
        if (idx > parent.length) throw new Error(`Array add index ${idx} out of range at "${op.path}"`);
        parent.splice(idx, 0, safeClone(op.value, op.path, 0, maxDepth));
      } else if (op.op === 'remove') {
        if (idx >= parent.length) throw new Error(`Array remove index ${idx} out of range at "${op.path}"`);
        parent.splice(idx, 1);
      } else {
        if (idx >= parent.length) throw new Error(`Array replace index ${idx} out of range at "${op.path}"`);
        parent[idx] = safeClone(op.value, op.path, 0, maxDepth);
      }
    } else if (isPlainObject(parent)) {
      if (op.op === 'add') {
        parent[last] = safeClone(op.value, op.path, 0, maxDepth);
      } else if (op.op === 'remove') {
        if (!hasOwn(parent, last)) throw new Error(`Cannot remove missing key "${last}" at "${op.path}"`);
        delete parent[last];
      } else {
        if (!hasOwn(parent, last)) throw new Error(`Cannot replace missing key "${last}" at "${op.path}"`);
        parent[last] = safeClone(op.value, op.path, 0, maxDepth);
      }
    } else {
      throw new Error(`Cannot apply "${op.op}" to non-container at "${op.path}"`);
    }
  }

  return root as T;
}

/**
 * Pure, immutable RFC 6902-compatible 3-way rebase engine.
 * Merges `incoming` changes (relative to `base`) onto `current`.
 */
export function rebaseProposal<TBase = unknown, TCurr = TBase, TInc = TBase, TOut = TBase>(
  base: TBase,
  current: TCurr,
  incoming: TInc,
  options: RebaseOptions = {},
): RebaseResult<TOut> {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const defaultResolution = options.defaultResolution ?? 'manual';
  const resolutions = options.resolutions ?? {};

  // Validate resolution keys upfront against prototype pollution
  for (const resPath of Object.keys(resolutions)) {
    assertSafeJsonPointer(resPath);
    const res = resolutions[resPath];
    if (res.choice === 'manual' && 'value' in res) {
      assertSafeObjectKeys(res.value, resPath, 0, maxDepth);
    }
  }

  assertSafeObjectKeys(base, '', 0, maxDepth);
  assertSafeObjectKeys(current, '', 0, maxDepth);
  assertSafeObjectKeys(incoming, '', 0, maxDepth);

  const oursOps = diffJson(base, current, { maxDepth });
  const theirsOps = diffJson(base, incoming, { maxDepth });

  const conflicts: RebaseConflict[] = [];
  const stats: RebaseStats = {
    cleanMerges: 0,
    autoConverged: 0,
    conflicts: 0,
    resolvedConflicts: 0,
    unresolvedConflicts: 0,
  };

  interface MergeOutcome {
    present: boolean;
    value?: unknown;
  }

  const handleConflict = (
    path: string,
    kind: ConflictKind,
    hasBase: boolean,
    baseValue: unknown,
    hasOurs: boolean,
    oursValue: unknown,
    hasTheirs: boolean,
    theirsValue: unknown,
    deletedBy?: 'ours' | 'theirs',
  ): MergeOutcome => {
    stats.conflicts += 1;
    const explicit = hasOwn(resolutions, path) ? resolutions[path] : undefined;
    const choice: ConflictResolution =
      explicit ?? (defaultResolution === 'ours' ? { choice: 'ours' } : defaultResolution === 'theirs' ? { choice: 'theirs' } : { choice: 'ours' });
    const resolved = explicit !== undefined || defaultResolution !== 'manual';

    const conflict: RebaseConflict = {
      path,
      kind,
      hasBase,
      ...(hasBase ? { baseValue: safeClone(baseValue, path, 0, maxDepth) } : {}),
      hasOurs,
      ...(hasOurs ? { oursValue: safeClone(oursValue, path, 0, maxDepth) } : {}),
      hasTheirs,
      ...(hasTheirs ? { theirsValue: safeClone(theirsValue, path, 0, maxDepth) } : {}),
      ...(deletedBy ? { deletedBy } : {}),
      resolved,
      ...(resolved ? { resolution: choice.choice } : {}),
    };
    conflicts.push(conflict);

    if (resolved) {
      stats.resolvedConflicts += 1;
      if (choice.choice === 'manual') {
        if ('delete' in choice && choice.delete) return { present: false };
        return { present: true, value: safeClone((choice as { choice: 'manual'; value: unknown }).value, path, 0, maxDepth) };
      }
      if (choice.choice === 'theirs') {
        return hasTheirs ? { present: true, value: safeClone(theirsValue, path, 0, maxDepth) } : { present: false };
      }
      return hasOurs ? { present: true, value: safeClone(oursValue, path, 0, maxDepth) } : { present: false };
    }

    stats.unresolvedConflicts += 1;
    // Preview keeps `ours` for unresolved conflicts.
    return hasOurs ? { present: true, value: safeClone(oursValue, path, 0, maxDepth) } : { present: false };
  };

  const mergeValues = (bVal: unknown, oVal: unknown, tVal: unknown, path: string, depth: number): MergeOutcome => {
    if (depth > maxDepth) {
      throw new RangeError(`Maximum merge depth (${maxDepth}) exceeded at path "${path}"`);
    }

    const oursChanged = !deepEqual(bVal, oVal, 0, maxDepth);
    const theirsChanged = !deepEqual(bVal, tVal, 0, maxDepth);

    if (!oursChanged && !theirsChanged) {
      return { present: true, value: safeClone(oVal, path, depth, maxDepth) };
    }
    if (oursChanged && !theirsChanged) {
      return { present: true, value: safeClone(oVal, path, depth, maxDepth) };
    }
    if (!oursChanged && theirsChanged) {
      stats.cleanMerges += 1;
      return { present: true, value: safeClone(tVal, path, depth, maxDepth) };
    }
    // Both changed
    if (deepEqual(oVal, tVal, 0, maxDepth)) {
      stats.autoConverged += 1;
      return { present: true, value: safeClone(oVal, path, depth, maxDepth) };
    }

    // Recurse key-by-key when all three are plain objects
    if (isPlainObject(bVal) && isPlainObject(oVal) && isPlainObject(tVal)) {
      const mergedObj: Record<string, unknown> = {};
      const keys = [
        ...new Set([
          ...Object.getOwnPropertyNames(bVal),
          ...Object.getOwnPropertyNames(oVal),
          ...Object.getOwnPropertyNames(tVal),
        ]),
      ].sort();

      for (const key of keys) {
        const nextPath = `${path}/${escapeJsonPointerToken(key)}`;
        if (FORBIDDEN_KEYS.has(key)) throw new ProposalSecurityError(nextPath, key);

        const inB = hasOwn(bVal, key);
        const inO = hasOwn(oVal, key);
        const inT = hasOwn(tVal, key);

        if (!inB) {
          // Newly added in ours, theirs, or both
          if (inO && !inT) {
            mergedObj[key] = safeClone(oVal[key], nextPath, depth + 1, maxDepth);
          } else if (!inO && inT) {
            stats.cleanMerges += 1;
            mergedObj[key] = safeClone(tVal[key], nextPath, depth + 1, maxDepth);
          } else if (inO && inT) {
            if (deepEqual(oVal[key], tVal[key], 0, maxDepth)) {
              stats.autoConverged += 1;
              mergedObj[key] = safeClone(oVal[key], nextPath, depth + 1, maxDepth);
            } else {
              const out = handleConflict(nextPath, 'add_mismatch', false, undefined, true, oVal[key], true, tVal[key]);
              if (out.present) mergedObj[key] = out.value;
            }
          }
          continue;
        }

        // Key existed in base
        if (!inO && !inT) {
          // Both deleted
          stats.autoConverged += 1;
          continue;
        }
        if (!inO && inT) {
          const tMod = !deepEqual(bVal[key], tVal[key], 0, maxDepth);
          if (!tMod) continue; // deleted by ours, untouched by theirs
          const out = handleConflict(nextPath, 'delete_vs_modify', true, bVal[key], false, undefined, true, tVal[key], 'ours');
          if (out.present) mergedObj[key] = out.value;
          continue;
        }
        if (inO && !inT) {
          const oMod = !deepEqual(bVal[key], oVal[key], 0, maxDepth);
          if (!oMod) {
            stats.cleanMerges += 1;
            continue; // untouched by ours, deleted by theirs
          }
          const out = handleConflict(nextPath, 'delete_vs_modify', true, bVal[key], true, oVal[key], false, undefined, 'theirs');
          if (out.present) mergedObj[key] = out.value;
          continue;
        }

        // Key present in all three
        const out = mergeValues(bVal[key], oVal[key], tVal[key], nextPath, depth + 1);
        if (out.present) mergedObj[key] = out.value;
      }

      return { present: true, value: mergedObj };
    }

    // Recurse element-by-element for arrays
    if (Array.isArray(bVal) && Array.isArray(oVal) && Array.isArray(tVal)) {
      const mergedArr: unknown[] = [];
      const maxLen = Math.max(bVal.length, oVal.length, tVal.length);
      for (let i = 0; i < maxLen; i++) {
        const nextPath = `${path}/${i}`;
        const inB = i < bVal.length;
        const inO = i < oVal.length;
        const inT = i < tVal.length;

        if (!inB) {
          if (inO && !inT) {
            mergedArr.push(safeClone(oVal[i], nextPath, depth + 1, maxDepth));
          } else if (!inO && inT) {
            stats.cleanMerges += 1;
            mergedArr.push(safeClone(tVal[i], nextPath, depth + 1, maxDepth));
          } else if (inO && inT) {
            if (deepEqual(oVal[i], tVal[i], 0, maxDepth)) {
              stats.autoConverged += 1;
              mergedArr.push(safeClone(oVal[i], nextPath, depth + 1, maxDepth));
            } else {
              const out = handleConflict(nextPath, 'add_mismatch', false, undefined, true, oVal[i], true, tVal[i]);
              if (out.present) mergedArr.push(out.value);
            }
          }
          continue;
        }

        if (!inO && !inT) {
          stats.autoConverged += 1;
          continue;
        }
        if (!inO && inT) {
          if (!deepEqual(bVal[i], tVal[i], 0, maxDepth)) {
            const out = handleConflict(nextPath, 'delete_vs_modify', true, bVal[i], false, undefined, true, tVal[i], 'ours');
            if (out.present) mergedArr.push(out.value);
          }
          continue;
        }
        if (inO && !inT) {
          if (!deepEqual(bVal[i], oVal[i], 0, maxDepth)) {
            const out = handleConflict(nextPath, 'delete_vs_modify', true, bVal[i], true, oVal[i], false, undefined, 'theirs');
            if (out.present) mergedArr.push(out.value);
          } else {
            stats.cleanMerges += 1;
          }
          continue;
        }

        const out = mergeValues(bVal[i], oVal[i], tVal[i], nextPath, depth + 1);
        if (out.present) mergedArr.push(out.value);
      }

      return { present: true, value: mergedArr };
    }

    return handleConflict(path, 'both_modified', true, bVal, true, oVal, true, tVal);
  };

  const mergedOutcome = mergeValues(base, current, incoming, '', 0);
  const merged = (mergedOutcome.present ? mergedOutcome.value : undefined) as TOut;
  const appliedFromIncoming = diffJson(current, merged, { maxDepth });

  return {
    ok: stats.unresolvedConflicts === 0,
    merged,
    conflicts,
    unresolvedCount: stats.unresolvedConflicts,
    appliedFromIncoming,
    oursOps,
    theirsOps,
    stats,
  };
}

/**
 * Resolve conflicts on a previously computed rebase by re-running against the
 * original `(base, current, incoming)` inputs with explicit resolutions.
 */
export function resolveRebaseConflicts<TBase = unknown, TCurr = TBase, TInc = TBase, TOut = TBase>(
  base: TBase,
  current: TCurr,
  incoming: TInc,
  resolutions: Record<string, ConflictResolution>,
  options: Omit<RebaseOptions, 'resolutions'> = {},
): RebaseResult<TOut> {
  return rebaseProposal<TBase, TCurr, TInc, TOut>(base, current, incoming, { ...options, resolutions });
}
