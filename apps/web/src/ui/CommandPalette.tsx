// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from './icons';
import { Kbd } from './controls';
import { safeLocalStorageGetJson, safeLocalStorageSetJson } from './hooks';

export interface CommandItem {
  id: string;
  label: string;
  description?: string;
  category: string;
  keywords?: readonly string[];
  shortcut?: readonly string[] | string;
  icon?: IconName;
  disabled?: boolean;
  onSelect?: () => void;
}

export interface ScoredCommand {
  command: CommandItem;
  score: number;
  matches: number[];
  recent: boolean;
}

export interface CommandGroup {
  category: string;
  items: ScoredCommand[];
}

export interface FilterCommandsOptions {
  recentIds?: readonly string[];
  includeDisabled?: boolean;
  limit?: number;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: readonly CommandItem[];
  onExecute?: (command: CommandItem) => void;
  recentStorageKey?: string;
  maxRecent?: number;
  placeholder?: string;
  title?: string;
  emptyMessage?: string;
  /** Optional external recent IDs; when omitted, reads/writes safe localStorage. */
  recentIds?: readonly string[];
  onRecentChange?: (ids: string[]) => void;
  /** Optional command IDs pinned to the very top when the search query is empty. */
  pinnedIds?: readonly string[];
  /** Keyboard hint shown in the footer. */
  shortcutHint?: string;
}

const DEFAULT_RECENT_KEY = 'breadbox.commandPalette.recent';
const DEFAULT_MAX_RECENT = 6;
const MAX_QUERY_LENGTH = 128;

function isWordBoundary(text: string, index: number): boolean {
  if (index <= 0) return true;
  const prev = text[index - 1];
  const curr = text[index];
  if (prev === ' ' || prev === '-' || prev === '_' || prev === '/' || prev === ':' || prev === '.') {
    return true;
  }
  return prev === prev.toLowerCase() && curr === curr.toUpperCase() && curr !== curr.toLowerCase();
}

/**
 * Pure fuzzy subsequence scorer.
 * Returns null when `query` does not match `text` (case-insensitive).
 * Higher scores indicate stronger matches (exact > prefix > word-boundary > contiguous > subsequence).
 */
export function scoreFuzzyText(query: string, text: string): { score: number; matches: number[] } | null {
  const q = query.trim().slice(0, MAX_QUERY_LENGTH).toLowerCase();
  if (!q) return { score: 0, matches: [] };
  if (!text) return null;

  const lower = text.toLowerCase();

  // Exact match gets the highest boost.
  if (lower === q) {
    return {
      score: 1000 + Math.max(0, 80 - text.length),
      matches: Array.from({ length: q.length }, (_, i) => i),
    };
  }

  // Direct substring fast-path gives strong contiguous scoring.
  const subIdx = lower.indexOf(q);
  if (subIdx !== -1) {
    const boundaryBonus = isWordBoundary(text, subIdx) ? 120 : 0;
    const prefixBonus = subIdx === 0 ? 220 : 0;
    const lengthPenalty = Math.min(80, Math.max(0, text.length - q.length));
    return {
      score: 500 + prefixBonus + boundaryBonus - subIdx * 2 - lengthPenalty,
      matches: Array.from({ length: q.length }, (_, i) => subIdx + i),
    };
  }

  // Greedy subsequence matching with bonuses for consecutive chars and word boundaries.
  const matches: number[] = [];
  let qi = 0;
  let score = 0;
  let consecutive = 0;

  for (let ti = 0; ti < lower.length && qi < q.length; ti++) {
    if (lower[ti] === q[qi]) {
      matches.push(ti);
      let charScore = 10;
      if (ti === 0) charScore += 28;
      else if (isWordBoundary(text, ti)) charScore += 22;

      if (matches.length > 1 && matches[matches.length - 2] === ti - 1) {
        consecutive += 1;
        charScore += 18 + Math.min(consecutive * 6, 30);
      } else {
        consecutive = 0;
        const gap = matches.length > 1 ? ti - matches[matches.length - 2] - 1 : ti;
        charScore -= Math.min(gap * 1.5, 16);
      }

      score += charScore;
      qi += 1;
    }
  }

  if (qi < q.length) return null;

  // Slightly prefer shorter labels when scores tie.
  score -= Math.min(40, Math.max(0, text.length - q.length) * 0.5);
  return { score: Math.round(score * 100) / 100, matches };
}

