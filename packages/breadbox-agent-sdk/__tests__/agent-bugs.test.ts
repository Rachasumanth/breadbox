// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  runBreadboxAgent,
  LocalFallbackProvider,
  TOOL_BY_NAME,
  diffSnapshots,
  type AgentProjectSnapshot,
  type ModelProvider,
  type ModelResponse,
  type ToolContext,
} from '../src/index.js';
import { normalizeSkillUrl } from '../src/skillRegistry.js';

function snapshotFromTemplate(id = 'weather-station'): AgentProjectSnapshot {
  const doc = getTemplate(id);
  if (!doc) throw new Error(`missing template ${id}`);
  return { doc: structuredClone(doc), simConfig: { arena: {} }, rlJobs: [] };
}

function toolCallResponse(calls: Array<{ name: string; args?: Record<string, unknown> }>): ModelResponse {
  return {
    model: 'scripted',
    content: '',
    toolCalls: calls.map((c, i) => ({
      id: `tc_${Date.now()}_${i}_${Math.floor(Math.random() * 1e6)}`,
      type: 'function',
      function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
    })),
    finishReason: 'tool_calls',
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 },
  };
}

function textResponse(content: string): ModelResponse {
  return {
    model: 'scripted',
    content,
    toolCalls: [],
    finishReason: 'stop',
    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, costUsd: 0 },
  };
}

function makeCtx(doc: AgentProjectSnapshot['doc']): ToolContext {
  return {
    shadow: { doc },
    original: { doc: structuredClone(doc) },
    catalog,
    mode: 'cobuild',
    plan: [],
    skills: [],
    steerQueue: [],
  } as ToolContext;
}

