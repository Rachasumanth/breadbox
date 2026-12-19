// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import http from 'node:http';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  ShadowWorkspace,
  ContextManager,
  BudgetGuard,
  runBreadboxAgent,
  verifyMechanical,
  OpenAICompatibleProvider,
  withTimeout,
  type AgentEvent,
  type AgentProjectSnapshot,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
} from '../src/index.js';

function snapshotFromTemplate(id = 'weather-station'): AgentProjectSnapshot {
  const doc = getTemplate(id);
  if (!doc) throw new Error(`missing template ${id}`);
  return { doc: structuredClone(doc), simConfig: { arena: { obstacles: [] } }, rlJobs: [] };
}

class ScriptedProvider implements ModelProvider {
  readonly name = 'scripted';
  requests: ModelRequest[] = [];
  constructor(private script: Array<(req: ModelRequest) => ModelResponse | Promise<ModelResponse>>) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    this.requests.push(structuredClone(req));
    const idx = Math.min(this.requests.length - 1, this.script.length - 1);
    return this.script[idx](req);
  }
}

function toolCallResponse(calls: Array<{ name: string; args?: Record<string, unknown> }>, content = ''): ModelResponse {
  return {
    model: 'scripted',
    content,
    toolCalls: calls.map((c, i) => ({
      id: `tc_${Date.now()}_${i}_${Math.floor(Math.random() * 1e6)}`,
      type: 'function',
      function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
    })),
    finishReason: 'tool_calls',
    usage: { promptTokens: 100, completionTokens: 30, totalTokens: 130, costUsd: 0.0005 },
  };
}

function textResponse(content: string): ModelResponse {
  return {
    model: 'scripted',
    content,
    toolCalls: [],
    finishReason: 'stop',
    usage: { promptTokens: 100, completionTokens: 30, totalTokens: 130, costUsd: 0.0005 },
  };
}

const SKIP_ALL = ['mechanical', 'cad', 'erc', 'compile', 'sim'];

describe('Agent SDK regression — protocol-safe compaction', () => {
  it('never orphans assistant tool_calls or tool results after compaction', () => {
    const cm = new ContextManager({ safeWindowTokens: 400, compactThreshold: 0.5, keepRecentTurns: 1 });
    cm.setSystem('SYSTEM');
    cm.addUser('Fix the rover');
    for (let t = 1; t <= 6; t++) {
      cm.startTurn(t);
      const id = `call_${t}`;
      cm.addAssistant(`turn ${t} note`, [{ id, type: 'function', function: { name: 'get_project_summary', arguments: '{}' } }]);
      cm.addTool(id, 'get_project_summary', 'x'.repeat(1400));
      cm.addAssistant(`follow up ${t} `.repeat(10));
    }
    const res = cm.maybeCompact('erc:PASS');
    expect(res.compacted).toBe(true);
    const msgs = cm.messages;
    const callIds = new Set<string>();
    for (const m of msgs) if (m.role === 'assistant' && m.tool_calls) for (const tc of m.tool_calls) callIds.add(tc.id);
    const toolIds = new Set(msgs.filter((m) => m.role === 'tool').map((m) => m.tool_call_id ?? ''));
    // Every tool response has a preceding assistant tool_call
    for (const id of toolIds) expect(callIds.has(id)).toBe(true);
    // Every assistant tool_call has its tool response
    for (const id of callIds) expect(toolIds.has(id)).toBe(true);
    // A tool message must immediately follow its assistant tool_calls group
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === 'assistant' && m.tool_calls?.length) {
        const expected = new Set(m.tool_calls.map((tc) => tc.id));
        let j = i + 1;
        while (j < msgs.length && msgs[j].role === 'tool') {
          expect(expected.has(msgs[j].tool_call_id ?? '')).toBe(true);
          expected.delete(msgs[j].tool_call_id ?? '');
          j++;
        }
        expect(expected.size).toBe(0);
      }
    }
  });
});

