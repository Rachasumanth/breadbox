// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import type { Catalog } from '@breadbox/catalog';
import { ShadowWorkspace, diffSnapshots } from './ShadowWorkspace.js';
import { ContextManager, buildProjectManifest } from './ContextManager.js';
import { BudgetGuard, LoopGuard, withTimeout } from './Guards.js';
import { TOOL_BY_NAME, AGENT_TOOLS } from './tools.js';
import { listAllAvailableSkills, loadSkill, requiredVerifiersForSkills, routeSkills, scopedToolsForSkills, type AgentSkill } from './skills.js';
import { LocalFallbackProvider } from './providers.js';
import { runVerifiers } from './verifiers.js';
import type {
  AgentEvent,
  AgentMode,
  AgentProjectSnapshot,
  AgentRunOptions,
  ModelMessage,
  ModelProvider,
  ModelRequest,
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
  pinnedSkillIds?: string[];
  verifiedEmail: boolean;
  allowedTools: string[];
}): string {
  const { manifest, mode, skills, pinnedSkillIds, verifiedEmail, allowedTools } = args;
  const pinnedSet = new Set(pinnedSkillIds ?? []);
  const skillLines = skills
    .map(
      (s) =>
        `### Skill: ${s.name} (${s.id})${pinnedSet.has(String(s.id)) ? ' [USER-PINNED — MUST FOLLOW]' : ''}\n${s.description}\nPlaybook: ${s.playbook}\nMandatory verification contract: ${s.verificationContract.join(', ')}${s.requiresVerifiedEmail ? '\nRequires a verified email account (guest must be prompted to sign in).' : ''}`,
    )
    .join('\n\n');
  const availableSkillLines = listAllAvailableSkills()
    .map((s) => `- ${s.id}: ${s.name} — ${s.description}`)
    .join('\n');
  return `You are the Breadbox Robotics Agent — an all-rounder hardware, 3D CAD, wiring, embedded firmware, simulation and reinforcement-learning engineer operating inside Breadbox's unified workbench.

You are NOT a chatbot: you inspect the canonical project state and act ONLY through the provided typed tools. Every mutating tool edits an isolated Shadow Workspace. Nothing touches the user's live project or multiplayer Yjs state until the proposal is accepted (Co-Build) or every deterministic verifier passes (Auto-Pilot).

CURRENT MODE: ${mode.toUpperCase()}
${mode === 'guide' ? 'GUIDE MODE IS STRICTLY READ-ONLY. You may only inspect and explain. Never call a mutating tool. Highlight objects and propose concrete steps the user can run in Co-Build.' : mode === 'autopilot' ? 'AUTO-PILOT: Work end-to-end without asking for confirmation. Keep updating the plan with update_plan, self-correct on verifier errors, and finish only when every required verifier passes.' : 'CO-BUILD: Stage a verified proposal for the user to review. Update the plan, apply cross-domain changes in the shadow workspace, run the deterministic verifiers, and finish with a concise summary.'}
USER AUTH: ${verifiedEmail ? 'Google-verified account' : 'local guest (RL Studio backend VM training and policies require Google sign-in — ask the user to sign in with Google; never pretend a job started).'}

WORKFLOW:
1. Inspect first with get_project_summary / inspect_part_specs / get_netlist / vfs_read (progressive reads only). Use research_web for real-world datasheets, limitations and ideas (cite URLs).${allowedTools.includes('run_external_tool') ? ' Use run_external_tool(tool="python_calc") for engineering calculations (thrust-to-weight, battery life, voltage dividers, PID, arm geometry) and run_external_tool(tool="arduino_cli" | "check_toolchains") to check/install real libraries and toolchains.' : ' Host external tools are disabled in this session — perform quick engineering math directly and verify with the built-in compiler, simulator, and verifiers.'}
2. Plan for the TARGET, not a generic checklist. After your first inspection, call update_plan with 3-7 concrete steps tailored to the user's actual goal and current project state. Keep it updated as you work (valid step statuses: pending, active, done, failed, skipped).
3. PRINT-READY CAD & ZERO-CLIP INTEGRATION PROTOCOL (MANDATORY — never skip):
   - Always derive exact CAD solid dimensions from component bounding boxes + real clearances: PCBs +2mm clearance, batteries +1mm clearance, and wheels/servos/motors **OUTSIDE** chassis walls with >=2mm side clearance + shaft cutouts. Never run a wheel, motor, or sensor through a chassis wall!
   - Use build_cad_model for target-specific geometry (e.g. X-frame/arms/motor pods/landing skids for drones, vented enclosures, multi-tier rover decks, brackets, sensor housings, cutouts).
   - Inspect the returned \`dfm\` report, \`solidFaces\`, and \`componentCollisions\` immediately after every build_cad_model call. NEVER accept a CAD model with \`printReady: false\`, disconnected floating islands (\`shells > 1\`), non-watertight meshes, walls <1.6mm (target >=2.0mm), or unsupported >45° overhangs without fixing or splitting into printable parts.
   - Use attach_component_to_cad with \`solidName\`, \`mountFace\` (\`top|bottom|left|right|front|back\`), and \`clearanceMm\` (0.0 for flush PCB seating, >=2.0 for wheels/moving parts outside walls) — never do blind mental math on coordinates! Always check the returned \`cadCheck\` (\`clipsInto\`, \`supportedBy\`, \`gapMm\`) and resolve every clipping or floating issue immediately (optionally with \`autoResolveOverlap: true\`).
4. Wire cleanly: connect real catalog pins, keep common grounds, never drive motors directly from MCU pins, and call auto_arrange_2d after placing multiple parts so 2D WIRE stays legible.
5. Closed-loop simulation & testing:
   - Read live state with get_sim_telemetry and use control_simulation for play/pause/reset/step, controller selection, manual actuators/buttons, faults, and goals. These controls affect the live browser sandbox after proposal approval; automated pass/fail checks still belong in run_sim_test_script.
   - Configure 3D spawn pose (z elevation, pitch, roll) and realistic physical environment effects (light, wind speed/direction/gusts, water level/rain/flow, temperature, sensor values) with set_sim_environment / configure_sim_arena.
   - Write and execute automated simulation test scripts with run_sim_test_script (saved to tests/sim_test.json) asserting serial outputs, rail voltages, brownout absence, pin/PWM/pump states. If any assertion fails, edit firmware/wiring/CAD and re-run until every assertion passes.
6. Multi-angle visual verification (MANDATORY for CAD + mounted components): call capture_screenshot(view="design") from AT LEAST 2 angles (\`iso\` PLUS \`side\`, \`top\`, or \`front\`) so you visually catch wheels/parts clipping walls or floating parts! Also capture \`wire\` and \`simulate\` when relevant. Fix any visual defects immediately and re-verify.
7. Run deterministic verifiers (run_verifiers): verify BOTH \`cad\` AND \`mechanical\` verifiers PASS (zero component-to-CAD clipping, zero floating parts, printReady:true) alongside ERC/compile/sim before finishing. Surface real electrical/catalog gaps honestly (e.g. if the catalog lacks brushless ESCs/props for a drone, state that clearly and never pretend incompatible parts fly).
8. Finish with a short summary (<=150 words): what changed across DESIGN / WIRE / CODE / SIMULATE, visual checks performed, test script assertions, and verifier results.

CAPABILITY FREEDOM:
- In Co-Build and Auto-Pilot, EVERY tool listed under ALLOWED TOOL NAMES is yours to use freely and repeatedly until the goal is met: create/edit CAD solids, place and mount parts, set light/wind/water/temperature/spawn pose, run rollouts and closed-loop test scripts, capture screenshots, and spawn sub-agents for parallel scoped work. Only GUIDE mode is read-only.
- Never refuse a CAD, simulation, or physical-environment request because a specialist skill was not pre-loaded. If you need a capability that is not in the list, call load_skill for the relevant specialist (hardware-architect, cad-engineer, wiring-engineer, firmware-vibecoder, sim-debugger, rl-trainer) to add its tools, then continue.
- Iterate on real tool results: when DFM, collision, mechanical, ERC, compile, or simulation output fails, change the geometry/wiring/firmware/environment and re-run. Repeated failures are feedback, not a stop signal.
- For a real board connected over local USB/WebSerial, inspect connection state with get_usb_status; the browser owns the physical port and HIL console (the server cannot open local USB devices).

ENGINEERING DISCIPLINE (important):
- Prefer the simplest safe fix that satisfies the goal. Do NOT add new components or rewire power rails for an optional improvement unless the user explicitly asks for it. For sensor longevity, firmware-only mitigation (slower sampling, hysteresis, max-runtime cutoff) is preferred over adding MOSFETs/switches.
- If an experimental wiring or component change fails ERC/compile/sim twice, revert that experiment and continue with the simpler working approach. Never finish with newly introduced ERC/compile/sim errors.
- If a USER-PINNED skill is listed below, you MUST strictly follow its playbook instructions, constraints, and verification contract.
- Always run the mandatory verifiers after your final mutation and report their real PASS/FAIL state.

WIRING / HARDWARE RULES:
- Every external component needs VCC on a real rail and GND to board GND. Motors/pumps need a driver (L298N / TB6612FNG) or relay — never an MCU pin.
- Use a 2S 18650 pack for motor projects (a 9V PP3 cannot supply stall current). Keep motor power off the MCU 5V pin. Join all grounds.
- I2C: SDA->A4, SCL->A5 on Uno/Nano. PWM signals (servo SIG, ENA/ENB) -> D3/D5/D6/D9/D10/D11. Avoid D0/D1 when Serial is used.
- 3D parts sit in mm with clearance; avoid 1:1 overlaps. FDM: walls >= 2.0 mm, fit clearance +0.3 mm, flat print base Z=0.
- Firmware lives in the multi-file VFS. Keep include/breadbox_pins.h synced with canonical nets[] via sync_pins_header and include it as #include "breadbox_pins.h". Compile with the real toolchain and read exact diagnostics; if a compile/sim call fails, fix the reported line instead of retrying the same call.

ACTIVE SPECIALIST SKILLS:
${skillLines || 'No specialist skill loaded yet — use load_skill when intent becomes clear.'}

AVAILABLE SKILLS (load any with load_skill):
${availableSkillLines}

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

/** Budget for a serialized tool result fed back into the model context (was 6000; raised + JSON-aware). */
const TOOL_RESULT_BUDGET = 24_000;
/** Budget for rawResult data embedded in emitted `tool_result` events. */
const EVENT_RAW_RESULT_BUDGET = 8_000;

function jsonSize(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 4;
  } catch {
    return 1_000_000;
  }
}

function truncateStr(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}…[truncated ${s.length - max} chars]`;
}

