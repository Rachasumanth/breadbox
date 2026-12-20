// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamAgentRun } from './agentApi';
import type { AgentEvent, AgentProjectSnapshot } from './agentTypes';

function sseFrame(id: number, event: AgentEvent): string {
  return `event: ${event.type}\nid: ${id}\ndata: ${JSON.stringify(event)}\n\n`;
}

function sseResponse(frames: string[], failAfter = false): Response {
  const encoder = new TextEncoder();
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < frames.length) {
        controller.enqueue(encoder.encode(frames[index++]));
      } else if (failAfter) {
        controller.error(new Error('network error'));
      } else {
        controller.close();
      }
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const snapshot = {
  doc: { id: 'doc_1', meta: { rev: 1 }, components: {}, wires: [], code: { files: {} } },
} as unknown as AgentProjectSnapshot;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('streamAgentRun reconnect', () => {
  it('resumes from the last SSE id after a mid-stream network failure', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url === '/api/agent/run') {
        return sseResponse(
          [sseFrame(1, { type: 'session', sessionId: 'sess_reconnect' }), sseFrame(2, { type: 'turn', turn: 1 })],
          true,
        );
      }
      if (url === '/api/agent/stream/sess_reconnect?after=2') {
        return sseResponse([
          sseFrame(3, { type: 'assistant', content: 'Finished.' }),
          sseFrame(4, { type: 'proposal', proposal: { stopReason: 'completed' } as any }),
          sseFrame(5, { type: 'done', sessionId: 'sess_reconnect', stopReason: 'completed' }),
        ]);
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const events: AgentEvent[] = [];
    const sessions: string[] = [];
    const reconnecting: number[] = [];
    let reconnected = 0;

    await streamAgentRun(
      { prompt: 'add an led', snapshot, mode: 'cobuild', sessionId: 'sess_reconnect' },
      {
        onEvent: (ev) => events.push(ev),
        onSession: (id) => sessions.push(id),
        onReconnecting: (info) => reconnecting.push(info.attempt),
        onReconnected: () => {
          reconnected += 1;
        },
      },
    );

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('/api/agent/run');
    expect(calls[1].url).toBe('/api/agent/stream/sess_reconnect?after=2');
    expect(calls[1].init?.method).toBe('GET');
    expect(events.map((ev) => ev.type)).toEqual(['session', 'turn', 'assistant', 'proposal', 'done']);
    expect(sessions).toEqual(['sess_reconnect']);
    expect(reconnecting).toEqual([1]);
    expect(reconnected).toBe(1);
  }, 10_000);

  it('surfaces the interruption error when the server no longer knows the session', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/agent/run') {
        return sseResponse(
          [sseFrame(1, { type: 'session', sessionId: 'sess_gone' }), sseFrame(2, { type: 'turn', turn: 1 })],
          true,
        );
      }
      if (url.startsWith('/api/agent/stream/sess_gone')) {
        return new Response(JSON.stringify({ error: 'Session not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      streamAgentRun(
        { prompt: 'add an led', snapshot, mode: 'cobuild', sessionId: 'sess_gone' },
        { onEvent: () => {} },
      ),
    ).rejects.toThrow(/Connection to the agent stream was interrupted/);
    // It must resume, not start a second POST /api/agent/run.
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/agent/run')).toHaveLength(1);
  }, 10_000);
});
