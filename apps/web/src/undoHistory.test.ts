// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  HISTORY_LIMIT,
  emptyAgentUiSnapshot,
  normalizeAgentUiSnapshot,
  parseHistorySnapshot,
  projectDocContentHash,
  pushUndoSnapshot,
  redoSnapshot,
  serializeHistorySnapshot,
  undoSnapshot,
  withPreservedDocMeta,
  type AgentUiSnapshot,
  type HistorySnapshot,
} from './agentTypes';
import type { ProjectDoc } from './types';

function makeDoc(overrides: Partial<ProjectDoc> = {}): ProjectDoc {
  return {
    schemaVersion: '0.1',
    id: 'proj_test',
    meta: {
      name: 'Test Rover',
      ownerId: 'user_1',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      rev: 3,
    },
    catalogVersion: '0.1.0',
    components: {
      uno: {
        id: 'uno',
        partId: 'arduino-uno',
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      },
    },
    mates: {},
    nets: {},
    wires: {},
    firmware: {
      board: 'arduino-uno',
      framework: 'arduino',
      files: { 'sketch.ino': 'void setup() {}' },
      entry: 'sketch.ino',
      libraries: [],
    },
    ...overrides,
  };
}

function makeAgentState(overrides: Partial<AgentUiSnapshot> = {}): AgentUiSnapshot {
  return {
    ...emptyAgentUiSnapshot(),
    events: [
      { type: 'user', content: 'Add a sonar' },
      { type: 'assistant', content: 'Staged the change.' },
    ],
    plan: [{ id: 'p1', title: 'Add HC-SR04', status: 'done' }],
    skills: ['wiring'],
    sessionId: 'sess_1',
    agentLog: '2 turns · 1 tool call',
    agentError: null,
    undoDoc: null,
    ...overrides,
  };
}

describe('history snapshot serialization', () => {
  it('round-trips document and agent UI state', () => {
    const doc = makeDoc();
    const agent = makeAgentState({
      proposal: { id: 'prop_1', summary: 'Add sonar' } as any,
      undoDoc: JSON.stringify(makeDoc()),
    });
    const raw = serializeHistorySnapshot({ doc, agent });
    const parsed = parseHistorySnapshot(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.doc).toEqual(doc);
    expect(parsed!.agent).toEqual(agent);
  });

  it('parses legacy bare ProjectDoc entries with no agent state', () => {
    const doc = makeDoc();
    const parsed = parseHistorySnapshot(JSON.stringify(doc));
    expect(parsed).not.toBeNull();
    expect(parsed!.doc).toEqual(doc);
    expect(parsed!.agent).toBeNull();
  });

  it('rejects malformed snapshots', () => {
    expect(parseHistorySnapshot('not json')).toBeNull();
    expect(parseHistorySnapshot('null')).toBeNull();
    expect(parseHistorySnapshot('[]')).toBeNull();
    expect(parseHistorySnapshot('{"foo":1}')).toBeNull();
  });

  it('normalizes partial agent state safely', () => {
    const normalized = normalizeAgentUiSnapshot({ sessionId: 's1', skills: ['a'] });
    expect(normalized.events).toEqual([]);
    expect(normalized.proposal).toBeNull();
    expect(normalized.plan).toEqual([]);
    expect(normalized.skills).toEqual(['a']);
    expect(normalized.sessionId).toBe('s1');
    expect(normalized.agentLog).toBeNull();
    expect(normalized.agentError).toBeNull();
    expect(normalized.undoDoc).toBeNull();
  });
});

