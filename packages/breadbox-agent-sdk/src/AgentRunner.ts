// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import type { Catalog } from '@breadbox/catalog';
import { ShadowWorkspace, diffSnapshots } from './ShadowWorkspace.js';
import { ContextManager, buildProjectManifest } from './ContextManager.js';
import { BudgetGuard, LoopGuard, withTimeout } from './Guards.js';
import { TOOL_BY_NAME, AGENT_TOOLS } from './tools.js';
import { loadSkill, requiredVerifiersForSkills, routeSkills, scopedToolsForSkills, type AgentSkill } from './skills.js';
import { LocalFallbackProvider } from './providers.js';
import { runVerifiers } from './verifiers.js';
import type {
  AgentEvent,
  AgentMode,
  AgentProjectSnapshot,
  AgentRunOptions,
  ModelMessage,
  ModelProvider,
  ModelToolSpec,
  PlanStep,
  StagedProposal,
  ToolCallRecord,
  ToolContext,
  VerifierReport,
  VerifierResult,
} from './types.js';

export function chooseModelTier(prompt: string): 'fast' | 'reasoning' {
  const reasoning = /build.*(complete|full|entire|robot|rover|from scratch)|zero.to.one|chassis|enclosure|3d.?print|printab|brownout|stall|power budget|architect|root cause|reward|reinforcement|\brl\b|train.*policy|multi.?file|refactor|simulat.*(fail|crash|debug)|obstacle.avoid/i;
  return reasoning.test(prompt) ? 'reasoning' : 'fast';
}

export function buildAgentSystemPrompt(args: {
  manifest: string;
  catalog: Catalog;
  mode: AgentMode;
  skills: AgentSkill[];
  verifiedEmail: boolean;
  allowedTools: string[];
}): string {
  const { manifest, mode, skills, verifiedEmail, allowedTools } = args;
  const skillLines = skills
    .map(
      (s) =>
        `### Skill: ${s.name} (${s.id})\n${s.description}\nPlaybook: ${s.playbook}\nMandatory verification contract: ${s.verificationContract.join(', ')}${s.requiresVerifiedEmail ? '\nRequires a verified email account (guest must be prompted to sign in).' : ''}`,
    )
    .join('\n\n');
  return `You are the Breadbox Robotics Agent — an all-rounder hardware, 3D CAD, wiring, embedded firmware, simulation and reinforcement-learning engineer operating inside Breadbox's unified workbench.

You are NOT a chatbot: you inspect the canonical project state and act ONLY through the provided typed tools. Every mutating tool edits an isolated Shadow Workspace. Nothing touches the user's live project or multiplayer Yjs state until the proposal is accepted (Co-Build) or every deterministic verifier passes (Auto-Pilot).

CURRENT MODE: ${mode.toUpperCase()}
${mode === 'guide' ? 'GUIDE MODE IS STRICTLY READ-ONLY. You may only inspect and explain. Never call a mutating tool. Highlight objects and propose concrete steps the user can run in Co-Build.' : mode === 'autopilot' ? 'AUTO-PILOT: Work end-to-end without asking for confirmation. Keep updating the plan with update_plan, self-correct on verifier errors, and finish only when every required verifier passes.' : 'CO-BUILD: Stage a verified proposal for the user to review. Update the plan, apply cross-domain changes in the shadow workspace, run the deterministic verifiers, and finish with a concise summary.'}
USER AUTH: ${verifiedEmail ? 'verified email account' : 'local guest (RL Studio backend VM training and policies require email verification — ask the user to verify their email; never pretend a job started).'}

WORKFLOW:
1. Inspect first with get_project_summary / inspect_part_specs / get_netlist / vfs_read (progressive reads only).
2. Load the relevant specialist skill(s) with load_skill if needed, then create/update the plan with update_plan.
3. Make focused shadow mutations using real catalog part ids and pin ids. Never invent part ids or pins.
4. Run deterministic verifiers (run_verifiers) before finishing. If any critical error remains, fix it and re-run. Never claim a check passed unless you actually ran it.
5. Finish with a short summary (<=120 words): what changed across DESIGN / WIRE / CODE / SIMULATE and the verifier results.

WIRING / HARDWARE RULES:
- Every external component needs VCC on a real rail and GND to board GND. Motors/pumps need a driver (L298N / TB6612FNG) or relay — never an MCU pin.
- Use a 2S 18650 pack for motor projects (a 9V PP3 cannot supply stall current). Keep motor power off the MCU 5V pin. Join all grounds.
- I2C: SDA->A4, SCL->A5 on Uno/Nano. PWM signals (servo SIG, ENA/ENB) -> D3/D5/D6/D9/D10/D11. Avoid D0/D1 when Serial is used.
- 3D parts sit on z=0 in mm with clearance; avoid 1:1 overlaps. FDM: walls >= 2.0 mm, fit clearance +0.3 mm, flat print base Y=0.
- Firmware lives in the multi-file VFS. Keep include/breadbox_pins.h synced with canonical nets[] via sync_pins_header. Compile with the real toolchain and read exact diagnostics.

ACTIVE SPECIALIST SKILLS:
${skillLines || 'No specialist skill loaded yet — use load_skill when intent becomes clear.'}

ALLOWED TOOL NAMES THIS TURN:
${allowedTools.join(', ')}

CATALOG QUICK INDEX (id | name | category):
${args.catalog
  .all()
  .map((p) => `${p.id} | ${p.name} | ${p.category}`)
  .join('\n')}

ALWAYS-ON PROJECT MANIFEST:
${manifest}`;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function safeParse(text: string): { ok: true; value: any } | { ok: false; error: string } {
  try {
    const value = text?.trim() ? JSON.parse(text) : {};
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: `Invalid JSON arguments: ${(e as Error).message}` };
  }
}