describe('Agent SDK bugfixes — verifier gate cannot be bypassed', () => {
  it('runs the full mandatory verifier contract when the model only ran a partial run_verifiers subset', async () => {
    const snap = snapshotFromTemplate();
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1) return toolCallResponse([{ name: 'run_verifiers', args: { which: ['erc'] } }]);
        return textResponse('Done.');
      },
    };
    const proposal = await runBreadboxAgent({
      prompt: 'Build a complete robot from scratch',
      snapshot: snap,
      catalog,
      provider,
      mode: 'cobuild',
      // hardware-architect contract = mechanical,cad,erc,compile,sim → keep the fast gates active.
      skipVerifiers: ['compile', 'sim'],
    });
    const ids = proposal.verifiers.results.map((r) => r.id);
    expect(proposal.skills).toContain('hardware-architect');
    expect(ids).toContain('mechanical');
    expect(ids).toContain('cad');
    expect(ids).toContain('erc');
  });

  it('never reports verifiers.pass=true (or auto-applies) for an errored run with staged changes', async () => {
    const snap = snapshotFromTemplate();
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1) return toolCallResponse([{ name: 'place_component', args: { partId: 'led-5mm', id: 'x-led', position: [10, 10, 0] } }]);
        throw new Error('network exploded');
      },
    };
    const proposal = await runBreadboxAgent({
      prompt: 'Add a status LED on pin D12',
      snapshot: snap,
      catalog,
      provider,
      mode: 'autopilot',
    });
    expect(proposal.stopReason).toBe('error');
    expect(proposal.diff.hasChanges).toBe(true);
    expect(proposal.verifiers.pass).toBe(false);
    expect(proposal.verifiers.errors.join(' ')).toMatch(/not verified/i);
    expect(proposal.autoApplied ?? false).toBe(false);
  });

  it('does not execute tool handlers after the run has been aborted', async () => {
    const snap = snapshotFromTemplate();
    const ac = new AbortController();
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1) {
          // Abort arrives after the model responded but before the tool batch executes.
          ac.abort();
          return toolCallResponse([{ name: 'place_component', args: { partId: 'led-5mm', id: 'aborted-led', position: [10, 10, 0] } }]);
        }
        return textResponse('should not get here');
      },
    };
    const proposal = await runBreadboxAgent({
      prompt: 'Add a status LED on pin D12',
      snapshot: snap,
      catalog,
      provider,
      mode: 'cobuild',
      signal: ac.signal,
    });
    expect(proposal.stopReason).toBe('aborted');
    expect(proposal.shadow.doc.components['aborted-led']).toBeUndefined();
    expect(proposal.verifiers.pass).toBe(false);
  });

  it('Auto-Pilot never auto-applies staged changes when the run pauses for clarification', async () => {
    const snap = snapshotFromTemplate();
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1) return toolCallResponse([{ name: 'place_component', args: { partId: 'led-5mm', id: 'pending-led', position: [10, 10, 0] } }]);
        return toolCallResponse([{ name: 'ask_user_clarification', args: { question: 'Which pin should the LED use?' } }]);
      },
    };
    const proposal = await runBreadboxAgent({
      prompt: 'Add a status LED on pin D12',
      snapshot: snap,
      catalog,
      provider,
      mode: 'autopilot',
    });
    expect(proposal.stopReason).toBe('clarification');
    expect(proposal.diff.hasChanges).toBe(true);
    expect(proposal.autoApplied ?? false).toBe(false);
  });

  it('emits a live clarification event and carries structured choices on the proposal', async () => {
    const snap = snapshotFromTemplate();
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1)
          return toolCallResponse([
            {
              name: 'ask_user_clarification',
              args: { question: 'Which display should I add?', choices: ['ssd1306-oled-i2c', 'st7735-tft-spi'] },
            },
          ]);
        return textResponse('Done.');
      },
    };
    const events: any[] = [];
    const proposal = await runBreadboxAgent({
      prompt: 'Add a display',
      snapshot: snap,
      catalog,
      provider,
      mode: 'cobuild',
      onEvent: (ev) => events.push(ev),
    });
    expect(proposal.stopReason).toBe('clarification');
    expect(proposal.clarification).toEqual({
      question: 'Which display should I add?',
      choices: ['ssd1306-oled-i2c', 'st7735-tft-spi'],
    });
    expect(proposal.summary).toContain('Which display should I add?');
    expect(proposal.summary).toContain('1. ssd1306-oled-i2c');
    // The dedicated event must be emitted during the run so the UI can render choices live.
    const clarEv = events.find((e) => e.type === 'clarification');
    expect(clarEv).toBeDefined();
    expect(clarEv.question).toBe('Which display should I add?');
    expect(clarEv.choices).toEqual(['ssd1306-oled-i2c', 'st7735-tft-spi']);
  });

  it('ask_user_clarification tolerates {label,description} objects and missing question instead of hard-failing', async () => {
    const snap = snapshotFromTemplate();
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1)
          return toolCallResponse([
            {
              name: 'ask_user_clarification',
              // No `question` at all — choices only, objects + an `options` alias.
              args: {
                choices: [{ label: 'OLED', description: '0.96in I2C' }, 'TFT'],
                options: ['e-paper'],
              },
            },
          ]);
        return textResponse('Done.');
      },
    };
    const events: any[] = [];
    const proposal = await runBreadboxAgent({
      prompt: 'Add a display',
      snapshot: snap,
      catalog,
      provider,
      mode: 'cobuild',
      onEvent: (ev) => events.push(ev),
    });
    expect(proposal.stopReason).toBe('clarification');
    expect(proposal.clarification?.question).toBe('Which option do you prefer?');
    expect(proposal.clarification?.choices).toEqual(['OLED — 0.96in I2C', 'TFT', 'e-paper']);
    const clarEv = events.find((e) => e.type === 'clarification');
    expect(clarEv?.choices).toHaveLength(3);
    // No ERR_INVALID_ARGS tool failure — the model is never left retrying in a loop.
    expect(proposal.toolCalls.some((t) => t.name === 'ask_user_clarification' && !t.ok)).toBe(false);
  });

  it('starts with NO pre-made plan and lets the agent plan the workflow for the target', async () => {
    const snap = snapshotFromTemplate();
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1) {
          return toolCallResponse([
            {
              name: 'update_plan',
              args: {
                steps: [
                  { id: 'research', title: 'Research the target sensor', status: 'done' },
                  { id: 'implement', title: 'Implement the target feature', status: 'active' },
                ],
              },
            },
          ]);
        }
        return textResponse('Done.');
      },
    };
    const events: any[] = [];
    const proposal = await runBreadboxAgent({
      prompt: 'Add a status LED',
      snapshot: snap,
      catalog,
      provider,
      mode: 'cobuild',
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
      onEvent: (ev) => events.push(ev),
    });
    // The initial plan event must be empty — no fixed skill-routed workflow.
    const firstPlan = events.find((e) => e.type === 'plan');
    expect(firstPlan.plan).toEqual([]);
    // The agent's own target-specific plan is what ends up on the proposal.
    expect(proposal.plan.map((s) => s.title)).toEqual(['Research the target sensor', 'Implement the target feature']);
    expect(proposal.plan.some((s) => /BOM & power budget|Stage proposal for review/.test(s.title))).toBe(false);
  });

  it('emits a live shadow snapshot after each mutating tool for real-time view sync', async () => {
    const snap = snapshotFromTemplate();
    const boardEntry = Object.entries(snap.doc.components).find(([, c]) => catalog.get(c.partId)?.electrical.boardRules);
    if (!boardEntry) throw new Error('template has no board');
    const [boardId, boardComp] = boardEntry;
    const boardPart = catalog.get(boardComp.partId)!;
    const dPin = boardPart.electrical.pins.find((p) => /^D\d+$/.test(p.id))?.id ?? boardPart.electrical.pins[0].id;
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1) return toolCallResponse([{ name: 'place_component', args: { partId: 'led-5mm', id: 'live-led', position: [10, 10, 0] } }]);
        if (turn === 2) return toolCallResponse([{ name: 'connect_pins', args: { a: `${boardId}.${dPin}`, b: 'live-led.A' } }]);
        return textResponse('Done.');
      },
    };
    const events: any[] = [];
    const proposal = await runBreadboxAgent({
      prompt: 'Add a status LED on a digital pin',
      snapshot: snap,
      catalog,
      provider,
      mode: 'cobuild',
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
      onEvent: (ev) => events.push(ev),
    });
    const shadows = events.filter((e) => e.type === 'shadow');
    // One live snapshot per successful mutating tool call, before the final proposal.
    expect(shadows.length).toBeGreaterThanOrEqual(2);
    expect(shadows[0].snapshot.doc.components['live-led']).toBeDefined();
    // The second snapshot must also include the wiring mutation.
    const lastShadow = shadows[shadows.length - 1];
    expect(Object.values(lastShadow.snapshot.doc.nets).some((n: any) => n.connections.some((c: any) => c.componentId === 'live-led'))).toBe(true);
    // Snapshots precede the proposal and match its staged shadow.
    const proposalIdx = events.findIndex((e) => e.type === 'proposal');
    expect(events.findIndex((e) => e.type === 'shadow')).toBeLessThan(proposalIdx);
    expect(proposal.stopReason).toBe('completed');
  });

  it('returns an explicit error when a nested sub-agent tries to spawn another sub-agent', async () => {
    const snap = snapshotFromTemplate();
    let turn = 0;
    const provider: ModelProvider = {
      name: 'scripted',
      async complete() {
        turn++;
        if (turn === 1) return toolCallResponse([{ name: 'spawn_subagent', args: { task: 'do something' } }]);
        return textResponse('Done.');
      },
    };
    const proposal = await runBreadboxAgent({
      prompt: 'Build a complete robot from scratch',
      snapshot: snap,
      catalog,
      provider,
      mode: 'cobuild',
      disableSubagents: true,
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
    });
    const call = proposal.toolCalls.find((t) => t.name === 'spawn_subagent');
    expect(call?.ok).toBe(false);
    expect(call?.errorCode).toBe('ERR_SUBAGENT_DISABLED');
  });
});

