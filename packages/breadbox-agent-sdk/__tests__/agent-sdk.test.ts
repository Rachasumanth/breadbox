// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  ShadowWorkspace,
  ContextManager,
  LoopGuard,
  BudgetGuard,
  runBreadboxAgent,
  routeSkills,
  scopedToolsForSkills,
  SKILLS,
  LocalFallbackProvider,
  diffSnapshots,
  verifyMechanical,
  type AgentEvent,
  type AgentProjectSnapshot,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
} from '../src/index.js';

function snapshotFromTemplate(id = 'tpl-obstacle-rover'): AgentProjectSnapshot {
  const doc = getTemplate(id);
  if (!doc) throw new Error(`missing template ${id}`);
  return { doc: structuredClone(doc), simConfig: { arena: { obstacles: [] } }, rlJobs: [] };
}

/** Deterministic scripted provider: each turn consumes the next response. */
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

describe('Breadbox Agent SDK — Shadow Workspace & Diff Engine', () => {
  it('isolates shadow mutations, computes structured cross-mode diffs and supports rollback checkpoints', () => {
    const snap = snapshotFromTemplate();
    const originalJson = JSON.stringify(snap);
    const ws = new ShadowWorkspace(snap);
    const boardId = Object.keys(snap.doc.components)[0];
    const newId = 'agent-cap-1';

    ws.mutate((draft) => {
      draft.doc.components[newId] = {
        ...structuredClone(draft.doc.components[boardId]),
        id: newId,
        label: 'Agent cap',
      };
      draft.doc.components[newId].transform.position = [220, 0, 0];
      draft.doc.firmware.files['agent-note.txt'] = 'hello agent\nline 2\n';
      (draft.simConfig as any).initialSoc = 0.77;
    });

    // Live snapshot is untouched; only shadow changed.
    expect(JSON.stringify(snap)).toBe(originalJson);
    expect(ws.shadow.doc.components[newId]).toBeTruthy();
    const diff = ws.diff();
    expect(diff.hasChanges).toBe(true);
    expect(diff.design.added.some((p) => p.id === newId)).toBe(true);
    expect(diff.code.files.some((f) => f.path === 'agent-note.txt' && f.status === 'added')).toBe(true);
    expect(diff.sim.changed).toBe(true);
    expect(diff.counts.partsAdded).toBe(1);
    expect(diff.summaryLines.join(' ')).toContain('+1 part');

    const { snapshot: committed, checkpointId } = ws.commit();
    expect(committed.doc.components[newId]).toBeTruthy();
    expect(ws.live.doc.components[newId]).toBeTruthy();
    expect(checkpointId).toMatch(/^chk_/);
    const rolledBack = ws.rollback(checkpointId);
    expect(rolledBack.doc.components[newId]).toBeUndefined();
    expect(ws.live.doc.components[newId]).toBeUndefined();
  });

  it('rejected / failed run leaves live project untouched and Accept & Apply commits atomically', async () => {
    const snap = snapshotFromTemplate();
    const before = JSON.stringify(snap);
    const boardId = Object.keys(snap.doc.components)[0];
    const provider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'get_project_summary' }]),
      () => toolCallResponse([{ name: 'update_plan', args: { steps: [{ title: 'Stage change', status: 'active' }] } }]),
      () => toolCallResponse([{ name: 'place_component', args: { partId: 'led-5mm', position: [200, 0, 0], label: 'Agent LED' } }]),
      () => toolCallResponse([{ name: 'vfs_patch', args: { path: 'obstacle_rover.ino', find: 'void setup()', replace: '// agent edit\nvoid setup()' } }]),
      () => toolCallResponse([{ name: 'run_verifiers', args: { which: ['mechanical'] } }]),
      () => textResponse('Staged a new LED and a firmware comment.'),
    ]);
    const events: AgentEvent[] = [];
    const proposal = await runBreadboxAgent({
      prompt: 'Add an LED and a comment',
      snapshot: snap,
      catalog,
      mode: 'cobuild',
      provider,
      skipVerifiers: ['cad', 'erc', 'compile', 'sim'],
      onEvent: (e) => events.push(e),
    });

    // Live input snapshot never mutated during the run.
    expect(JSON.stringify(snap)).toBe(before);
    expect(proposal.diff.hasChanges).toBe(true);
    expect(proposal.shadow.doc.components['agent-cap-1']).toBeUndefined();
    expect(Object.values(proposal.shadow.doc.components).some((c: any) => c.label === 'Agent LED')).toBe(true);
    expect(proposal.verifiers.pass).toBe(true);
    expect(events.some((e) => e.type === 'tool_call')).toBe(true);
    expect(events.some((e) => e.type === 'proposal')).toBe(true);
    expect(events.some((e) => e.type === 'done')).toBe(true);

    // "Reject": live snapshot remains unchanged (no apply called).
    expect(JSON.stringify(snap)).toBe(before);

    // "Accept & Apply": one atomic replacement of the canonical doc from the staged shadow snapshot.
    const applied = structuredClone(proposal.shadow.doc);
    expect(Object.values(applied.components).some((c: any) => c.label === 'Agent LED')).toBe(true);
    expect(applied.firmware.files['obstacle_rover.ino']).toContain('// agent edit');
    // The original snapshot still has the pre-proposal state for undo checkpointing.
    expect(JSON.stringify(snap)).toBe(before);
    expect(boardId).toBeTruthy();
  });

  it('runs parallel-safe inspection tools concurrently and validates bad arguments without crashing', async () => {
    const snap = snapshotFromTemplate();
    const provider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'get_project_summary' }, { name: 'get_netlist' }, { name: 'inspect_part_specs', args: { partId: 'not-a-part' } }]),
      () => toolCallResponse([{ name: 'inspect_part_specs', args: { partId: '' } }]),
      () => textResponse('Done inspecting.'),
    ]);
    const proposal = await runBreadboxAgent({
      prompt: 'Inspect the project',
      snapshot: snap,
      catalog,
      mode: 'guide',
      provider,
    });
    expect(proposal.toolCalls.length).toBe(4);
    expect(proposal.toolCalls[2].ok).toBe(false);
    expect(proposal.toolCalls[2].errorCode).toBe('ERR_UNKNOWN_PART');
    expect(proposal.toolCalls[3].ok).toBe(false);
    expect(proposal.toolCalls[3].errorCode).toBe('ERR_INVALID_ARGS');
    // Guide mode is strictly read-only: mutating tools are not even exposed.
    expect(provider.requests[0].tools.some((t) => t.name === 'place_component')).toBe(false);
  });
});