describe('Agent SDK regression — shadow checkpoints & tool args', () => {
  it('checkpoint + rollback restores the pre-mutation shadow state', () => {
    const snap = snapshotFromTemplate();
    const original = snap.doc.meta.name;
    const ws = new ShadowWorkspace(snap);
    ws.checkpoint();
    ws.shadow.doc.meta.name = 'mutated by tool';
    ws.rollback();
    expect(ws.shadow.doc.meta.name).toBe(original);
  });

  it('passes place_component id and connect_pins color through, and emits tool_call before tool_result', async () => {
    const snap = snapshotFromTemplate();
    const boardEntry = Object.entries(snap.doc.components).find(([, c]) => catalog.get(c.partId)?.electrical.boardRules);
    if (!boardEntry) throw new Error('template has no board');
    const [boardId, boardComp] = boardEntry;
    const boardPart = catalog.get(boardComp.partId)!;
    const dPin = boardPart.electrical.pins.find((p) => /^D\d+$/.test(p.id))?.id ?? boardPart.electrical.pins[0].id;
    const events: AgentEvent[] = [];
    const provider = new ScriptedProvider([
      () =>
        toolCallResponse([
          { name: 'place_component', args: { partId: 'led-5mm', id: 'status-led', position: [10, 10, 0] } },
          { name: 'connect_pins', args: { a: `${boardId}.${dPin}`, b: 'status-led.A', color: '#ff5500' } },
        ]),
      () => textResponse('Placed the status LED and wired it.'),
    ]);
    const proposal = await runBreadboxAgent({
      prompt: 'Wire a status LED to a pin with color',
      snapshot: snap,
      catalog,
      provider,
      mode: 'cobuild',
      skipVerifiers: SKIP_ALL,
      onEvent: (ev) => events.push(ev),
    });
    expect(proposal.shadow.doc.components['status-led']).toBeTruthy();
    expect(proposal.shadow.doc.components['status-led'].partId).toBe('led-5mm');
    const coloredWire = Object.values(proposal.shadow.doc.wires).find((w: any) => w.color === '#ff5500');
    expect(coloredWire).toBeTruthy();
    // tool_call emitted before its tool_result
    const callIdx = events.findIndex((e) => e.type === 'tool_call' && e.name === 'place_component');
    const resIdx = events.findIndex((e) => e.type === 'tool_result' && e.name === 'place_component');
    expect(callIdx).toBeGreaterThanOrEqual(0);
    expect(resIdx).toBeGreaterThan(callIdx);
  });
});

describe('Agent SDK regression — budgets, JSON-safe output, RL artifact honesty', () => {
  it('reports max_turns when the turn limit is exhausted', async () => {
    const provider = new ScriptedProvider([() => toolCallResponse([{ name: 'get_project_summary' }])]);
    const proposal = await runBreadboxAgent({
      prompt: 'what is in this project?',
      snapshot: snapshotFromTemplate(),
      catalog,
      provider,
      mode: 'cobuild',
      maxTurns: 1,
      skipVerifiers: SKIP_ALL,
    });
    expect(proposal.stopReason).toBe('max_turns');
    expect(proposal.turns).toBe(1);
  });

  it('BudgetGuard trips at >= maxTurns and >= cost limit; token usage never trips', () => {
    const g = new BudgetGuard({ maxTurns: 2, maxTotalTokens: 100, maxCostUsd: 0.01 });
    g.setTurns(2);
    expect(g.check().ok).toBe(false);
    expect(g.check().reason).toBe('max_turns');
    const g2 = new BudgetGuard({ maxTurns: 10, maxTotalTokens: 100, maxCostUsd: 1 });
    g2.addUsage({ promptTokens: 60, completionTokens: 40, totalTokens: 100, costUsd: 0 });
    expect(g2.check().ok).toBe(true);
    expect(g2.check().reason).toBeUndefined();
    expect(g2.usage().totalTokens).toBe(100);
    const g3 = new BudgetGuard({ maxTurns: 10, maxTotalTokens: 10000, maxCostUsd: 0.01 });
    g3.addUsage({ promptTokens: 10, completionTokens: 10, totalTokens: 20, costUsd: 0.01 });
    expect(g3.check().reason).toBe('cost_budget');
  });

  it('BudgetGuard defaults are unlimited: turns, tokens and cost never stop a run', () => {
    const g = new BudgetGuard();
    expect(g.limits.maxTurns).toBe(Number.POSITIVE_INFINITY);
    expect(g.limits.maxCostUsd).toBe(Number.POSITIVE_INFINITY);
    expect(g.limits.toolTimeoutMs).toBe(Number.POSITIVE_INFINITY);
    g.setTurns(100_000);
    g.addUsage({ promptTokens: 50_000_000, completionTokens: 10_000_000, totalTokens: 60_000_000, costUsd: 999 });
    expect(g.check().ok).toBe(true);
    expect(g.check().reason).toBeUndefined();
  });

  it('runs past the old 32-turn cap when no maxTurns is requested', async () => {
    const responses = Array.from({ length: 40 }, () => () => toolCallResponse([{ name: 'get_project_summary' }]));
    responses.push(() => textResponse('Done after a long run.'));
    const provider = new ScriptedProvider(responses);
    const proposal = await runBreadboxAgent({
      prompt: 'Keep inspecting until done',
      snapshot: snapshotFromTemplate(),
      catalog,
      provider,
      mode: 'cobuild',
      skipVerifiers: SKIP_ALL,
    });
    expect(proposal.turns).toBe(41);
    expect(proposal.stopReason).toBe('completed');
    expect(proposal.error).toBeUndefined();
  });

  it('withTimeout treats Infinity/0 as no timeout but still honors abort', async () => {
    const slow = new Promise<string>((resolve) => setTimeout(() => resolve('ok'), 30));
    await expect(withTimeout(slow, Number.POSITIVE_INFINITY, 'slow')).resolves.toBe('ok');
    const ac = new AbortController();
    const pending = withTimeout(new Promise<string>(() => {}), Number.POSITIVE_INFINITY, 'hang', ac.signal);
    ac.abort();
    await expect(pending).rejects.toThrow(/aborted/i);
  });

  it('keeps inspect_part_specs tool result valid JSON with all pins visible', async () => {
    const provider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'inspect_part_specs', args: { partId: 'esp32-devkit-v1' } }]),
      () => textResponse('Here are the pins.'),
    ]);
    await runBreadboxAgent({
      prompt: 'what pins does the ESP32 have?',
      snapshot: snapshotFromTemplate(),
      catalog,
      provider,
      mode: 'cobuild',
      skipVerifiers: SKIP_ALL,
    });
    const second = provider.requests[1];
    const toolMsg = second.messages.find((m) => m.role === 'tool' && m.name === 'inspect_part_specs');
    expect(toolMsg?.content).toBeTruthy();
    const parsed = JSON.parse(toolMsg!.content!);
    expect(parsed.ok).toBe(true);
    expect(parsed.data.part.id).toBe('esp32-devkit-v1');
    expect(parsed.data.part.electrical.pins.length).toBeGreaterThan(10);
  });

  it('export_rl_mcu_weights fails honestly when the RL artifact is unreachable (no fabricated weights)', async () => {
    const provider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'export_rl_mcu_weights', args: { jobId: 'job-missing' } }]),
      () => textResponse('Could not fetch the artifact.'),
    ]);
    const proposal = await runBreadboxAgent({
      prompt: 'Export RL policy_weights.h',
      snapshot: snapshotFromTemplate(),
      catalog,
      provider,
      mode: 'cobuild',
      user: { id: 'u1', email: 'u@example.com', verifiedEmail: true },
      rlApiBaseUrl: 'http://127.0.0.1:1',
      skipVerifiers: SKIP_ALL,
    });
    const call = proposal.toolCalls.find((t) => t.name === 'export_rl_mcu_weights');
    expect(call?.ok).toBe(false);
    expect(call?.errorCode).toBe('ERR_RL_ARTIFACT_UNAVAILABLE');
    const fake = Object.entries(proposal.shadow.doc.firmware.files).filter(([p, c]) => p.endsWith('policy_weights.h') && c.includes('POLICY_JOB_ID'));
    expect(fake.length).toBe(0);
  });
});