describe('Agent SDK bugfixes — tool handlers', () => {
  it('auto_align_components centerX/centerY computes the target before mutating positions', async () => {
    const snap = snapshotFromTemplate();
    const allIds = Object.keys(snap.doc.components).slice(0, 3);
    const kept: Record<string, any> = {};
    allIds.forEach((id, i) => {
      const c = snap.doc.components[id];
      c.transform.position = [i * 20, i * 10, 0];
      kept[id] = c;
    });
    snap.doc.components = kept as any;
    snap.doc.nets = {};
    snap.doc.wires = {};
    const ids = allIds;
    const ctx = makeCtx(snap.doc);
    await TOOL_BY_NAME['auto_align_components'].handler(ctx, { mode: 'centerX' });
    for (const id of ids) expect(ctx.shadow.doc.components[id].transform.position[0]).toBeCloseTo(20, 5);
    await TOOL_BY_NAME['auto_align_components'].handler(ctx, { mode: 'centerY' });
    for (const id of ids) expect(ctx.shadow.doc.components[id].transform.position[1]).toBeCloseTo(10, 5);
  });

  it('vfs_patch inserts $-sequences in the replacement text literally', async () => {
    const snap = snapshotFromTemplate();
    snap.doc.firmware.files['probe.ino'] = 'const char* s = "PLACEHOLDER";';
    const ctx = makeCtx(snap.doc);
    await TOOL_BY_NAME['vfs_patch'].handler(ctx, { path: 'probe.ino', find: 'PLACEHOLDER', replace: 'cost $& / $1 / $$' });
    expect(ctx.shadow.doc.firmware.files['probe.ino']).toBe('const char* s = "cost $& / $1 / $$";');
  });
});