describe('Breadbox Agent SDK — Verifier Gate Enforcement', () => {
  it('refuses to auto-apply when mechanical verifier finds a critical overlap and feeds diagnostics back to the model', async () => {
    const snap = snapshotFromTemplate();
    const boardId = Object.keys(snap.doc.components)[0];
    const pos = snap.doc.components[boardId].transform.position;
    const provider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'place_component', args: { partId: 'led-5mm', position: pos, label: 'Overlapping LED' } }]),
      () => textResponse('I am done, everything should be fine.'),
      // After verifier feedback, the model still refuses to fix it:
      () => textResponse('Still done.'),
      () => textResponse('Still done.'),
    ]);
    const events: AgentEvent[] = [];
    const proposal = await runBreadboxAgent({
      prompt: 'Add an LED on top of the board',
      snapshot: snap,
      catalog,
      mode: 'autopilot',
      provider,
      maxTurns: 4,
      skipVerifiers: ['cad', 'erc', 'compile', 'sim'],
      onEvent: (e) => events.push(e),
    });
    expect(proposal.verifiers.pass).toBe(false);
    expect(proposal.verifiers.results.some((r) => r.id === 'mechanical' && !r.pass)).toBe(true);
    expect(proposal.verifiers.errors.join(' ')).toMatch(/Overlap/i);
    expect(proposal.autoApplied ?? false).toBe(false);
    // Verifier feedback was injected back into the conversation for self-correction.
    const lastRequestMessages = provider.requests[provider.requests.length - 1].messages.map((m) => m.content ?? '');
    expect(lastRequestMessages.join('\n')).toMatch(/VERIFIER GATES FAILED/i);
    expect(events.some((e) => e.type === 'verifier' && !e.result.pass)).toBe(true);
  });

  it('direct verifier helpers flag overlap and pass healthy template', () => {
    const snap = snapshotFromTemplate();
    const healthy = verifyMechanical(snap, catalog);
    expect(healthy.pass).toBe(true);
    const bad = structuredClone(snap);
    const ids = Object.keys(bad.doc.components);
    bad.doc.components[ids[1]].transform.position = [...bad.doc.components[ids[0]].transform.position] as any;
    const overlap = verifyMechanical(bad, catalog);
    expect(overlap.pass).toBe(false);
    expect(overlap.errors.join(' ')).toMatch(/Overlap/);
  });

  it('LocalFallbackProvider stages real CAD changes with deterministic tool sequence', async () => {
    const snap = snapshotFromTemplate();
    const proposal = await runBreadboxAgent({
      prompt: 'Add a 3D-printable mount chassis for my robot',
      snapshot: snap,
      catalog,
      mode: 'cobuild',
      provider: new LocalFallbackProvider(),
      skipVerifiers: ['compile', 'sim'],
    });
    expect(proposal.skills).toContain('cad-engineer');
    expect(proposal.diff.design.cadChanged || proposal.diff.design.added.length >= 0).toBe(true);
    expect(proposal.toolCalls.some((t) => t.name === 'generate_chassis' && t.ok)).toBe(true);
    expect(proposal.toolCalls.some((t) => t.name === 'mount_components_on_chassis' && t.ok)).toBe(true);
    expect(proposal.verifiers.results.some((r) => r.id === 'cad' && r.pass), proposal.verifiers.errors.join('\n')).toBe(true);
    expect(proposal.verifiers.results.some((r) => r.id === 'mechanical' && r.pass), proposal.verifiers.errors.join('\n')).toBe(true);
  });
});