/**
 * Pure fuzzy command scorer over label, category, keywords, and description.
 * Returns null when the command does not match a non-empty query.
 */
export function scoreCommandMatch(command: CommandItem, query: string): ScoredCommand | null {
  const trimmed = query.trim().slice(0, MAX_QUERY_LENGTH);
  if (!trimmed) {
    return { command, score: 0, matches: [], recent: false };
  }

  const labelRes = scoreFuzzyText(trimmed, command.label);
  const categoryRes = command.category ? scoreFuzzyText(trimmed, command.category) : null;
  const descriptionRes = command.description ? scoreFuzzyText(trimmed, command.description) : null;

  let bestKeywordScore = Number.NEGATIVE_INFINITY;
  if (command.keywords && command.keywords.length > 0) {
    for (const kw of command.keywords) {
      const kwRes = scoreFuzzyText(trimmed, kw);
      if (kwRes && kwRes.score > bestKeywordScore) {
        bestKeywordScore = kwRes.score;
      }
    }
  }

  // Multi-token fallback: every whitespace-separated token must match combined haystack.
  let tokenScore: number | null = null;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const haystack = [command.category, command.label, ...(command.keywords ?? []), command.description ?? ''].join(' ');
    let sum = 0;
    let allMatched = true;
    for (const token of tokens) {
      const res = scoreFuzzyText(token, haystack);
      if (!res) {
        allMatched = false;
        break;
      }
      sum += res.score * 0.45;
    }
    if (allMatched) tokenScore = Math.round(sum * 100) / 100;
  }

  const weighted: number[] = [];
  if (labelRes) weighted.push(labelRes.score * 1.4);
  if (bestKeywordScore > Number.NEGATIVE_INFINITY) weighted.push(bestKeywordScore * 1.0);
  if (categoryRes) weighted.push(categoryRes.score * 0.65);
  if (descriptionRes) weighted.push(descriptionRes.score * 0.5);
  if (tokenScore !== null) weighted.push(tokenScore);

  if (weighted.length === 0) return null;

  const bestScore = Math.max(...weighted);
  return {
    command,
    score: Math.round(bestScore * 100) / 100,
    matches: labelRes ? labelRes.matches : [],
    recent: false,
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= 160);
}

/**
 * Safely filters and ranks commands, promoting valid recent IDs without crashing
 * on duplicates, unknown IDs, or disabled items.
 */
export function filterCommands(
  commands: readonly CommandItem[],
  query: string,
  options: FilterCommandsOptions = {},
): ScoredCommand[] {
  const { recentIds = [], includeDisabled = true, limit } = options;
  const trimmed = query.trim().slice(0, MAX_QUERY_LENGTH);

  // Build unique recency rank map (0 = most recent).
  const recentRank = new Map<string, number>();
  for (const id of recentIds) {
    if (typeof id === 'string' && id.length > 0 && !recentRank.has(id)) {
      recentRank.set(id, recentRank.size);
    }
  }

  const scored: ScoredCommand[] = [];
  const seen = new Set<string>();

  for (const command of commands) {
    if (!command || typeof command.id !== 'string' || !command.id || seen.has(command.id)) continue;
    seen.add(command.id);
    if (!includeDisabled && command.disabled) continue;

    const match = scoreCommandMatch(command, trimmed);
    if (!match) continue;

    const rank = recentRank.get(command.id);
    const isRecent = rank !== undefined;
    const recentBoost = isRecent ? Math.max(20, 140 - rank * 15) : 0;

    // On empty query, recents float to the top in recency order.
    const totalScore = trimmed ? match.score + recentBoost * 0.25 : isRecent ? 1000 - rank : 0;

    scored.push({
      ...match,
      score: Math.round(totalScore * 100) / 100,
      recent: isRecent,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aDisabled = Boolean(a.command.disabled);
    const bDisabled = Boolean(b.command.disabled);
    if (aDisabled !== bDisabled) return aDisabled ? 1 : -1;
    const catCmp = a.command.category.localeCompare(b.command.category);
    if (catCmp !== 0) return catCmp;
    return a.command.label.localeCompare(b.command.label);
  });

  if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 0) {
    return scored.slice(0, Math.floor(limit));
  }
  return scored;
}