describe('Agent SDK regression — rotation-aware mechanical check', () => {
  it('uses rotated OBB bounds instead of axis-aligned bbox (no false overlap for rotated parts)', () => {
    const snap = snapshotFromTemplate();
    snap.doc.components = {
      a: { id: 'a', partId: 'unknown-part', transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      b: { id: 'b', partId: 'unknown-part', transform: { position: [37, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] } },
    } as any;
    snap.doc.nets = {};
    snap.doc.wires = {};
    // Fallback bbox 40x30x12: B rotated 90° about Z has X half-extent 15 -> 20+15-37 < 0 => separated.
    // The old AABB check (20+20-37 = 3 mm) would have reported a false overlap.
    expect(verifyMechanical(snap, catalog).pass).toBe(true);
    snap.doc.components.b.transform.position = [30, 0, 0];
    expect(verifyMechanical(snap, catalog).pass).toBe(false);
  });
});

describe('Agent SDK regression — provider streaming + timeout/cost', () => {
  it('streams assistant deltas and assembles tool calls from an OpenAI-compatible SSE endpoint', async () => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body);
        if (!parsed.stream) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: 'non-stream' }, finish_reason: 'stop' }] }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const frames = [
          { choices: [{ delta: { content: 'Hel' } }] },
          { choices: [{ delta: { content: 'lo ' } }] },
          { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'get_project_summary', arguments: '{"a"' } }] } }] },
          { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':1}' } }] } }] },
          { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 } },
        ];
        for (const f of frames) res.write(`data: ${JSON.stringify(f)}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as any).port;
    try {
      const provider = new OpenAICompatibleProvider({
        name: 'stub',
        apiKey: 'test',
        baseUrl: `http://127.0.0.1:${port}`,
        defaultModel: 'deepseek-v4p1-flash',
      });
      const deltas: string[] = [];
      const res = await provider.complete({
        model: 'deepseek-v4p1-flash',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [{ name: 'get_project_summary', description: 'x', parameters: { type: 'object', properties: {} } }],
        onDelta: (d) => deltas.push(d),
      });
      expect(deltas.join('')).toBe('Hello ');
      expect(res.content).toBe('Hello ');
      expect(res.toolCalls[0].function.name).toBe('get_project_summary');
      expect(res.toolCalls[0].function.arguments).toBe('{"a":1}');
      expect(res.finishReason).toBe('tool_calls');
      expect(res.usage.totalTokens).toBe(1500);
      expect(res.usage.costUsd).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