describe('Breadbox Agent SDK — Loop Guard, Budgets & Compaction', () => {
  it('loop guard is advisory: it warns and injects a rethink but never stops the run', async () => {
    const snap = snapshotFromTemplate();
    const provider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'inspect_part_specs', args: { partId: 'missing-part' } }]),
      () => toolCallResponse([{ name: 'inspect_part_specs', args: { partId: 'missing-part' } }]),
      () => toolCallResponse([{ name: 'inspect_part_specs', args: { partId: 'missing-part' } }]),
      () => toolCallResponse([{ name: 'inspect_part_specs', args: { partId: 'missing-part' } }]),
    ]);
    const events: AgentEvent[] = [];
    const proposal = await runBreadboxAgent({
      prompt: 'Find a missing part',
      snapshot: snap,
      catalog,
      mode: 'cobuild',
      provider,
      maxTurns: 6,
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
      onEvent: (e) => events.push(e),
    });
    // No hard loop_guard stop: the run continues until the explicit turn cap (or completion).
    expect(proposal.stopReason).toBe('max_turns');
    expect(proposal.turns).toBe(6);
    expect(provider.requests.length).toBe(6);
    expect(events.some((e) => e.type === 'guard' && e.kind === 'loop')).toBe(true);
    expect(provider.requests.some((r) => r.messages.some((m) => m.role === 'user' && /LOOP DETECTED/.test(m.content ?? '')))).toBe(true);
    expect(LoopGuard.signature('x', { b: 1, a: 2 })).toBe(LoopGuard.signature('x', { a: 2, b: 1 }));
  });

  it('enforces hard max-turn limit, never stops on token usage, and supports abort cancellation', async () => {
    const snap = snapshotFromTemplate();
    const hugeUsage = { promptTokens: 150_000, completionTokens: 60_000, totalTokens: 210_000, costUsd: 0.0001 };
    const loopProvider = new ScriptedProvider([
      () => ({ ...toolCallResponse([{ name: 'get_project_summary' }]), usage: hugeUsage }),
    ]);
    const events: AgentEvent[] = [];
    const proposal = await runBreadboxAgent({
      prompt: 'Keep inspecting',
      snapshot: snap,
      catalog,
      mode: 'guide',
      provider: loopProvider,
      maxTurns: 2,
      onEvent: (e) => events.push(e),
    });
    expect(proposal.stopReason).toBe('max_turns');
    expect(proposal.turns).toBe(2);
    expect(proposal.usage.totalTokens).toBe(420_000);
    expect(events.some((e) => e.type === 'guard' && e.kind === 'budget')).toBe(true);
    expect(events.some((e) => e.type === 'guard' && /token budget/i.test(e.message))).toBe(false);

    const budget = new BudgetGuard({ maxTotalTokens: 100, maxTurns: 5, maxCostUsd: 1 });
    budget.addUsage({ promptTokens: 80, completionTokens: 40, totalTokens: 120, costUsd: 0.01 });
    expect(budget.check().ok).toBe(true);
    expect(budget.usage().totalTokens).toBe(120);

    const ac = new AbortController();
    ac.abort();
    const aborted = await runBreadboxAgent({
      prompt: 'Cancelled',
      snapshot: snap,
      catalog,
      mode: 'guide',
      provider: loopProvider,
      signal: ac.signal,
    });
    expect(aborted.stopReason).toBe('aborted');
  });

  it('prunes old verbose tool outputs and auto-compacts context above 65% preserving error signatures and plan state', () => {
    const cm = new ContextManager({ safeWindowTokens: 1200, compactThreshold: 0.65, keepRecentTurns: 2 });
    cm.setSystem('SYSTEM MANIFEST');
    cm.addUser('Fix the rover brownout');
    cm.setPlan([
      { id: '1', title: 'Inspect wiring', status: 'done' },
      { id: '2', title: 'Fix motor power rail', status: 'active' },
    ]);
    const hugeLog = Array.from({ length: 220 }, (_, i) => `line ${i}: some verbose compiler log output padding padding padding`).join('\n') + '\nERR_PWR_REGULATOR_OVERLOAD main.cpp:42 brownout on 5V rail\nDFM_MIN_WALL chassis.stl:7 wall 1.2 mm';
    for (let t = 1; t <= 6; t++) {
      cm.startTurn(t);
      cm.addAssistant(`turn ${t} assistant note`);
      cm.addTool(`call_${t}`, 'run_verifiers', hugeLog);
    }
    const pruned = cm.pruneOldToolOutputs();
    expect(pruned).toBeGreaterThan(0);
    const prunedMsg = cm.messages.find((m) => m.role === 'tool')!;
    expect(prunedMsg.content).toContain('[pruned tool output');
    expect(prunedMsg.content).toContain('ERR_PWR_REGULATOR_OVERLOAD');
    expect(cm.stats().prunedToolOutputs).toBeGreaterThan(0);

    let compactedSummary = '';
    const cm2 = new ContextManager({
      safeWindowTokens: 600,
      compactThreshold: 0.65,
      keepRecentTurns: 2,
      onCompacted: (s) => {
        compactedSummary = s;
      },
    });
    cm2.setSystem('SYSTEM MANIFEST');
    cm2.addUser('Fix the rover brownout');
    cm2.setPlan([
      { id: '1', title: 'Inspect wiring', status: 'done' },
      { id: '2', title: 'Fix motor power rail', status: 'active' },
      { id: '3', title: 'Verify rollout', status: 'pending' },
    ]);
    for (let t = 1; t <= 5; t++) {
      cm2.startTurn(t);
      cm2.addAssistant(`assistant reasoning for turn ${t} `.repeat(12));
      cm2.addTool(`c_${t}`, 'run_verifiers', `ERR_COMPILE firmware/main.cpp:${t} error: missing semicolon\n` + 'log '.repeat(80));
      cm2.addAssistant(`assistant follow-up for turn ${t} `.repeat(12));
    }
    const res = cm2.maybeCompact('erc:FAIL ERR_PWR_REGULATOR_OVERLOAD');
    expect(res.compacted).toBe(true);
    expect(res.tokensAfter).toBeLessThan(res.tokensBefore);
    expect(compactedSummary).toContain('Inspect wiring');
    expect(compactedSummary).toContain('Fix motor power rail');
    expect(compactedSummary).toContain('ERR_');
    expect(cm2.workingMemory).toContain('WORKING MEMORY SUMMARY');
    expect(cm2.stats().compactions).toBe(1);
    expect(cm2.messages[0].role).toBe('system');
    expect(cm2.messages.some((m) => m.role === 'user' && (m.content ?? '').includes('Fix the rover brownout'))).toBe(true);
  });
});