/**
 * Groups already-filtered commands by category while preserving order.
 * Recent items are placed in a dedicated "Recent" group when query is empty.
 */
export function groupCommands(items: readonly ScoredCommand[], query: string): CommandGroup[] {
  const isEmptyQuery = !query.trim();
  const groupMap = new Map<string, ScoredCommand[]>();

  for (const item of items) {
    const key = isEmptyQuery && item.recent ? 'Recent' : item.command.category || 'General';
    const list = groupMap.get(key);
    if (list) list.push(item);
    else groupMap.set(key, [item]);
  }

  return Array.from(groupMap.entries()).map(([category, groupItems]) => ({
    category,
    items: groupItems,
  }));
}

/** Safely updates the recent command IDs list (MRU, deduplicated, bounded). */
export function recordRecentCommandId(
  current: readonly string[],
  id: string,
  maxRecent = DEFAULT_MAX_RECENT,
): string[] {
  if (!id || typeof id !== 'string') return [...current];
  const cap = Number.isFinite(maxRecent) && maxRecent > 0 ? Math.floor(maxRecent) : DEFAULT_MAX_RECENT;
  return [id, ...current.filter((item) => typeof item === 'string' && item.length > 0 && item !== id)].slice(0, cap);
}

function normalizeShortcut(shortcut: CommandItem['shortcut']): string[] {
  if (!shortcut) return [];
  if (typeof shortcut === 'string') {
    return shortcut
      .split('+')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return shortcut.filter((s) => typeof s === 'string' && s.trim().length > 0);
}

function renderHighlightedLabel(label: string, matches: readonly number[]) {
  if (matches.length === 0) return label;
  const matchSet = new Set(matches);
  const parts: Array<{ text: string; hit: boolean }> = [];
  for (let i = 0; i < label.length; i++) {
    const hit = matchSet.has(i);
    const prev = parts[parts.length - 1];
    if (prev && prev.hit === hit) prev.text += label[i];
    else parts.push({ text: label[i], hit });
  }
  return parts.map((p, idx) =>
    p.hit ? (
      <mark
        key={idx}
        style={{
          background: 'var(--orange-soft)',
          color: 'var(--orange-dark)',
          borderRadius: 3,
          padding: '0 1px',
        }}
      >
        {p.text}
      </mark>
    ) : (
      <span key={idx}>{p.text}</span>
    ),
  );
}

/**
 * Self-contained Cmd/Ctrl+K Command Palette modal.
 * Tactile hardware theme, combobox/listbox ARIA semantics, keyboard navigation,
 * focus restoration on close, category grouping, and safe recent-command ranking.
 */
export function CommandPalette({
  open,
  onClose,
  commands,
  onExecute,
  recentStorageKey = DEFAULT_RECENT_KEY,
  maxRecent = DEFAULT_MAX_RECENT,
  placeholder = 'Type a command or search…',
  title = 'Command Palette',
  emptyMessage = 'No matching commands found.',
  recentIds: externalRecentIds,
  onRecentChange,
  pinnedIds,
  shortcutHint = 'Cmd/Ctrl+K',
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [internalRecentIds, setInternalRecentIds] = useState<string[]>(() =>
    safeLocalStorageGetJson<string[]>(recentStorageKey, [], isStringArray),
  );

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const titleId = useId();
  const listboxId = useId();
  const optionIdPrefix = useId();

  const recentIds = externalRecentIds ?? internalRecentIds;

  // Sync internal recents if storage key changes.
  useEffect(() => {
    if (externalRecentIds !== undefined) return;
    setInternalRecentIds(safeLocalStorageGetJson<string[]>(recentStorageKey, [], isStringArray));
  }, [externalRecentIds, recentStorageKey]);

  const filtered = useMemo(
    () => filterCommands(commands, query, { recentIds }),
    [commands, query, recentIds],
  );

  const groups = useMemo(() => {
    const raw = groupCommands(filtered, query);
    if (query.trim() || !pinnedIds || pinnedIds.length === 0) return raw;
    const pinnedSet = new Set(pinnedIds);
    const pinnedItems: ScoredCommand[] = [];
    for (const id of pinnedIds) {
      const hit = filtered.find((entry) => entry.command.id === id);
      if (hit) pinnedItems.push(hit);
    }
    if (pinnedItems.length === 0) return raw;
    const primaryCat = pinnedItems[0].command.category || 'Pinned';
    const remaining: CommandGroup[] = [];
    for (const g of raw) {
      const kept = g.items.filter((entry) => !pinnedSet.has(entry.command.id));
      if (kept.length > 0) remaining.push({ category: g.category, items: kept });
    }
    const existingPrimary = remaining.find((g) => g.category === primaryCat);
    if (existingPrimary) {
      existingPrimary.items = [...pinnedItems, ...existingPrimary.items];
      return [existingPrimary, ...remaining.filter((g) => g !== existingPrimary)];
    }
    return [{ category: primaryCat, items: pinnedItems }, ...remaining];
  }, [filtered, query, pinnedIds]);

  // Flat list aligned with rendered group order so ArrowUp/ArrowDown matches visuals.
  const orderedItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  // Focus input on open and restore previous focus on close.
  useEffect(() => {
    if (!open) return;
    if (typeof document !== 'undefined') {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    setQuery('');
    setActiveIndex(0);
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => inputRef.current?.focus()) : null;
    return () => {
      if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === 'function' && (typeof document === 'undefined' || document.contains(prev))) {
        prev.focus();
      }
    };
  }, [open]);

  // Keep active index within bounds whenever filtered items change.
  useEffect(() => {
    setActiveIndex((prev) => {
      if (orderedItems.length === 0) return 0;
      return prev >= orderedItems.length ? 0 : Math.max(0, prev);
    });
  }, [orderedItems.length]);

  // Scroll the active option into view.
  useEffect(() => {
    if (!open || orderedItems.length === 0) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    activeEl?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeIndex, orderedItems.length]);

  const executeCommand = useCallback(
    (entry: ScoredCommand | undefined) => {
      if (!entry || entry.command.disabled) return;
      const nextRecent = recordRecentCommandId(recentIds, entry.command.id, maxRecent);
      if (externalRecentIds === undefined) {
        setInternalRecentIds(nextRecent);
        safeLocalStorageSetJson(recentStorageKey, nextRecent);
      }
      onRecentChange?.(nextRecent);
      onClose();
      entry.command.onSelect?.();
      onExecute?.(entry.command);
    },
    [externalRecentIds, maxRecent, onClose, onExecute, onRecentChange, recentIds, recentStorageKey],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (orderedItems.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % orderedItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + orderedItems.length) % orderedItems.length);
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        setActiveIndex(0);
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        setActiveIndex(orderedItems.length - 1);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        executeCommand(orderedItems[activeIndex]);
      }
    },
    [activeIndex, executeCommand, onClose, orderedItems],
  );

  if (!open) return null;

  const activeEntry = orderedItems[activeIndex];
  const activeOptionId = activeEntry ? `${optionIdPrefix}-opt-${activeIndex}` : undefined;

  let runningIndex = 0;

  return (
    <div
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: '12vh 16px 24px',
        background: 'rgba(26, 26, 26, 0.28)',
        backdropFilter: 'blur(3px)',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="command-palette-dialog"
        style={{
          width: '100%',
          maxWidth: 600,
          maxHeight: '72vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--panel)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius)',
          boxShadow: 'var(--shadow-card)',
          overflow: 'hidden',
          color: 'var(--ink)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderBottom: '1px solid var(--border)',
            background: 'var(--panel)',
          }}
        >
          <span id={titleId} style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0,0,0,0)' }}>
            {title}
          </span>
          <Icon name="search" size={16} style={{ color: 'var(--ink-3)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-label={title}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            data-testid="command-palette-input"
            style={{
              flex: 1,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: 14,
              color: 'var(--ink)',
              minWidth: 0,
            }}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 24,
                height: 24,
                borderRadius: 6,
                color: 'var(--ink-3)',
              }}
            >
              <Icon name="x" size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
          >
            <Kbd>Esc</Kbd>
          </button>
        </div>

        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label="Available commands"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '6px',
            background: 'var(--panel)',
          }}
        >
          {orderedItems.length === 0 ? (
            <div
              role="status"
              data-testid="command-palette-empty"
              style={{
                padding: '32px 16px',
                textAlign: 'center',
                color: 'var(--ink-2)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Icon name="compass" size={20} style={{ color: 'var(--ink-3)' }} />
              <div style={{ fontWeight: 500 }}>{emptyMessage}</div>
              {query.trim() && (
                <div className="small muted">
                  No commands match <span className="mono">“{query.trim()}”</span>
                </div>
              )}
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.category} role="group" aria-label={group.category} style={{ marginBottom: 6 }}>
                <div
                  style={{
                    padding: '6px 10px 4px',
                    fontSize: 10.5,
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.06em',
                    color: 'var(--ink-3)',
                  }}
                >
                  {group.category}
                </div>
                {group.items.map((entry) => {
                  const idx = runningIndex++;
                  const selected = idx === activeIndex;
                  const keys = normalizeShortcut(entry.command.shortcut);
                  const optionId = `${optionIdPrefix}-opt-${idx}`;

                  return (
                    <div
                      key={entry.command.id}
                      id={optionId}
                      role="option"
                      aria-selected={selected}
                      aria-disabled={entry.command.disabled || undefined}
                      data-index={idx}
                      data-testid={`command-option-${entry.command.id}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onMouseDown={(e) => {
                        // Prevent input blur before click executes.
                        e.preventDefault();
                        executeCommand(entry);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        cursor: entry.command.disabled ? 'not-allowed' : 'pointer',
                        opacity: entry.command.disabled ? 0.5 : 1,
                        background: selected ? 'var(--orange-soft)' : 'transparent',
                        border: selected ? '1px solid var(--orange-border)' : '1px solid transparent',
                        transition: 'background 80ms ease, border-color 80ms ease',
                      }}
                    >
                      <span
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: 6,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          background: selected ? 'var(--panel)' : 'var(--well)',
                          border: `1px solid ${selected ? 'var(--orange-border)' : 'var(--border)'}`,
                          color: selected ? 'var(--orange-dark)' : 'var(--ink-2)',
                        }}
                      >
                        <Icon name={entry.command.icon ?? (entry.recent ? 'clock' : 'arrowRight')} size={14} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 500,
                            color: 'var(--ink)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {renderHighlightedLabel(entry.command.label, entry.matches)}
                        </div>
                        {entry.command.description && (
                          <div
                            style={{
                              fontSize: 11.5,
                              color: 'var(--ink-2)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {entry.command.description}
                          </div>
                        )}
                      </div>
                      {keys.length > 0 && (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                          {keys.map((keyLabel, ki) => (
                            <Kbd key={`${entry.command.id}-k-${ki}`}>{keyLabel}</Kbd>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '8px 14px',
            borderTop: '1px solid var(--border)',
            background: 'var(--panel-2)',
            fontSize: 11,
            color: 'var(--ink-2)',
          }}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> Navigate
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Kbd>Enter</Kbd> Run
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Kbd>Esc</Kbd> Close
            </span>
          </div>
          <span className="mono" style={{ color: 'var(--ink-3)', fontSize: 10.5 }}>
            {orderedItems.length} {orderedItems.length === 1 ? 'command' : 'commands'} · {shortcutHint}
          </span>
        </div>
      </div>
    </div>
  );
}