function compactToolResult(result: { ok: boolean; data?: unknown; error?: string; errorCode?: string; summary?: string }): string {
  const payload = {
    ok: result.ok,
    ...(result.error ? { error: result.error, errorCode: result.errorCode } : {}),
    ...(result.summary ? { summary: result.summary } : {}),
    ...(result.data !== undefined ? { data: result.data } : {}),
  };
  const text = JSON.stringify(payload);
  if (text.length <= 6000) return text;
  return text.slice(0, 6000) + `… [truncated ${text.length - 6000} chars]`;
}

function toolSpecsFor(allowed: Set<string>): ModelToolSpec[] {
  return AGENT_TOOLS.filter((t) => allowed.has(t.name)).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
}

function initialPlan(skills: AgentSkill[], mode: AgentMode): PlanStep[] {
  const ids = new Set(skills.map((s) => s.id));
  const steps: PlanStep[] = [];
  if (ids.has('hardware-architect')) steps.push({ id: 'inspect', title: 'Inspect project, BOM & power budget', status: 'active' });
  if (ids.has('cad-engineer') || ids.has('hardware-architect')) steps.push({ id: 'design', title: 'Design 1:1 mm layout & printable CAD', status: 'pending' });
  if (ids.has('wiring-engineer') || ids.has('hardware-architect')) steps.push({ id: 'wire', title: 'Wire canonical netlist & power rails', status: 'pending' });
  if (ids.has('firmware-vibecoder') || ids.has('hardware-architect')) steps.push({ id: 'code', title: 'Write / patch firmware and compile', status: 'pending' });
  if (ids.has('sim-debugger') || ids.has('hardware-architect')) steps.push({ id: 'sim', title: 'Run deterministic verification & simulation', status: 'pending' });
  if (ids.has('rl-trainer')) steps.push({ id: 'rl', title: 'Configure & launch RL training / export policy', status: 'pending' });
  if (steps.length === 0) steps.push({ id: 'inspect', title: 'Inspect project & answer request', status: 'active' });
  if (mode === 'cobuild') steps.push({ id: 'proposal', title: 'Stage proposal for review', status: 'pending' });
  return steps;
}

/**
 * Breadbox Agent SDK runtime loop:
 * Observe → Plan → Load Skill(s) → Call Tools (parallel read / serialized write) →
 * Run Deterministic Verifiers → Self-Correct → Emit Staged Proposal.
 */