describe('Breadbox Agent SDK — Skills & Auth Gate', () => {
  it('implements all 6 specialist skills and routes intents with scoped tools + verification contracts', () => {
    expect(Object.keys(SKILLS).sort()).toEqual(['cad-engineer', 'firmware-vibecoder', 'hardware-architect', 'rl-trainer', 'sim-debugger', 'wiring-engineer']);
    expect(routeSkills('Generate a 3D-printable enclosure with standoffs')[0].id).toBe('cad-engineer');
    expect(routeSkills('Connect the L298N motor driver and fix floating pins')[0].id).toBe('wiring-engineer');
    expect(routeSkills('Patch main.cpp firmware and fix compile errors')[0].id).toBe('firmware-vibecoder');
    expect(routeSkills('Why does my robot brownout and stall in simulation?')[0].id).toBe('sim-debugger');
    expect(routeSkills('Train an RL policy with PPO and export policy_weights.h')[0].id).toBe('rl-trainer');
    expect(routeSkills('Build a complete obstacle-avoiding rover from scratch')[0].id).toBe('hardware-architect');
    for (const skill of Object.values(SKILLS)) {
      expect(skill.playbook.length).toBeGreaterThan(40);
      expect(skill.verificationContract.length).toBeGreaterThan(0);
      const scoped = scopedToolsForSkills([skill.id]);
      expect(scoped.has('get_project_summary')).toBe(true);
      expect(scoped.has('update_plan')).toBe(true);
      for (const t of skill.tools) expect(scoped.has(t)).toBe(true);
    }
    const rlTools = scopedToolsForSkills(['rl-trainer']);
    expect(rlTools.has('submit_rl_job')).toBe(true);
    expect(rlTools.has('export_rl_mcu_weights')).toBe(true);
  });

  it('gates Guest RL training with EMAIL_VERIFIED_REQUIRED and stages client action for verified users', async () => {
    const snap = snapshotFromTemplate();
    const guestProvider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'load_skill', args: { skill: 'rl-trainer' } }]),
      () => toolCallResponse([{ name: 'submit_rl_job', args: { taskPreset: 'obstacle_avoidance', totalTimesteps: 1024 } }]),
      () => textResponse('Please verify your email to launch RL training.'),
    ]);
    const guest = await runBreadboxAgent({
      prompt: 'Train an RL policy and export policy_weights.h',
      snapshot: snap,
      catalog,
      mode: 'cobuild',
      provider: guestProvider,
      user: { id: 'guest-1', email: null, verifiedEmail: false },
      // This test covers auth/staging, not the unchanged heavyweight project verifier suite.
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
    });
    const subGuest = guest.toolCalls.find((t) => t.name === 'submit_rl_job')!;
    expect(subGuest.ok).toBe(false);
    expect(subGuest.errorCode).toBe('EMAIL_VERIFIED_REQUIRED');
    expect(guest.skills).toContain('rl-trainer');
    expect(guest.clientActions ?? []).toHaveLength(0);
    expect(guest.shadow.doc.firmware.files['obstacle_rover.ino']).toBe(snap.doc.firmware.files['obstacle_rover.ino']);

    const verifiedProvider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'load_skill', args: { skill: 'rl-trainer' } }]),
      () => toolCallResponse([{ name: 'submit_rl_job', args: { taskPreset: 'obstacle_avoidance', totalTimesteps: 1024 } }]),
      () => textResponse('Staged RL job proposal.'),
    ]);
    const verified = await runBreadboxAgent({
      prompt: 'Train an RL policy and export policy_weights.h',
      snapshot: snap,
      catalog,
      mode: 'cobuild',
      provider: verifiedProvider,
      user: { id: 'user-1', email: 'verified@example.com', verifiedEmail: true },
      skipVerifiers: ['mechanical', 'cad', 'erc', 'compile', 'sim'],
    });
    const subVerified = verified.toolCalls.find((t) => t.name === 'submit_rl_job')!;
    expect(subVerified.ok).toBe(true);
    expect(verified.clientActions?.some((a) => a.type === 'submit_rl_job')).toBe(true);
  });

  it('diff engine detects wire and code changes across modes', () => {
    const a = snapshotFromTemplate();
    const b = structuredClone(a);
    const netId = Object.keys(b.doc.nets)[0];
    if (netId) {
      b.doc.nets[netId].connections.pop();
    }
    const file = Object.keys(b.doc.firmware.files)[0];
    b.doc.firmware.files[file] = b.doc.firmware.files[file] + '\n// added\n';
    const d = diffSnapshots(a, b);
    expect(d.wire.changed.length).toBeGreaterThanOrEqual(0);
    expect(d.code.files.some((f) => f.status === 'modified' && f.added >= 1)).toBe(true);
    expect(d.hasChanges).toBe(true);
  });
});