describe('Agent SDK bugfixes — fallback provider & diff', () => {
  it('LocalFallbackProvider routes by the latest user prompt even when conversation history exists', async () => {
    const snap = snapshotFromTemplate();
    const proposal = await runBreadboxAgent({
      prompt: 'Build a complete robot from scratch',
      snapshot: snap,
      catalog,
      provider: new LocalFallbackProvider(),
      mode: 'cobuild',
      history: [
        { role: 'user', content: 'hello there' },
        { role: 'assistant', content: 'Hi! How can I help?' },
      ],
      maxTurns: 4,
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
    });
    expect(proposal.toolCalls.some((t) => t.name === 'load_skill' && t.args.skill === 'hardware-architect')).toBe(true);
  });

  it('LocalFallbackProvider stages RL submit without calling export_rl_mcu_weights on a fake job id', async () => {
    const snap = snapshotFromTemplate();
    const proposal = await runBreadboxAgent({
      prompt: 'Train an RL policy with PPO and export policy_weights.h',
      snapshot: snap,
      catalog,
      provider: new LocalFallbackProvider(),
      mode: 'cobuild',
      user: { id: 'u1', email: 'u@example.com', verifiedEmail: true },
      maxTurns: 10,
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
    });
    expect(proposal.clientActions?.some((a) => a.type === 'submit_rl_job')).toBe(true);
    expect(proposal.toolCalls.some((t) => t.name === 'export_rl_mcu_weights')).toBe(false);
  });

  it('skill URL validation refuses https private/loopback hosts and redirects cannot reach them', () => {
    expect(() => normalizeSkillUrl('https://127.0.0.1/skill.md')).toThrow(/private|local/i);
    expect(() => normalizeSkillUrl('https://169.254.169.254/latest/meta-data')).toThrow(/private|local/i);
    expect(() => normalizeSkillUrl('https://localhost/skill.md')).toThrow(/private|local/i);
    expect(() => normalizeSkillUrl('https://10.0.0.5/skill.md')).toThrow(/private|local/i);
    expect(normalizeSkillUrl('https://raw.githubusercontent.com/o/r/main/s.md')).toBe('https://raw.githubusercontent.com/o/r/main/s.md');

    const prevAllow = process.env.ALLOW_LOCAL_SKILL_URLS;
    delete process.env.ALLOW_LOCAL_SKILL_URLS;
    try {
      expect(() => normalizeSkillUrl('http://127.0.0.1:9999/skill.md')).toThrow(/ALLOW_LOCAL_SKILL_URLS/i);
      process.env.ALLOW_LOCAL_SKILL_URLS = 'true';
      expect(normalizeSkillUrl('http://127.0.0.1:9999/skill.md')).toBe('http://127.0.0.1:9999/skill.md');
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_LOCAL_SKILL_URLS;
      else process.env.ALLOW_LOCAL_SKILL_URLS = prevAllow;
    }
  });

  it('diffSnapshots detects firmware metadata changes such as library_install', () => {
    const before = snapshotFromTemplate();
    const after = snapshotFromTemplate();
    after.doc.firmware.libraries = [...(after.doc.firmware.libraries ?? []), 'Servo'];
    const diff = diffSnapshots(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.summaryLines).toContain('~ firmware config changed');
  });
});