export async function runBreadboxAgent(opts: AgentRunOptions): Promise<StagedProposal> {
  const emit = (ev: AgentEvent) => {
    try {
      opts.onEvent?.(ev);
    } catch {
      /* listener errors must not break a run */
    }
  };
  const sessionId = opts.sessionId ?? `sess_${randomUUID().slice(0, 8)}`;
  const mode: AgentMode = opts.mode ?? 'cobuild';
  const provider: ModelProvider = opts.provider ?? new LocalFallbackProvider();
  const tier = opts.modelTier ?? chooseModelTier(opts.prompt);
  const model = provider.resolveModel ? provider.resolveModel(tier) : (provider as any).defaultModel ?? provider.name;

  const workspace = new ShadowWorkspace(opts.snapshot);
  const routed = routeSkills(opts.prompt);
  const skills = routed.map((s) => s.id);
  const plan = initialPlan(routed, mode);
  const steerQueue = opts.steerQueue ?? [];
  const loopGuard = new LoopGuard(3);
  const budget = new BudgetGuard({
    maxTurns: opts.maxTurns ?? (mode === 'autopilot' && tier === 'reasoning' ? 24 : 16),
    maxTotalTokens: opts.maxTotalTokens ?? 200_000,
    maxCostUsd: opts.maxCostUsd ?? 1.0,
    toolTimeoutMs: opts.toolTimeoutMs ?? 90_000,
  });
  const ctx: ToolContext = {
    shadow: workspace.shadow,
    original: workspace.live,
    catalog: opts.catalog,
    mode,
    user: opts.user,
    plan,
    skills,
    activeTab: opts.activeTab,
    selection: opts.selection,
    rlApiBaseUrl: opts.rlApiBaseUrl,
    steerQueue,
    emit,
  };
  let allowedTools = scopedToolsForSkills(skills);
  if (mode === 'guide') {
    const readOnly = new Set(AGENT_TOOLS.filter((t) => !t.mutates).map((t) => t.name));
    allowedTools = new Set([...allowedTools].filter((n) => readOnly.has(n)));
  }

  const manifest = buildProjectManifest(opts.snapshot, opts.catalog, { activeTab: opts.activeTab, selection: opts.selection });
  const context = new ContextManager({
    safeWindowTokens: opts.safeContextWindow ?? 128_000,
    compactThreshold: opts.autoCompactThreshold ?? 0.65,
    onCompacted: (summary) => emit({ type: 'compacted', summary }),
  });
  context.setSystem(
    buildAgentSystemPrompt({
      manifest,
      catalog: opts.catalog,
      mode,
      skills: routed,
      verifiedEmail: !!opts.user?.verifiedEmail,
      allowedTools: [...allowedTools],
    }),
  );
  context.addUser(opts.prompt);
  context.setPlan(plan);

  const toolCalls: ToolCallRecord[] = [];
  let turns = 0;
  let stopReason: StagedProposal['stopReason'] = 'completed';
  let errorMessage: string | undefined;
  let lastContent = '';
  let verifiers: VerifierReport = { pass: true, results: [], errors: [], warnings: [] };
  let verifierAttempts = 0;
  let clarification: string | undefined;
  let pendingAssistant: string | null = null;
  let mutatedSinceVerifier = false;

  emit({ type: 'session', sessionId });
  emit({ type: 'skill', skills: [...skills] });
  emit({ type: 'plan', plan: [...plan] });

  const applySkillsChange = (requested: string) => {
    const skill = loadSkill(requested);
    if (!skill) return;
    if (!ctx.skills.includes(skill.id)) ctx.skills.push(skill.id);
    if (skill.requiresVerifiedEmail && !opts.user?.verifiedEmail) {
      emit({ type: 'guard', kind: 'steer', message: 'Email verification required for RL Studio backend VM training.' });
    }
    // Recompute allowed tools: scoped tools of all loaded skills, never mutating in guide mode.
    let next = scopedToolsForSkills(ctx.skills);
    if (mode === 'guide') {
      const readOnly = new Set(AGENT_TOOLS.filter((t) => !t.mutates).map((t) => t.name));
      next = new Set([...next].filter((n) => readOnly.has(n)));
    }
    allowedTools = next;
  };

  const syncShadow = () => {
    ctx.shadow = workspace.shadow;
  };

  const executeTool = async (name: string, rawArgs: string, callId: string) => {
    const started = nowMs();
    const parsed = safeParse(rawArgs);
    const tool = TOOL_BY_NAME[name];
    let result: { ok: boolean; data?: unknown; error?: string; errorCode?: string; summary?: string };
    let args: Record<string, unknown> = {};
    if (!parsed.ok) {
      result = { ok: false, error: parsed.error, errorCode: 'ERR_INVALID_JSON' };
    } else if (!tool) {
      result = { ok: false, error: `Unknown tool "${name}".`, errorCode: 'ERR_UNKNOWN_TOOL' };
    } else if (!allowedTools.has(name)) {
      result = { ok: false, error: `Tool "${name}" is not in the scoped allowlist for the active skill(s) (${ctx.skills.join(', ')}).`, errorCode: 'ERR_TOOL_NOT_ALLOWED' };
    } else {
      const checked = tool.schema.safeParse(parsed.value);
      if (!checked.success) {
        result = {
          ok: false,
          error: `Invalid arguments for ${name}: ${checked.error.issues.map((i: any) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ')}`,
          errorCode: 'ERR_INVALID_ARGS',
        };
      } else {
        args = checked.data as Record<string, unknown>;
        if (mode === 'guide' && tool.mutates) {
          result = { ok: false, error: 'Guide mode is strictly read-only.', errorCode: 'ERR_GUIDE_READONLY' };
        } else {
          try {
            syncShadow();
            const res = await withTimeout(Promise.resolve(tool.handler(ctx, args)), budget.limits.toolTimeoutMs, name, opts.signal);
            result = res;
            syncShadow();
            if (tool.mutates && res.ok) {
              // ShadowWorkspace history checkpoint is managed by tools via in-place edits; snapshot it.
              workspace.mutate(() => ctx.shadow);
            }
            if (name === 'load_skill' && res.ok) applySkillsChange(String(args.skill));
            if (name === 'update_plan' && res.ok) context.setPlan(plan);
            if (name === 'ask_user_clarification' && res.ok) {
              clarification = String((res.data as any)?.clarification ?? args.question ?? 'Clarification needed');
            }
          } catch (e) {
            result = { ok: false, error: (e as Error).message, errorCode: 'ERR_TOOL_EXCEPTION' };
          }
        }
      }
    }
    // Sub-Agent Runner: spawn_subagent runs an isolated child agent with a fresh context window.
    if (name === 'spawn_subagent' && result.ok && !opts.disableSubagents) {
      try {
        const child = await runBreadboxAgent({
          prompt: `SUB-AGENT TASK: ${String(args.task ?? '')}${args.skill ? ` (use the ${String(args.skill)} skill)` : ''}`,
          snapshot: {
            doc: structuredClone(workspace.shadow.doc),
            simConfig: structuredClone(workspace.shadow.simConfig),
            rlJobs: structuredClone(workspace.shadow.rlJobs ?? []),
            cadSolids: structuredClone(workspace.shadow.cadSolids),
          },
          catalog: opts.catalog,
          mode: mode === 'guide' ? 'guide' : 'cobuild',
          provider,
          modelTier: 'fast',
          maxTurns: 4,
          maxTotalTokens: 40_000,
          user: opts.user,
          skipVerifiers: opts.skipVerifiers,
          disableSubagents: true,
          signal: opts.signal,
          onEvent: (cev) => {
            if (cev.type === 'tool_call' || cev.type === 'tool_result' || cev.type === 'skill') emit(cev);
          },
        });
        if (child.diff.hasChanges && mode !== 'guide') {
          workspace.shadow.doc = structuredClone(child.shadow.doc);
          if (child.shadow.simConfig) workspace.shadow.simConfig = structuredClone(child.shadow.simConfig);
          syncShadow();
        }
        result = {
          ok: true,
          data: {
            subagent: true,
            summary: child.summary,
            changed: child.diff.hasChanges,
            diff: child.diff.summaryLines,
            toolCalls: child.toolCalls.length,
            stopReason: child.stopReason,
          },
          summary: `sub-agent ${child.diff.hasChanges ? `staged ${child.diff.shortSummary}` : 'completed read-only'}`,
        };
      } catch (e) {
        result = { ok: false, error: `Sub-agent failed: ${(e as Error).message}`, errorCode: 'ERR_SUBAGENT_FAILED' };
      }
    }
    const durationMs = Math.round((nowMs() - started) * 10) / 10;
    const record: ToolCallRecord = {
      id: callId,
      name,
      args,
      ok: result.ok,
      error: result.error,
      errorCode: result.errorCode,
      summary: result.summary,
      durationMs,
      rawResult: result.data,
    };
    toolCalls.push(record);
    emit({ type: 'tool_call', id: callId, name, args });
    emit({
      type: 'tool_result',
      id: callId,
      name,
      ok: result.ok,
      error: result.error,
      errorCode: result.errorCode,
      summary: result.summary,
      durationMs,
      rawResult: result.data,
    });
    return { result, record };
  };

  try {
    while (turns < budget.limits.maxTurns) {
      const check = budget.check(opts.signal);
      if (!check.ok) {
        stopReason = check.reason === 'max_turns' ? 'max_turns' : check.reason === 'token_budget' ? 'token_budget' : check.reason === 'cost_budget' ? 'cost_budget' : 'aborted';
        emit({ type: 'guard', kind: check.reason === 'aborted' ? 'steer' : 'budget', message: check.message ?? 'Run stopped by guard.' });
        if (check.reason === 'aborted') errorMessage = check.message;
        break;
      }
      turns += 1;
      budget.setTurns(turns);
      context.startTurn(turns);
      emit({ type: 'turn', turn: turns });

      // Drain live steer messages queued by the user mid-run.
      while (steerQueue.length > 0) {
        const steer = steerQueue.shift()!;
        context.addUser(`USER STEER (mid-run correction): ${steer}`);
        emit({ type: 'guard', kind: 'steer', message: `Applied steer: ${steer}` });
      }
      context.pruneOldToolOutputs();
      const compacted = context.maybeCompact(verifiers.results.map((r) => `${r.id}:${r.pass ? 'PASS' : 'FAIL'} ${r.summary}`).join(' · '));
      if (compacted.compacted) context.setSystem(buildAgentSystemPrompt({ manifest, catalog: opts.catalog, mode, skills: routed, verifiedEmail: !!opts.user?.verifiedEmail, allowedTools: [...allowedTools] }));

      // Rebuild system prompt allowlist/plan as skills change.
      context.messages[0] = {
        role: 'system',
        content: buildAgentSystemPrompt({ manifest, catalog: opts.catalog, mode, skills: routed, verifiedEmail: !!opts.user?.verifiedEmail, allowedTools: [...allowedTools] }),
      };

      let response;
      try {
        response = await provider.complete({
          model,
          messages: context.messages,
          tools: toolSpecsFor(allowedTools),
          temperature: 0.1,
          maxTokens: 3072,
          signal: opts.signal,
        });
      } catch (e) {
        const msg = (e as Error).message ?? 'Model request failed';
        if (/abort/i.test(msg) || opts.signal?.aborted) {
          stopReason = 'aborted';
          errorMessage = 'Run cancelled by user.';
          emit({ type: 'guard', kind: 'steer', message: 'Run cancelled by user.' });
        } else {
          stopReason = 'error';
          errorMessage = msg;
          emit({ type: 'error', message: msg, code: 'ERR_MODEL' });
        }
        break;
      }

      budget.addUsage(response.usage);
      if (response.reasoning) emit({ type: 'reasoning', content: response.reasoning });
      if (response.content) {
        lastContent = response.content;
        emit({ type: 'assistant', content: response.content });
      }
      context.addAssistant(response.content, response.toolCalls.length > 0 ? response.toolCalls : undefined);
      pendingAssistant = response.content || null;

      if (response.toolCalls.length === 0) {
        if (clarification) {
          stopReason = 'clarification';
          break;
        }
        if (mode === 'guide') {
          stopReason = 'completed';
          break;
        }
        // Deterministic verifier gate before finalizing.
        const required = requiredVerifiersForSkills(ctx.skills);
        if (verifiers.results.length === 0 || mutatedSinceVerifier) {
          verifiers = await runVerifiers(workspace.shadow, opts.catalog, required, { skip: opts.skipVerifiers });
          for (const r of verifiers.results) emit({ type: 'verifier', result: r });
          mutatedSinceVerifier = false;
        }
        const diffNow = workspace.diff();
        if (diffNow.hasChanges || verifiers.results.length > 0) emit({ type: 'diff', diff: diffNow });
        if (verifiers.pass || verifierAttempts >= 1 || !diffNow.hasChanges) {
          stopReason = 'completed';
          break;
        }
        verifierAttempts += 1;
        const feedback = `DETERMINISTIC VERIFIER GATES FAILED. You cannot finish until these critical errors are fixed:\n${verifiers.errors
          .slice(0, 12)
          .map((e) => `- ${e}`)
          .join('\n')}\nFix the root cause with shadow tools, then call run_verifiers again.`;
        context.addUser(feedback);
        context.maybeCompact(feedback.slice(0, 500));
        continue;
      }

      // Partition parallel-safe reads vs serialized writes.
      const parsedCalls = response.toolCalls.map((tc) => ({
        id: tc.id || `call_${randomUUID().slice(0, 6)}`,
        name: tc.function?.name ?? '',
        rawArgs: tc.function?.arguments ?? '{}',
      }));
      const allParallel = parsedCalls.every((c) => {
        const tool = TOOL_BY_NAME[c.name];
        return tool && tool.kind === 'inspect' && tool.parallelSafe;
      });

      let loopTripped = false;
      let results: Array<{ id: string; name: string; result: { ok: boolean; data?: unknown; error?: string; errorCode?: string; summary?: string } }>;
      if (allParallel && parsedCalls.length > 1) {
        const parallel = await Promise.all(parsedCalls.map((c) => executeTool(c.name, c.rawArgs, c.id)));
        results = parallel.map((p, i) => ({ id: parsedCalls[i].id, name: parsedCalls[i].name, result: p.result }));
      } else {
        results = [];
        for (const c of parsedCalls) {
          if (loopTripped) {
            // Append synthetic skipped results so the tool_call protocol stays valid.
            results.push({ id: c.id, name: c.name, result: { ok: false, error: 'Skipped after loop guard tripped.', errorCode: 'ERR_LOOP_GUARD' } });
            continue;
          }
          const { result } = await executeTool(c.name, c.rawArgs, c.id);
          results.push({ id: c.id, name: c.name, result });
          const guard = loopGuard.record(c.name, c.rawArgs, result.ok, result.ok ? '' : result.errorCode ?? result.error ?? '');
          if (guard.tripped) {
            loopTripped = true;
            emit({ type: 'guard', kind: 'loop', message: guard.message! });
            errorMessage = guard.message;
          }
        }
      }
      if (loopTripped) {
        stopReason = 'loop_guard';
        // Provide a final assistant/tool message turn isn't needed; stop cleanly.
        break;
      }

      for (const r of results) {
        const content = compactToolResult(r.result);
        context.addTool(r.id, r.name, content);
        const toolDef = TOOL_BY_NAME[r.name];
        if (toolDef?.mutates && r.result.ok) mutatedSinceVerifier = true;
        if (r.name === 'run_verifiers' && r.result.data) {
          const data = r.result.data as any;
          if (Array.isArray(data.results)) {
            const mapped: VerifierResult[] = data.results.map((vr: any) => ({
              id: vr.id,
              label: vr.label,
              pass: vr.pass,
              skipped: vr.skipped,
              summary: vr.summary,
              errors: vr.errors ?? [],
              warnings: vr.warnings ?? [],
              durationMs: 0,
            }));
            for (const full of mapped) emit({ type: 'verifier', result: full });
            verifiers = {
              pass: !!data.pass,
              results: mapped,
              errors: mapped.flatMap((m) => m.errors.map((e) => `[${m.id}] ${e}`)),
              warnings: mapped.flatMap((m) => m.warnings.map((w) => `[${m.id}] ${w}`)),
            };
            mutatedSinceVerifier = false;
          }
        }
        if (r.name === 'run_sim_rollout' && r.result.ok === false) {
          // simulation failures are handled by the model; guard tracks repeats
        }
      }
      if (clarification) {
        stopReason = 'clarification';
        break;
      }
    }

    if (turns >= budget.limits.maxTurns && stopReason === 'completed' && !lastContent) {
      stopReason = 'max_turns';
    }
    if (stopReason === 'max_turns' && !errorMessage) {
      emit({ type: 'guard', kind: 'budget', message: `Reached max turns (${budget.limits.maxTurns}).` });
    }

    // Run final mandatory verifiers if not already run at the end (e.g. max_turns, loop guard, or guide).
    if (mode !== 'guide' && stopReason !== 'aborted' && stopReason !== 'error') {
      const required = requiredVerifiersForSkills(ctx.skills);
      const alreadyFinal = verifiers.results.length > 0 && !mutatedSinceVerifier && stopReason === 'completed';
      if (!alreadyFinal) {
        verifiers = await runVerifiers(workspace.shadow, opts.catalog, required, { skip: opts.skipVerifiers });
        for (const r of verifiers.results) emit({ type: 'verifier', result: r });
      }
    } else if (mode === 'guide') {
      verifiers = { pass: true, results: [], errors: [], warnings: [] };
    }

    const diff = workspace.diff();
    emit({ type: 'diff', diff });

    // Collect staged client actions (RL load/submit/stop, etc.).
    const clientActions: StagedProposal['clientActions'] = [];
    for (const tc of toolCalls) {
      const action = (tc.rawResult as any)?.clientAction;
      if (action?.type) clientActions.push(action);
    }

    const summary =
      lastContent?.trim() ||
      (stopReason === 'loop_guard'
        ? 'Stopped by loop guard: repeated identical failing tool calls detected. Root-cause reflection required.'
        : stopReason === 'aborted'
          ? 'Run cancelled by user.'
          : stopReason === 'clarification'
            ? `Clarification requested: ${clarification}`
            : stopReason === 'error'
              ? `Agent error: ${errorMessage ?? 'unknown'}`
              : `Staged ${diff.shortSummary} with ${toolCalls.length} tool call(s).`);

    const proposal: StagedProposal = {
      id: `prop_${randomUUID().slice(0, 8)}`,
      sessionId,
      mode,
      prompt: opts.prompt,
      summary,
      plan: [...plan],
      skills: [...ctx.skills],
      shadow: workspace.stage(),
      diff,
      verifiers,
      toolCalls,
      usage: budget.usage(),
      turns,
      stopReason,
      error: errorMessage,
      model,
      provider: provider.name,
      autoApplied: false,
      clientActions: clientActions.length > 0 ? clientActions : undefined,
      createdAt: new Date().toISOString(),
    };

    if (mode === 'autopilot' && verifiers.pass && diff.hasChanges && stopReason !== 'aborted' && stopReason !== 'error') {
      const committed = workspace.commit();
      proposal.undoCheckpointId = committed.checkpointId;
      proposal.shadow = committed.snapshot;
      if (opts.applyLive) {
        try {
          await opts.applyLive(committed.snapshot, proposal);
          proposal.autoApplied = true;
        } catch (e) {
          proposal.error = `Auto-apply failed: ${(e as Error).message}`;
        }
      } else {
        proposal.autoApplied = true;
      }
    }
    emit({ type: 'proposal', proposal });
    emit({ type: 'done', sessionId, stopReason });
    return proposal;
  } catch (e) {
    const message = (e as Error).message ?? 'Agent run crashed';
    emit({ type: 'error', message, code: 'ERR_AGENT_CRASH' });
    const proposal: StagedProposal = {
      id: `prop_${randomUUID().slice(0, 8)}`,
      sessionId,
      mode,
      prompt: opts.prompt,
      summary: `Agent error: ${message}`,
      plan: [...plan],
      skills: [...ctx.skills],
      shadow: workspace.stage(),
      diff: workspace.diff(),
      verifiers,
      toolCalls,
      usage: budget.usage(),
      turns,
      stopReason: 'error',
      error: message,
      model,
      provider: provider.name,
      createdAt: new Date().toISOString(),
    };
    emit({ type: 'proposal', proposal });
    emit({ type: 'done', sessionId, stopReason: 'error' });
    return proposal;
  }
}

export { diffSnapshots };