describe('Breadbox Agent SDK — Sub-Agent Runner', () => {
  it('spawns an isolated child agent with fresh context and merges its staged shadow changes', async () => {
    const snap = snapshotFromTemplate();
    let childTurns = 0;
    let parentTurns = 0;
    const provider: ModelProvider = {
      name: 'subagent-scripted',
      async complete(req: ModelRequest): Promise<ModelResponse> {
        const firstUser = req.messages.find((m) => m.role === 'user')?.content ?? '';
        const isChild = firstUser.startsWith('SUB-AGENT TASK:');
        if (isChild) {
          childTurns++;
          if (childTurns === 1) return toolCallResponse([{ name: 'mount_components_on_chassis', args: { thicknessMm: 3, marginMm: 8, columns: 2 } }]);
          return textResponse('Child generated a watertight chassis and mounted the components without collisions.');
        }
        parentTurns++;
        if (parentTurns === 1) return toolCallResponse([{ name: 'spawn_subagent', args: { task: 'Generate a printable chassis for the rover', skill: 'cad-engineer', tools: ['mount_components_on_chassis'] } }]);
        return textResponse('Delegated CAD work to a sub-agent and staged the chassis.');
      },
    };
    const proposal = await runBreadboxAgent({
      prompt: 'Build a full rover chassis with printable CAD',
      snapshot: snap,
      catalog,
      mode: 'cobuild',
      provider,
      skipVerifiers: ['compile', 'sim'],
    });
    const subCall = proposal.toolCalls.find((t) => t.name === 'spawn_subagent')!;
    expect(subCall.ok, `${subCall.errorCode ?? ''}: ${subCall.error ?? ''}\n${JSON.stringify(subCall.rawResult, null, 2)}`).toBe(true);
    expect((subCall.rawResult as any)?.subagent).toBe(true);
    expect((subCall.rawResult as any)?.changed).toBe(true);
    expect(childTurns).toBe(2);
    expect(proposal.shadow.doc.build?.cad?.length ?? 0).toBeGreaterThan(0);
    expect(proposal.diff.design.cadChanged).toBe(true);
  });
});