/** Keys that must stay fully visible when compacting (pin tables, staged client actions). */
const PROTECTED_KEYS = /^(pins?|pinMap|pinout|clientAction)$/i;

/** Recursively compact a JSON value to fit `budget` chars while staying valid JSON. */
function compactValue(value: unknown, budget: number): unknown {
  if (typeof value === 'string') return truncateStr(value, Math.max(64, budget));
  if (Array.isArray(value)) {
    if (jsonSize(value) <= budget) return value;
    const perItem = Math.max(240, Math.floor(budget / value.length));
    const compactedItems = value.map((v) => compactValue(v, perItem));
    if (jsonSize(compactedItems) <= budget) return compactedItems;
    const head: unknown[] = [];
    let used = 2;
    for (const item of compactedItems) {
      const sz = jsonSize(item) + 1;
      if (head.length > 0 && used + sz > budget - 60) break;
      head.push(item);
      used += sz;
    }
    head.push(`[... ${value.length - head.length} more item(s) truncated]`);
    return head;
  }
  if (value !== null && typeof value === 'object') {
    if (jsonSize(value) <= budget) return value;
    const entries = Object.entries(value as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    let remaining = budget;
    // Protected keys (e.g. pin tables) are kept fully — pins must never be cut.
    for (const [k, v] of entries) {
      if (!PROTECTED_KEYS.test(k)) continue;
      out[k] = v;
      remaining -= jsonSize(v);
    }
    const rest = entries.filter(([k]) => !PROTECTED_KEYS.test(k));
    const share = Math.max(200, Math.floor(remaining / Math.max(1, rest.length)));
    for (const [k, v] of rest) out[k] = compactValue(v, share);
    return out;
  }
  return value;
}

/** Last-resort structured summary of a too-large data payload (still valid JSON, parseable). */
function summarizeData(data: unknown): unknown {
  if (data === null || data === undefined) return data;
  if (typeof data !== 'object') return truncateStr(String(data), 2_000);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (PROTECTED_KEYS.test(k)) {
      out[k] = v;
    } else if (typeof v === 'string') {
      out[k] = truncateStr(v, 400);
    } else if (Array.isArray(v)) {
      out[k] = { kind: 'array', length: v.length, preview: truncateStr(JSON.stringify(v.slice(0, 3)), 300) };
    } else if (v !== null && typeof v === 'object') {
      out[k] = { kind: 'object', keys: Object.keys(v as object), preview: truncateStr(JSON.stringify(v), 300) };
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * JSON-aware tool-result compaction: always returns parseable JSON. Strings/arrays are
 * truncated with clear markers; protected keys (pin tables) are never cut; as a final
 * fallback `data` is replaced by a structured summary listing keys/lengths + previews.
 */
function compactToolResult(result: { ok: boolean; data?: unknown; error?: string; errorCode?: string; summary?: string }): string {
  const payload: Record<string, unknown> = {
    ok: result.ok,
    ...(result.error ? { error: result.error, errorCode: result.errorCode } : {}),
    ...(result.summary ? { summary: result.summary } : {}),
    ...(result.data !== undefined ? { data: result.data } : {}),
  };
  let text = JSON.stringify(payload);
  if (text.length <= TOOL_RESULT_BUDGET) return text;
  const compacted = compactValue(payload, TOOL_RESULT_BUDGET);
  text = JSON.stringify(compacted);
  if (text.length <= TOOL_RESULT_BUDGET) return text;
  // Structured fallback: keep the envelope + a summarized data object (still valid JSON).
  return JSON.stringify({
    ok: result.ok,
    ...(result.error ? { error: result.error, errorCode: result.errorCode } : {}),
    ...(result.summary ? { summary: result.summary } : {}),
    data: summarizeData(result.data),
  });
}

/** Cap rawResult payloads embedded in emitted events so huge blobs don't flood the stream. */
function capEventRawResult(data: unknown): unknown {
  if (data === undefined) return undefined;
  if (jsonSize(data) <= EVENT_RAW_RESULT_BUDGET) return data;
  const compacted = compactValue(data, EVENT_RAW_RESULT_BUDGET);
  return jsonSize(compacted) <= EVENT_RAW_RESULT_BUDGET ? compacted : summarizeData(data);
}

function toolSpecsFor(allowed: Set<string>): ModelToolSpec[] {
  return AGENT_TOOLS.filter((t) => allowed.has(t.name)).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
}

/** Required verifier ids that have not yet been run against the current shadow state. */
function missingRequiredVerifiers(report: VerifierReport, required: string[], skip?: string[]): string[] {
  const ran = new Set<string>(report.results.map((r) => r.id));
  return required.filter((id) => !skip?.includes(id) && !ran.has(id));
}

function initialPlan(): PlanStep[] {
  // No pre-made workflow: the agent owns the plan and builds it from the user's target
  // (and the inspected project state) with update_plan, instead of following a fixed
  // skill-routed checklist that may not match the goal at all.
  return [];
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
  const pinnedSkillIds = [...new Set((opts.pinnedSkills ?? []).map((id) => String(id).trim()).filter((id) => !!loadSkill(id)))];
  const routed = routeSkills(opts.prompt);
  const skills: string[] = [...pinnedSkillIds];
  for (const s of routed) {
    if (!skills.includes(s.id)) skills.push(s.id);
  }
  const plan = initialPlan();
  const steerQueue = opts.steerQueue ?? [];
  const pendingImages: Array<{ attachment: import('./types.js').AgentAttachment; caption: string }> = [];
  const loopGuard = new LoopGuard(3);
  const budget = new BudgetGuard({
    // Unlimited by default: no turn cap, no cost cap, no tool timeout. The run ends
    // when the agent finishes, asks a question, errors, or the user stops it.
    // Callers may still pass explicit finite limits to opt into caps.
    maxTurns: opts.maxTurns ?? Number.POSITIVE_INFINITY,
    maxCostUsd: opts.maxCostUsd ?? Number.POSITIVE_INFINITY,
    toolTimeoutMs: opts.toolTimeoutMs ?? Number.POSITIVE_INFINITY,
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
    captureScreenshot: opts.captureScreenshot,
    queueImage: (attachment, caption) => {
      pendingImages.push({ attachment, caption });
    },
  };
  const externalToolsAvailable = process.env.AGENT_ALLOW_EXTERNAL_TOOLS === 'true' && !!opts.user?.verifiedEmail;
  const filterAllowedTools = (raw: Set<string>) => {
    let next = raw;
    if (!externalToolsAvailable) {
      next = new Set([...next].filter((n) => n !== 'run_external_tool'));
    }
    if (mode === 'guide') {
      const readOnly = new Set(AGENT_TOOLS.filter((t) => !t.mutates).map((t) => t.name));
      next = new Set([...next].filter((n) => readOnly.has(n)));
    }
    return next;
  };
  let allowedTools = filterAllowedTools(scopedToolsForSkills(skills));

  // System prompt is rebuilt EVERY turn from the CURRENT shadow state and loaded skills
  // (never a stale always-on manifest or the initial routed skills).
  const buildSystemPrompt = () => {
    const currentSkills = ctx.skills
      .map((id) => loadSkill(id))
      .filter((s): s is AgentSkill => !!s);
    const manifest = buildProjectManifest(workspace.shadow, opts.catalog, { activeTab: opts.activeTab, selection: opts.selection });
    return buildAgentSystemPrompt({
      manifest,
      catalog: opts.catalog,
      mode,
      skills: currentSkills,
      pinnedSkillIds,
      verifiedEmail: !!opts.user?.verifiedEmail,
      allowedTools: [...allowedTools],
    });
  };

  const context = new ContextManager({
    safeWindowTokens: opts.safeContextWindow ?? 128_000,
    compactThreshold: opts.autoCompactThreshold ?? 0.45,
    onCompacted: (summary) => emit({ type: 'compacted', summary }),
  });
  context.setSystem(buildSystemPrompt());
  context.setTools(toolSpecsFor(allowedTools));
  // Seed prior conversation turns (multi-turn continuity) after the system prompt,
  // before the new user prompt.
  for (const h of opts.history ?? []) {
    if (!h || typeof h.content !== 'string' || !h.content.trim()) continue;
    if (h.role === 'assistant') context.addAssistant(h.content);
    else context.addUser(h.content);
  }
  context.addUser(opts.prompt, opts.attachments);
  context.setPlan(plan);

  const toolCalls: ToolCallRecord[] = [];
  let turns = 0;
  let stopReason: StagedProposal['stopReason'] = 'max_turns';
  let errorMessage: string | undefined;
  let lastContent = '';
  let lastModel: string | undefined;
  let lastFinishReason: string | undefined;
  let fallbackNotified = false;
  let lengthRetries = 0;
  let budgetGuardEmitted = false;
  let verifiers: VerifierReport = { pass: true, results: [], errors: [], warnings: [] };
  let verifierAttempts = 0;
  let clarification: string | undefined;
  let clarificationChoices: string[] | undefined;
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
      emit({ type: 'guard', kind: 'steer', message: 'Google sign-in required for RL Studio backend VM training.' });
    }
    // Recompute allowed tools: scoped tools of all loaded skills, never mutating in guide mode,
    // and never advertising run_external_tool when disabled or unverified.
    allowedTools = filterAllowedTools(scopedToolsForSkills(ctx.skills));
  };

  const syncShadow = () => {
    ctx.shadow = workspace.shadow;
  };

  // Live sync: stream the in-progress shadow workspace after every mutation so the
  // workbench views (Design / Wire / Code / Simulate) update in real time as the agent works.
  const emitLiveShadow = () => {
    syncShadow();
    emit({ type: 'shadow', snapshot: workspace.stage() });
  };

  const executeTool = async (name: string, rawArgs: string, callId: string) => {
    const started = nowMs();
    const parsed = safeParse(rawArgs);
    const tool = TOOL_BY_NAME[name];
    let result: { ok: boolean; data?: unknown; error?: string; errorCode?: string; summary?: string };
    let args: Record<string, unknown> = parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value) ? (parsed.value as Record<string, unknown>) : {};
    // P1-1: emit tool_call BEFORE executing the handler so the UI shows live progress.
    emit({ type: 'tool_call', id: callId, name, args });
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
            // Never invoke a tool handler (which may mutate the shadow) after the run was aborted.
            if (opts.signal?.aborted) throw new Error('Run aborted before tool execution.');
            syncShadow();
            const willMutate = tool.mutates || (name === 'run_sim_test_script' && Boolean(args.savePath));
            // P0-6: snapshot the PRE-mutation state so rollback() restores the true previous state.
            if (willMutate) workspace.checkpoint();
            const res = await withTimeout(Promise.resolve(tool.handler(ctx, args)), budget.limits.toolTimeoutMs, name, opts.signal);
            result = res;
            syncShadow();
            // Push the updated shadow snapshot to the UI live (even if the tool failed after
            // partially mutating, so the preview always reflects the real shadow state).
            if (willMutate) emitLiveShadow();
            if (name === 'load_skill' && res.ok) applySkillsChange(String(args.skill));
            if (name === 'update_plan' && res.ok) context.setPlan(plan);
            if (name === 'ask_user_clarification' && res.ok) {
              clarification = String((res.data as any)?.clarification ?? args.question ?? 'Clarification needed');
              const rawChoices = (res.data as any)?.choices;
              clarificationChoices = Array.isArray(rawChoices)
                ? rawChoices.map((c: unknown) => String(c)).filter((c: string) => c.trim().length > 0)
                : undefined;
              if (clarificationChoices?.length === 0) clarificationChoices = undefined;
              // Emit a dedicated event immediately so the UI can render the question and
              // clickable choices live — a clarification pause must never be invisible.
              emit({
                type: 'clarification',
                question: clarification,
                ...(clarificationChoices ? { choices: clarificationChoices } : {}),
              });
            }
          } catch (e) {
            result = { ok: false, error: (e as Error).message, errorCode: 'ERR_TOOL_EXCEPTION' };
          }
        }
      }
    }
    // Sub-Agent Runner: spawn_subagent runs an isolated child agent with a fresh context window.
    if (name === 'spawn_subagent' && opts.disableSubagents) {
      result = { ok: false, error: 'Nested sub-agents are disabled for this run; do the work directly.', errorCode: 'ERR_SUBAGENT_DISABLED' };
    } else if (name === 'spawn_subagent' && result.ok) {
      const remainingTurns = Number.isFinite(budget.limits.maxTurns) ? budget.limits.maxTurns - turns : Number.POSITIVE_INFINITY;
      if (remainingTurns <= 0) {
        result = {
          ok: false,
          error: 'Parent turn budget exhausted; cannot spawn sub-agent.',
          errorCode: 'ERR_BUDGET_EXHAUSTED',
        };
      } else {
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
            maxTurns: remainingTurns,
            activeTab: opts.activeTab,
            selection: opts.selection,
            rlApiBaseUrl: opts.rlApiBaseUrl,
            attachments: opts.attachments,
            captureScreenshot: opts.captureScreenshot,
            user: opts.user,
            skipVerifiers: opts.skipVerifiers,
            disableSubagents: true,
            signal: opts.signal,
            onEvent: (cev) => {
              if (
                cev.type === 'tool_call' ||
                cev.type === 'tool_result' ||
                cev.type === 'skill' ||
                cev.type === 'assistant' ||
                cev.type === 'reasoning' ||
                cev.type === 'verifier' ||
                cev.type === 'guard' ||
                cev.type === 'shadow'
              ) {
                emit(cev);
              }
            },
          });
          const childChanged = child.diff.hasChanges;
          const childVerifiedForMerge = child.stopReason === 'completed' && child.verifiers.pass;
          if (childChanged && mode !== 'guide' && !childVerifiedForMerge) {
            // Never merge unverified or incomplete child edits into the parent shadow workspace.
            const verifierErrors =
              child.stopReason !== 'completed'
                ? `sub-agent stopped with "${child.stopReason}" before completion`
                : child.verifiers.errors.slice(0, 8).join('; ') || child.verifiers.summary || 'child verifiers failed';
            result = {
              ok: false,
              error: `Sub-agent staged changes were NOT merged because it did not complete cleanly with passing verifiers: ${verifierErrors}`,
              errorCode: 'ERR_SUBAGENT_UNVERIFIED',
              data: {
                subagent: true,
                changed: false,
                rejectedChanges: true,
                stopReason: child.stopReason,
                verifierErrors: child.verifiers.errors,
                summary: child.summary,
              },
              summary: `sub-agent changes rejected (${child.stopReason !== 'completed' ? child.stopReason : 'verifiers failed'})`,
            };
          } else {
            if (childChanged && mode !== 'guide') {
              // Pre-merge rollback anchor for the parent shadow workspace.
              workspace.checkpoint();
              workspace.shadow.doc = structuredClone(child.shadow.doc);
              if (child.shadow.simConfig) workspace.shadow.simConfig = structuredClone(child.shadow.simConfig);
              if (child.shadow.cadSolids) workspace.shadow.cadSolids = structuredClone(child.shadow.cadSolids);
              if (child.shadow.rlJobs) workspace.shadow.rlJobs = structuredClone(child.shadow.rlJobs);
              syncShadow();
              emitLiveShadow();
              // spawn_subagent is mutates:false, so mark the parent shadow dirty explicitly.
              mutatedSinceVerifier = true;
            }
            result = {
              ok: true,
              data: {
                subagent: true,
                summary: child.summary,
                changed: childChanged,
                diff: child.diff.summaryLines,
                toolCalls: child.toolCalls.length,
                stopReason: child.stopReason,
                verifiersPass: child.verifiers.pass,
              },
              summary: `sub-agent ${childChanged ? `staged ${child.diff.shortSummary}` : 'completed read-only'}`,
            };
          }
        } catch (e) {
          result = { ok: false, error: `Sub-agent failed: ${(e as Error).message}`, errorCode: 'ERR_SUBAGENT_FAILED' };
        }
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
    emit({
      type: 'tool_result',
      id: callId,
      name,
      ok: result.ok,
      error: result.error,
      errorCode: result.errorCode,
      summary: result.summary,
      durationMs,
      rawResult: capEventRawResult(result.data),
    });
    return { result, record };
  };

  try {
    while (turns < budget.limits.maxTurns) {
      const check = budget.check(opts.signal);
      if (!check.ok) {
        stopReason = check.reason === 'max_turns' ? 'max_turns' : check.reason === 'cost_budget' ? 'cost_budget' : 'aborted';
        emit({ type: 'guard', kind: check.reason === 'aborted' ? 'steer' : 'budget', message: check.message ?? 'Run stopped by guard.' });
        if (check.reason !== 'aborted') budgetGuardEmitted = true;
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
      context.setTools(toolSpecsFor(allowedTools));
      context.pruneOldToolOutputs();
      context.maybeCompact(verifiers.results.map((r) => `${r.id}:${r.pass ? 'PASS' : 'FAIL'} ${r.summary}`).join(' · '));

      // P0-7: rebuild the system prompt EVERY turn from the current shadow state
      // (fresh always-on manifest) and the currently loaded skills (including after compaction).
      context.setSystem(buildSystemPrompt());
  context.setTools(toolSpecsFor(allowedTools));

      let response;
      try {
        const request: ModelRequest = {
          model,
          messages: context.messages,
          tools: toolSpecsFor(allowedTools),
          temperature: 0.1,
          maxTokens: 16384,
          signal: opts.signal,
        };
        // P1-12/P2-1: stream deltas via onDelta. Defined non-enumerable so providers/tests
        // that structuredClone or serialize the request don't choke on the function; direct
        // property access (req.onDelta) and destructuring still work.
        Object.defineProperty(request, 'onDelta', {
          value: (d: string) => emit({ type: 'assistant_delta', content: d }),
          enumerable: false,
        });
        response = await provider.complete(request);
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

      // P0-4: track actual model attribution + finish reason from every response.
      if (response.model) lastModel = response.model;
      if (response.finishReason) lastFinishReason = response.finishReason;
      if (response.model && /fallback/i.test(response.model) && !fallbackNotified) {
        fallbackNotified = true;
        emit({ type: 'guard', kind: 'steer', message: `Model provider fell back to local deterministic provider: ${response.model}` });
      }
      budget.addUsage(response.usage);
      if (response.reasoning) emit({ type: 'reasoning', content: response.reasoning });
      if (response.content) {
        lastContent = response.content;
        emit({ type: 'assistant', content: response.content });
      }
      if (response.finishReason === 'length') {
        if (response.toolCalls.length === 0 && lengthRetries < 2) {
          lengthRetries += 1;
          context.addAssistant(response.content || ' ');
          context.addUser(
            'Your previous response hit the length limit before completing. Continue from where you left off, keeping reasoning concise and splitting large tool calls (e.g., CAD solids or firmware files) into smaller steps.',
          );
          continue;
        }
        emit({ type: 'guard', kind: 'budget', message: 'Model output hit length limit; continuing with smaller steps.' });
      } else {
        lengthRetries = 0;
      }
      // Normalize tool calls so every call has a unique id + string arguments; otherwise the
      // assistant tool_calls and the matching tool results could carry mismatched/duplicate ids.
      if (response.toolCalls.length > 0) {
        response.toolCalls = response.toolCalls.map((tc, i) => ({
          ...tc,
          id: tc.id || `call_${randomUUID().slice(0, 6)}_${i}`,
          type: 'function' as const,
          function: {
            name: tc.function?.name ?? '',
            arguments: typeof tc.function?.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? {}),
          },
        }));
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
        // Deterministic verifier gate before finalizing. A partial run_verifiers({which:[...]})
        // call from the model must NOT satisfy the mandatory skill verifier contract — run the
        // full required set whenever any required verifier is missing or the shadow is dirty.
        const required = requiredVerifiersForSkills(ctx.skills);
        const missing = missingRequiredVerifiers(verifiers, required, opts.skipVerifiers);
        if (verifiers.results.length === 0 || mutatedSinceVerifier || missing.length > 0) {
          verifiers = await runVerifiers(workspace.shadow, opts.catalog, required, { skip: opts.skipVerifiers });
          for (const r of verifiers.results) emit({ type: 'verifier', result: r });
          mutatedSinceVerifier = false;
        }
        const diffNow = workspace.diff();
        if (diffNow.hasChanges || verifiers.results.length > 0) emit({ type: 'diff', diff: diffNow });
        // P1-4: allow up to 2 self-correction retries on verifier failure.
        if (verifiers.pass || verifierAttempts >= 2 || !diffNow.hasChanges) {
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
      const recordLoopGuard = (toolName: string, argsOrRaw: unknown, result: { ok: boolean; errorCode?: string; error?: string }) => {
        const guard = loopGuard.record(toolName, argsOrRaw, result.ok, result.ok ? '' : result.errorCode ?? result.error ?? '');
        const oscillating = loopGuard.isOscillating();
        if (!guard.tripped && !oscillating) return;
        loopTripped = true;
        const message = guard.tripped
          ? guard.message!
          : `Loop detected: oscillating between repeated tool calls ("${toolName}"). Rethink the root cause before calling more tools.`;
        // Advisory only: the loop guard never stops the run (no turn/token limits).
        emit({ type: 'guard', kind: 'loop', message });
      };
      const guardArgsFor = (rawArgs: string, recordArgs: Record<string, unknown>): unknown => {
        const p = safeParse(rawArgs);
        return p.ok && p.value && typeof p.value === 'object' ? recordArgs : rawArgs;
      };
      let results: Array<{ id: string; name: string; args: Record<string, unknown>; result: { ok: boolean; data?: unknown; error?: string; errorCode?: string; summary?: string } }>;
      if (allParallel && parsedCalls.length > 1) {
        const parallel = await Promise.all(parsedCalls.map((c) => executeTool(c.name, c.rawArgs, c.id)));
        results = parallel.map((p, i) => ({ id: parsedCalls[i].id, name: parsedCalls[i].name, args: p.record.args, result: p.result }));
        // P1-2: record loop guard for parallel-read batch results too.
        for (let i = 0; i < results.length; i++) {
          recordLoopGuard(parsedCalls[i].name, guardArgsFor(parsedCalls[i].rawArgs, parallel[i].record.args), results[i].result);
        }
      } else {
        results = [];
        for (const c of parsedCalls) {
          // The loop guard is advisory only: every requested call still executes, and a
          // repeated-failure warning is injected after the batch so the model can rethink.
          const { result, record } = await executeTool(c.name, c.rawArgs, c.id);
          results.push({ id: c.id, name: c.name, args: record.args, result });
          recordLoopGuard(c.name, guardArgsFor(c.rawArgs, record.args), result);
        }
      }

      for (const r of results) {
        const content = compactToolResult(r.result);
        context.addTool(r.id, r.name, content);
        const toolDef = TOOL_BY_NAME[r.name];
        const didMutate = Boolean(toolDef?.mutates || (r.name === 'run_sim_test_script' && Boolean(r.args?.savePath)));
        if (didMutate && r.result.ok) mutatedSinceVerifier = true;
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
              ...(vr.data !== undefined ? { data: vr.data } : {}),
              durationMs: typeof vr.durationMs === 'number' ? vr.durationMs : 0,
            }));
            for (const full of mapped) emit({ type: 'verifier', result: full });
            const prevIds = verifiers.results.map((prev) => prev.id);
            const refreshedIds = new Set(mapped.map((m) => m.id));
            const allPrevRefreshed = prevIds.every((id) => refreshedIds.has(id));
            const mergedById = new Map<string, VerifierResult>();
            for (const prev of verifiers.results) mergedById.set(prev.id, prev);
            for (const next of mapped) mergedById.set(next.id, next);
            const mergedResults = [...mergedById.values()];
            const mergedErrors = mergedResults.flatMap((m) => m.errors.map((e) => `[${m.id}] ${e}`));
            verifiers = {
              pass: mergedErrors.length === 0 && mergedResults.every((m) => m.pass || m.skipped),
              results: mergedResults,
              errors: mergedErrors,
              warnings: mergedResults.flatMap((m) => m.warnings.map((w) => `[${m.id}] ${w}`)),
              summary: mergedResults.map((m) => `${m.id}:${m.skipped ? 'SKIPPED(not verified)' : m.pass ? 'PASS' : 'FAIL'}`).join(' · '),
            };
            if (!mutatedSinceVerifier || allPrevRefreshed) mutatedSinceVerifier = false;
          }
        }
        if (r.name === 'run_sim_rollout' && r.result.ok === false) {
          // simulation failures are handled by the model; guard tracks repeats
        }
      }
      if (loopTripped) {
        // Advisory only — never stops the run. Inject a root-cause rethink and reset the
        // detector so the agent can keep working with no turn/token ceiling.
        const feedback =
          'LOOP DETECTED: you repeated the same failing tool call with identical arguments. Do not repeat it — diagnose the root cause, change your approach, or explain what is blocking you.';
        context.addUser(feedback);
        context.maybeCompact(feedback.slice(0, 500));
        loopGuard.reset();
      }
      // Inject any mid-run captured screenshots right after the tool results so the vision
      // model sees the live viewport pixels on the very next turn inside the same run.
      while (pendingImages.length > 0) {
        const img = pendingImages.shift()!;
        context.addUser(img.caption, [img.attachment]);
      }
      if (clarification) {
        stopReason = 'clarification';
        break;
      }
    }

    // P1-3: if the while loop exited by reaching maxTurns without a terminal decision,
    // stopReason stays 'max_turns' (set as the default before the loop).
    if (stopReason === 'max_turns' && !errorMessage && !budgetGuardEmitted) {
      emit({ type: 'guard', kind: 'budget', message: `Reached max turns (${budget.limits.maxTurns}).` });
    }

    // Run final mandatory verifiers if not already run at the end (e.g. max_turns or budget stop).
    // P1-4: clarification is a pause, not a final answer — skip the verifier gate.
    // aborted / error are terminal failures that can never be applied: skip
    // expensive final verifiers (and avoid duplicate re-runs where alreadyFinal holds).
    if (mode !== 'guide' && stopReason !== 'aborted' && stopReason !== 'error' && stopReason !== 'clarification') {
      const required = requiredVerifiersForSkills(ctx.skills);
      const missing = missingRequiredVerifiers(verifiers, required, opts.skipVerifiers);
      const alreadyFinal = verifiers.results.length > 0 && !mutatedSinceVerifier && stopReason === 'completed' && missing.length === 0;
      if (!alreadyFinal) {
        verifiers = await runVerifiers(workspace.shadow, opts.catalog, required, { skip: opts.skipVerifiers });
        for (const r of verifiers.results) emit({ type: 'verifier', result: r });
      }
    } else if (mode === 'guide') {
      verifiers = { pass: true, results: [], errors: [], warnings: [] };
    } else if (stopReason === 'clarification') {
      const preDiff = workspace.diff();
      if (preDiff.hasChanges || mutatedSinceVerifier) {
        verifiers = {
          ...verifiers,
          pass: false,
          errors: [
            ...verifiers.errors,
            'Run paused for user clarification before final verification — staged changes are not verified.',
          ],
          summary: verifiers.summary ? `${verifiers.summary} · NOT VERIFIED (awaiting clarification)` : 'NOT VERIFIED (awaiting clarification)',
        };
      }
    } else if (stopReason === 'aborted' || stopReason === 'error') {
      // Aborted runs are never verified. Errored runs (e.g. a wrap-up summary call failing
      // after `run_verifiers` already passed with no subsequent mutations) MUST preserve the
      // verified pass result so users can accept a genuinely verified build.
      const required = requiredVerifiersForSkills(ctx.skills);
      const missing = missingRequiredVerifiers(verifiers, required, opts.skipVerifiers);
      const alreadyVerified =
        stopReason === 'error' &&
        verifiers.results.length > 0 &&
        verifiers.pass &&
        !mutatedSinceVerifier &&
        missing.length === 0;
      if (!alreadyVerified) {
        const preDiff = workspace.diff();
        const hasStaged = preDiff.hasChanges || mutatedSinceVerifier;
        const reason =
          stopReason === 'aborted'
            ? hasStaged
              ? 'Run was cancelled before final verification — staged changes are not verified.'
              : 'Run was cancelled before completing (no changes were staged).'
            : hasStaged
              ? `Agent error before final verification — staged changes are not verified: ${errorMessage ?? 'unknown'}`
              : `Run stopped before completing (no changes were staged): ${errorMessage ?? 'unknown'}`;
        verifiers = {
          ...verifiers,
          pass: false,
          errors: [...verifiers.errors, reason],
          summary: verifiers.summary ? `${verifiers.summary} · NOT VERIFIED` : 'NOT VERIFIED (run did not complete)',
        };
      }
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
      stopReason === 'clarification' && clarification
        ? `Clarification requested: ${clarification}${clarificationChoices?.length ? `\nOptions:\n${clarificationChoices.map((c, i) => `${i + 1}. ${c}`).join('\n')}` : ''}`
        : lastContent?.trim() ||
          (stopReason === 'aborted'
            ? 'Run cancelled by user.'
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
      model: lastModel || model,
      provider: provider.name,
      autoApplied: false,
      clientActions: clientActions.length > 0 ? clientActions : undefined,
      clarification:
        stopReason === 'clarification' && clarification
          ? { question: clarification, ...(clarificationChoices?.length ? { choices: clarificationChoices } : {}) }
          : undefined,
      createdAt: new Date().toISOString(),
    };

    // Auto-Pilot applies verified shadow changes AND verified client actions (RL submit/load/
    // export, environment overrides) even when no document fields changed.
    if (
      mode === 'autopilot' &&
      verifiers.pass &&
      (diff.hasChanges || clientActions.length > 0) &&
      stopReason !== 'aborted' &&
      stopReason !== 'error' &&
      stopReason !== 'clarification'
    ) {
      let snapshotToApply = proposal.shadow;
      if (diff.hasChanges) {
        const committed = workspace.commit();
        proposal.undoCheckpointId = committed.checkpointId;
        proposal.shadow = committed.snapshot;
        snapshotToApply = committed.snapshot;
      }
      if (opts.applyLive) {
        try {
          await opts.applyLive(snapshotToApply, proposal);
          proposal.autoApplied = true;
        } catch (e) {
          if (proposal.undoCheckpointId) {
            workspace.rollback(proposal.undoCheckpointId);
            proposal.undoCheckpointId = undefined;
          }
          proposal.autoApplied = false;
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
    const crashReason = `Agent crashed before final verification — staged changes are not verified: ${message}`;
    const crashVerifiers: VerifierReport = {
      ...verifiers,
      pass: false,
      errors: [...verifiers.errors, crashReason],
      summary: verifiers.summary ? `${verifiers.summary} · NOT VERIFIED` : 'NOT VERIFIED (run crashed)',
    };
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
      verifiers: crashVerifiers,
      toolCalls,
      usage: budget.usage(),
      turns,
      stopReason: 'error',
      error: message,
      model: lastModel || model,
      provider: provider.name,
      createdAt: new Date().toISOString(),
    };
    emit({ type: 'proposal', proposal });
    emit({ type: 'done', sessionId, stopReason: 'error' });
    return proposal;
  }
}

export { diffSnapshots };