describe('undo/redo stacks', () => {
  it('pushUndoSnapshot clears redo and respects the history limit', () => {
    const history: string[] = [];
    const future: string[] = ['stale'];
    pushUndoSnapshot(history, future, 'snap1');
    expect(history).toEqual(['snap1']);
    expect(future).toEqual([]);

    const capped: string[] = [];
    const cappedFuture: string[] = [];
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) pushUndoSnapshot(capped, cappedFuture, `s${i}`);
    expect(capped).toHaveLength(HISTORY_LIMIT);
    expect(capped[0]).toBe('s5');
    expect(capped[capped.length - 1]).toBe(`s${HISTORY_LIMIT + 4}`);
  });

  it('restores doc and agent state through undo and redo (Accept & Apply flow)', () => {
    const baseDoc = makeDoc();
    const appliedDoc = makeDoc({
      components: {
        ...baseDoc.components,
        sonar: {
          id: 'sonar',
          partId: 'hc-sr04',
          transform: { position: [20, 0, 0], rotation: [0, 0, 0, 1] },
        },
      },
    });
    const proposal = { id: 'prop_1', summary: 'Add sonar', autoApplied: false } as any;
    const runEvents = [
      { type: 'user', content: 'Add sonar' },
      { type: 'proposal', proposal },
    ] as AgentUiSnapshot['events'];

    // Pre-apply snapshot: base doc + staged proposal visible in chat.
    const preApply: HistorySnapshot = {
      doc: baseDoc,
      agent: makeAgentState({ events: runEvents, proposal }),
    };
    const history: string[] = [];
    const future: string[] = [];
    pushUndoSnapshot(history, future, serializeHistorySnapshot(preApply));

    // After Accept & Apply: applied doc, proposal cleared from the chat.
    const current: HistorySnapshot = {
      doc: appliedDoc,
      agent: makeAgentState({ events: runEvents, proposal: null }),
    };
    const restored = undoSnapshot(history, future, serializeHistorySnapshot(current));
    expect(restored).not.toBeNull();
    expect(restored!.doc).toEqual(baseDoc);
    expect(restored!.agent!.proposal).toEqual(proposal);
    expect(restored!.agent!.events).toEqual(runEvents);
    expect(history).toHaveLength(0);
    expect(future).toHaveLength(1);

    // Redo restores the applied doc and clears the proposal again.
    const redone = redoSnapshot(history, future, serializeHistorySnapshot(restored!));
    expect(redone).not.toBeNull();
    expect(redone!.doc).toEqual(appliedDoc);
    expect(redone!.agent!.proposal).toBeNull();
    expect(history).toHaveLength(1);
    expect(future).toHaveLength(0);
  });

  it('keeps agent state in sync for manual edits', () => {
    const baseDoc = makeDoc();
    const movedDoc = makeDoc({
      components: {
        uno: {
          ...baseDoc.components.uno,
          transform: { position: [30, 0, 0], rotation: [0, 0, 0, 1] },
        },
      },
    });
    const agent = makeAgentState({ proposal: { id: 'prop_1' } as any });
    const history: string[] = [];
    const future: string[] = [];
    pushUndoSnapshot(history, future, serializeHistorySnapshot({ doc: baseDoc, agent }));
    const restored = undoSnapshot(history, future, serializeHistorySnapshot({ doc: movedDoc, agent }));
    expect(restored!.doc.components.uno.transform.position).toEqual([0, 0, 0]);
    expect(restored!.agent).toEqual(agent);
    const redone = redoSnapshot(history, future, serializeHistorySnapshot(restored!));
    expect(redone!.doc.components.uno.transform.position).toEqual([30, 0, 0]);
    expect(redone!.agent).toEqual(agent);
  });

  it('undo/redo on empty stacks return null without mutating', () => {
    const history: string[] = [];
    const future: string[] = [];
    expect(undoSnapshot(history, future, 'cur')).toBeNull();
    expect(redoSnapshot(history, future, 'cur')).toBeNull();
    expect(history).toEqual([]);
    expect(future).toEqual([]);
  });
});

describe('doc meta preservation and content hash', () => {
  it('keeps the live revision metadata when restoring an older snapshot', () => {
    const restored = makeDoc();
    restored.meta.rev = 2;
    restored.meta.ownerId = 'old_owner';
    restored.meta.createdAt = '2025-01-01T00:00:00.000Z';
    const current = makeDoc();
    current.meta.rev = 9;
    current.meta.ownerId = 'new_owner';
    current.meta.createdAt = '2026-06-01T00:00:00.000Z';
    const merged = withPreservedDocMeta(restored, current);
    expect(merged.meta.rev).toBe(9);
    expect(merged.meta.ownerId).toBe('new_owner');
    expect(merged.meta.createdAt).toBe('2026-06-01T00:00:00.000Z');
    expect(merged.meta.name).toBe('Test Rover');
  });

  it('hashes document content while ignoring rev and updatedAt', () => {
    const a = makeDoc();
    const b = makeDoc();
    b.meta.rev = 99;
    b.meta.updatedAt = '2026-12-31T00:00:00.000Z';
    expect(projectDocContentHash(a)).toBe(projectDocContentHash(b));

    const c = makeDoc();
    c.components.uno.transform.position = [10, 0, 0];
    expect(projectDocContentHash(a)).not.toBe(projectDocContentHash(c));
  });
});
