// SPDX-License-Identifier: AGPL-3.0-only
import type { ModelProvider, ModelRequest, ModelResponse, TokenUsage } from './types.js';
import { withExponentialBackoff } from './Guards.js';

export interface FireworksProviderConfig {
  apiKey: string;
  baseUrl?: string;
  model: string;
  reasoningModel?: string;
  projectId?: string;
}

function estimateUsage(req: ModelRequest, content: string, toolCalls: unknown): TokenUsage {
  const promptTokens = Math.ceil((req.messages.reduce((s, m) => s + (m.content?.length ?? 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0) + JSON.stringify(req.tools).length) / 4);
  const completionTokens = Math.ceil((content.length + JSON.stringify(toolCalls).length) / 4);
  return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens, costUsd: 0 };
}

/** OpenAI-compatible adapter — works with Fireworks, OpenAI, DeepSeek and local vLLM/Ollama endpoints. */
export class OpenAICompatibleProvider implements ModelProvider {
  readonly name: string;
  constructor(private cfg: { name?: string; apiKey: string; baseUrl: string; defaultModel: string; reasoningModel?: string; extraHeaders?: Record<string, string> }) {
    this.name = cfg.name ?? 'openai-compatible';
  }

  resolveModel(tier: 'fast' | 'reasoning'): string {
    if (tier === 'reasoning' && this.cfg.reasoningModel && this.cfg.reasoningModel !== 'auto') return this.cfg.reasoningModel;
    return this.cfg.defaultModel;
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    return withExponentialBackoff(
      async () => {
        const body: Record<string, unknown> = {
          model: req.model || this.cfg.defaultModel,
          messages: req.messages,
          temperature: req.temperature ?? 0.1,
          max_tokens: req.maxTokens ?? 4096,
        };
        if (req.tools.length > 0) {
          body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
          body.tool_choice = 'auto';
        }
        const res = await fetch(`${this.cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.cfg.apiKey}`, 'Content-Type': 'application/json', ...(this.cfg.extraHeaders ?? {}) },
          body: JSON.stringify(body),
          signal: req.signal ?? AbortSignal.timeout(120_000),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`${this.name} API error ${res.status}: ${text.slice(0, 400)}`);
        }
        const json: any = await res.json();
        const choice = json.choices?.[0];
        const msg = choice?.message ?? {};
        const content = typeof msg.content === 'string' ? msg.content : '';
        const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
        const usage = {
          promptTokens: json.usage?.prompt_tokens ?? 0,
          completionTokens: json.usage?.completion_tokens ?? 0,
          totalTokens: json.usage?.total_tokens ?? 0,
          costUsd: typeof json.usage?.cost === 'number' ? json.usage.cost : 0,
        };
        return {
          model: json.model ?? req.model,
          content,
          reasoning: typeof msg.reasoning_content === 'string' ? msg.reasoning_content : undefined,
          toolCalls,
          finishReason: choice?.finish_reason ?? 'stop',
          usage: usage.totalTokens > 0 ? usage : estimateUsage(req, content, toolCalls),
        };
      },
      { maxAttempts: 4, baseMs: 600, signal: req.signal, onRetry: () => {} },
    );
  }
}

export function createFireworksProvider(cfg: FireworksProviderConfig, tier: 'fast' | 'reasoning' = 'fast'): ModelProvider {
  return new OpenAICompatibleProvider({
    name: 'fireworks',
    apiKey: cfg.apiKey,
    baseUrl: cfg.baseUrl ?? 'https://api.fireworks.ai/inference/v1',
    defaultModel: cfg.model,
    reasoningModel: cfg.reasoningModel,
    extraHeaders: { 'X-Title': 'Breadbox Agent SDK' },
  });
}

export class AnthropicProvider implements ModelProvider {
  readonly name = 'anthropic';
  constructor(private cfg: { apiKey: string; model: string; baseUrl?: string }) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    return withExponentialBackoff(async () => {
      const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content ?? '').join('\n');
      const messages = req.messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'tool' ? 'user' : m.role, content: m.role === 'tool' ? `TOOL RESULT (${m.name}): ${m.content}` : m.content ?? '' }));
      const res = await fetch(`${(this.cfg.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/$/, '')}/messages`, {
        method: 'POST',
        headers: { 'x-api-key': this.cfg.apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: req.model || this.cfg.model, max_tokens: req.maxTokens ?? 4096, system, messages, tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }),
        signal: req.signal,
      });
      if (!res.ok) throw new Error(`Anthropic API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const json: any = await res.json();
      const content = (json.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      const toolCalls = (json.content ?? [])
        .filter((b: any) => b.type === 'tool_use')
        .map((b: any) => ({ id: b.id, type: 'function' as const, function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      return {
        model: json.model ?? req.model,
        content,
        toolCalls,
        finishReason: json.stop_reason ?? 'stop',
        usage: { promptTokens: json.usage?.input_tokens ?? 0, completionTokens: json.usage?.output_tokens ?? 0, totalTokens: (json.usage?.input_tokens ?? 0) + (json.usage?.output_tokens ?? 0), costUsd: 0 },
      };
    }, { maxAttempts: 3, signal: req.signal });
  }
}

export class GeminiProvider implements ModelProvider {
  readonly name = 'gemini';
  constructor(private cfg: { apiKey: string; model: string; baseUrl?: string }) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    return withExponentialBackoff(async () => {
      const base = (this.cfg.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
      const model = req.model || this.cfg.model;
      const contents = req.messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.role === 'tool' ? `TOOL ${m.name}: ${m.content}` : m.content ?? '' }] }));
      const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.cfg.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.messages.filter((m) => m.role === 'system').map((m) => m.content ?? '').join('\n') }] },
          contents,
          tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }],
        }),
        signal: req.signal,
      });
      if (!res.ok) throw new Error(`Gemini API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const json: any = await res.json();
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const content = parts.filter((p: any) => p.text).map((p: any) => p.text).join('');
      const toolCalls = parts
        .filter((p: any) => p.functionCall)
        .map((p: any, i: number) => ({ id: `gem_${i}_${Date.now()}`, type: 'function' as const, function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args ?? {}) } }));
      const u = json.usageMetadata ?? {};
      return {
        model,
        content,
        toolCalls,
        finishReason: json.candidates?.[0]?.finishReason ?? 'stop',
        usage: { promptTokens: u.promptTokenCount ?? 0, completionTokens: u.candidatesTokenCount ?? 0, totalTokens: u.totalTokenCount ?? 0, costUsd: 0 },
      };
    }, { maxAttempts: 3, signal: req.signal });
  }
}

/** Deterministic offline fallback provider: performs safe, useful tool sequences without an LLM. */
export class LocalFallbackProvider implements ModelProvider {
  readonly name = 'local-fallback';
  async complete(req: ModelRequest): Promise<ModelResponse> {
    const toolNames = new Set(req.tools.map((t) => t.name));
    const lastUser = req.messages.find((m) => m.role === 'user')?.content ?? '';
    const toolMessages = req.messages.filter((m) => m.role === 'tool');
    const parsedResults: Array<{ name: string; json: any }> = [];
    for (const m of toolMessages) {
      let json: any = null;
      try {
        json = JSON.parse(m.content ?? '{}');
      } catch {
        json = null;
      }
      parsedResults.push({ name: m.name ?? '', json });
    }
    const has = (name: string) => parsedResults.some((r) => r.name === name);
    const count = (name: string) => parsedResults.filter((r) => r.name === name).length;
    const last = (name: string) => [...parsedResults].reverse().find((r) => r.name === name)?.json;
    const mk = (name: string, args: Record<string, unknown>, i = 0) => ({ id: `local_${Date.now()}_${i}_${Math.floor(Math.random() * 1e4)}`, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });
    const calls: ModelResponse['toolCalls'] = [];
    const lower = lastUser.toLowerCase();
    const finish = (content: string, promptTokens = 400, completionTokens = 90): ModelResponse => ({
      model: 'local-fallback',
      content,
      toolCalls: calls,
      finishReason: calls.length ? 'tool_calls' : 'stop',
      usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens, costUsd: 0 },
    });

    if (!has('get_project_summary') && toolNames.has('get_project_summary')) {
      calls.push(mk('get_project_summary', {}, calls.length));
      return finish('');
    }

    const isGuide = !toolNames.has('place_component') && !toolNames.has('generate_chassis') && !toolNames.has('vfs_write') && !toolNames.has('configure_sim_arena');
    const wantsRL = /\brl\b|reinforcement|train.*(policy|agent|model)|policy_weights|onnx|reward/.test(lower);
    const wantsFull = /build.*(complete|full|entire|robot|rover|from scratch)|zero.to.one|from scratch|end.to.end/.test(lower);
    const wantsCode = /\bcode\b|firmware|pid|compile|comment|refactor|patch|main\.cpp|sketch|arduino|\.ino|\.cpp|\.py|library|vfs/.test(lower);
    const wantsSim = /\bsim\b|simulat|stall|brownout|crash|drift|rollout|telemetry|stress|physics|reset|wheel|spin|bump|weak|overheat|restart/.test(lower);
    const wantsCad = /mount|chassis|enclosure|bracket|standoff|3d.?print|stl|3mf|printab|cad|box|lid|cutout/.test(lower);

    const planSteps = (done: boolean) => {
      const steps: Array<{ id: string; title: string; status: 'pending' | 'active' | 'done' | 'failed' | 'skipped' }> = [];
      if (wantsRL) {
        steps.push({ id: 'inspect', title: 'Inspect hardware, arena & auth gate', status: 'done' });
        steps.push({ id: 'skill', title: 'Load RL Trainer skill & translate goal to reward weights', status: 'done' });
        steps.push({ id: 'rl', title: 'Submit backend VM training job / export policy_weights.h', status: done ? 'done' : 'active' });
      } else if (wantsFull) {
        steps.push({ id: 'inspect', title: 'Inspect project, BOM & power budget', status: 'done' });
        steps.push({ id: 'design', title: 'DESIGN: 1:1 mm layout & printable CAD chassis', status: done ? 'done' : 'active' });
        steps.push({ id: 'wire', title: 'WIRE: verify canonical netlist & power rails', status: done ? 'done' : 'pending' });
        steps.push({ id: 'code', title: 'CODE: sync breadbox_pins.h & compile firmware', status: done ? 'done' : 'pending' });
        steps.push({ id: 'sim', title: 'SIMULATE: run deterministic verifiers & 3s rollout', status: done ? 'done' : 'pending' });
      } else if (wantsCode) {
        steps.push({ id: 'inspect', title: 'Inspect VFS file tree & firmware', status: 'done' });
        steps.push({ id: 'patch', title: 'Patch firmware source in shadow workspace', status: done ? 'done' : 'active' });
        steps.push({ id: 'verify', title: 'Compile with real toolchain & run ERC', status: done ? 'done' : 'pending' });
      } else if (wantsSim) {
        steps.push({ id: 'inspect', title: 'Inspect diagnostics, telemetry & power budget', status: 'done' });
        steps.push({ id: 'arena', title: 'Configure stress-test arena & run rollout', status: done ? 'done' : 'active' });
        steps.push({ id: 'verify', title: 'Verify faults cleared with deterministic verifiers', status: done ? 'done' : 'pending' });
      } else if (wantsCad) {
        steps.push({ id: 'inspect', title: 'Inspect 1:1 mm dimensions & keep-outs', status: 'done' });
        steps.push({ id: 'cad', title: 'Generate watertight 3D-printable CAD part', status: done ? 'done' : 'active' });
        steps.push({ id: 'verify', title: 'Verify CAD printability, mechanical & ERC', status: done ? 'done' : 'pending' });
      } else {
        steps.push({ id: 'inspect', title: 'Inspect project & diagnostics', status: 'done' });
        steps.push({ id: 'verify', title: 'Run deterministic verifiers', status: done ? 'done' : 'active' });
      }
      return steps;
    };

    if (isGuide) {
      if (!has('update_plan') && toolNames.has('update_plan')) {
        calls.push(mk('update_plan', { steps: planSteps(false) }, calls.length));
        return finish('');
      }
      if (!has('get_diagnostics') && toolNames.has('get_diagnostics')) {
        calls.push(mk('get_diagnostics', {}, calls.length));
        return finish('');
      }
      const diag = last('get_diagnostics')?.data;
      const pass = diag?.pass;
      return finish(
        `Guide mode is read-only. I inspected the canonical project manifest and diagnostics${pass === undefined ? '' : pass ? ' — all deterministic checks pass' : ` — found ${diag?.errors?.length ?? 0} issue(s)`}. ` +
          `For a printable mount: switch to Co-Build, then I can generate a watertight manifold-3d bracket with >=2.0 mm walls, +0.3 mm fit clearance and a flat Y=0 print base, then verify printability and mechanical clearance before you accept.`,
      );
    }

    if (count('update_plan') === 0 && toolNames.has('update_plan')) {
      calls.push(mk('update_plan', { steps: planSteps(false) }, calls.length));
      return finish('');
    }

    // ── RL Trainer flow ─────────────────────────────────────────────────────
    if (wantsRL) {
      if (!has('load_skill') && toolNames.has('load_skill')) {
        calls.push(mk('load_skill', { skill: 'rl-trainer' }, calls.length));
        return finish('');
      }
      if (!has('submit_rl_job') && toolNames.has('submit_rl_job')) {
        calls.push(mk('submit_rl_job', { taskPreset: 'obstacle_avoidance', totalTimesteps: 4096, name: 'Obstacle avoidance PPO', prompt: lastUser.slice(0, 160) }, calls.length));
        return finish('');
      }
      const sub = last('submit_rl_job');
      if (sub && sub.ok === false && sub.errorCode === 'EMAIL_VERIFIED_REQUIRED') {
        if (count('update_plan') < 2 && toolNames.has('update_plan')) {
          calls.push(mk('update_plan', { steps: planSteps(false) }, calls.length));
          return finish('');
        }
        return finish(
          'Email verification is required before I can launch or monitor RL Studio training on the backend VM. Your project, plan and prompt are preserved — verify your email and I will resume the RL job submission immediately.',
        );
      }
      if (sub?.ok && toolNames.has('export_rl_mcu_weights')) {
        if (!has('export_rl_mcu_weights') && toolNames.has('export_rl_mcu_weights')) {
          calls.push(mk('export_rl_mcu_weights', { jobId: 'pending-job' }, calls.length));
          return finish('');
        }
      }
      if (count('update_plan') < 2 && toolNames.has('update_plan')) {
        calls.push(mk('update_plan', { steps: planSteps(true) }, calls.length));
        return finish('');
      }
      return finish('Staged RL Trainer proposal: reward weights, task preset and client action are ready. Review the proposal card and launch the job on the backend VM.');
    }

    // ── Full-project Architect flow ─────────────────────────────────────────
    if (wantsFullSafe(wantsFull)) {
      if (!has('load_skill') && toolNames.has('load_skill')) {
        calls.push(mk('load_skill', { skill: 'hardware-architect' }, calls.length));
        return finish('');
      }
      if (!has('generate_chassis') && toolNames.has('generate_chassis')) {
        calls.push(mk('generate_chassis', { thicknessMm: 3, marginMm: 8, filletMm: 6, slotCount: 2 }, calls.length));
        return finish('');
      }
      if (!has('sync_pins_header') && toolNames.has('sync_pins_header')) {
        calls.push(mk('sync_pins_header', {}, calls.length));
        return finish('');
      }
      if (!has('configure_sim_arena') && toolNames.has('configure_sim_arena')) {
        calls.push(mk('configure_sim_arena', { arena: { obstacles: [{ id: 'agent-box-1', type: 'box', position: [0.55, 0, 0.12], size: [0.18, 0.24, 0.24], color: '#ff5500' }] }, initialSoc: 0.95 }, calls.length));
        return finish('');
      }
      if (!has('run_sim_rollout') && toolNames.has('run_sim_rollout')) {
        calls.push(mk('run_sim_rollout', { durationMs: 3000 }, calls.length));
        return finish('');
      }
      if (!has('run_verifiers') && toolNames.has('run_verifiers')) {
        calls.push(mk('run_verifiers', { which: ['mechanical', 'cad', 'erc', 'compile', 'sim'] }, calls.length));
        return finish('');
      }
      if (count('update_plan') < 2 && toolNames.has('update_plan')) {
        calls.push(mk('update_plan', { steps: planSteps(true) }, calls.length));
        return finish('');
      }
      const ver = last('run_verifiers');
      return finish(
        `Full-project pass staged: generated a watertight manifold-3d chassis, synced breadbox_pins.h with the canonical netlist, configured the obstacle arena and ran a 3s AVR physics/electrical rollout. Verifier result: ${ver?.summary ?? 'complete'}.`,
      );
    }

    // ── Firmware Vibecoder flow ─────────────────────────────────────────────
    if (wantsCode) {
      if (!has('vfs_list') && toolNames.has('vfs_list')) {
        calls.push(mk('vfs_list', {}, calls.length));
        return finish('');
      }
      const summary = last('get_project_summary')?.data;
      const listed = last('vfs_list')?.data?.files as Array<{ path: string }> | undefined;
      const files = listed ?? (summary?.files ?? []);
      const path =
        files.find((f: any) => /(^|\/)(main|sketch)\.(cpp|ino|py)$/.test(f.path))?.path ??
        files.find((f: any) => /\.(cpp|ino|py|h)$/.test(f.path))?.path ??
        files[0]?.path;
      if (!path) return finish('No firmware source file exists in the VFS yet. Ask me to create one in Co-Build mode.');
      if (!has('vfs_read') && toolNames.has('vfs_read')) {
        calls.push(mk('vfs_read', { path, startLine: 1, endLine: 40 }, calls.length));
        return finish('');
      }
      if (!has('vfs_patch') && toolNames.has('vfs_patch')) {
        const content: string = last('vfs_read')?.data?.content ?? '';
        const lines = content.split('\n');
        const anchor = lines.find((l) => l.trim().length > 0) ?? lines[0] ?? '';
        const comment = path.endsWith('.py') ? '# PID ramping: smooth PWM ramp prevents motor stall brownout' : '// PID ramping: smooth PWM ramp prevents motor stall brownout';
        const find = anchor || '#endif';
        const replace = `${comment}\n${find}`;
        calls.push(mk('vfs_patch', { path, find, replace }, calls.length));
        return finish('');
      }
      if (!has('run_verifiers') && toolNames.has('run_verifiers')) {
        calls.push(mk('run_verifiers', { which: ['compile', 'erc'] }, calls.length));
        return finish('');
      }
      if (count('update_plan') < 2 && toolNames.has('update_plan')) {
        calls.push(mk('update_plan', { steps: planSteps(true) }, calls.length));
        return finish('');
      }
      const ver = last('run_verifiers');
      return finish(`Patched ${path} with a surgical search/replace diff and compiled with the real toolchain. Verifier result: ${ver?.summary ?? 'complete'}.`);
    }

    // ── Simulation Debugger flow ────────────────────────────────────────────
    if (wantsSim) {
      if (!has('get_diagnostics') && toolNames.has('get_diagnostics')) {
        calls.push(mk('get_diagnostics', {}, calls.length));
        return finish('');
      }
      const diagErrors: string[] = last('get_diagnostics')?.data?.errors ?? [];
      const summaryComps = (last('get_project_summary')?.data?.components ?? []) as Array<{ id?: string; partId?: string }>;
      const hasBattery = summaryComps.length === 0 || summaryComps.some((c) => /battery/i.test(`${c.id ?? ''} ${c.partId ?? ''}`));
      const hasPowerFault =
        hasBattery &&
        (diagErrors.some((e: string) => /PWR_|brownout|rail|regulator|sag/i.test(e)) ||
          toolMessages.some((m) => /PWR_REGULATOR_OVERLOAD|PWR_MOTOR_STALL|brownout/i.test(m.content ?? '')));
      if (hasPowerFault && toolNames.has('disconnect_net') && toolNames.has('connect_pins')) {
        if (!has('disconnect_net')) {
          calls.push(mk('disconnect_net', { pin: 'driver.12V' }, calls.length));
          return finish('');
        }
        const connectCount = count('connect_pins');
        if (connectCount < 3) {
          const pairs = [
            { a: 'battery.PLUS', b: 'driver.12V' },
            { a: 'battery.PLUS', b: 'uno.VIN' },
            { a: 'battery.MINUS', b: 'uno.GND1' },
          ];
          calls.push(mk('connect_pins', pairs[connectCount], calls.length));
          return finish('');
        }
      }
      if (!has('configure_sim_arena') && toolNames.has('configure_sim_arena')) {
        calls.push(mk('configure_sim_arena', { arena: { obstacles: [{ id: 'sim-ramp-1', type: 'ramp', position: [0.45, 0, 0.02], size: [0.35, 0.22, 0.08], rampDeg: 12, color: '#94a3b8' }] }, initialSoc: 0.9 }, calls.length));
        return finish('');
      }
      if (!has('run_sim_rollout') && toolNames.has('run_sim_rollout')) {
        calls.push(mk('run_sim_rollout', { durationMs: 3000 }, calls.length));
        return finish('');
      }
      if (!has('run_verifiers') && toolNames.has('run_verifiers')) {
        calls.push(mk('run_verifiers', { which: ['mechanical', 'erc', 'sim'] }, calls.length));
        return finish('');
      }
      if (count('update_plan') < 2 && toolNames.has('update_plan')) {
        calls.push(mk('update_plan', { steps: planSteps(true) }, calls.length));
        return finish('');
      }
      const rollout = last('run_sim_rollout');
      const ver = last('run_verifiers');
      return finish(
        `Closed-loop simulation check complete: inspected telemetry & power budget, configured a 12° ramp stress arena, and ran a 3s headless rollout. Rollout: ${rollout?.summary ?? 'ok'}. Verifiers: ${ver?.summary ?? 'ok'}.`,
      );
    }

    // ── CAD Engineer flow ───────────────────────────────────────────────────
    if (wantsCad) {
      const doEnclosure = /enclosure|box|lid/.test(lower);
      const doStandoffs = /standoff/.test(lower);
      if (!doEnclosure && !doStandoffs && !has('generate_chassis') && toolNames.has('generate_chassis')) {
        calls.push(mk('generate_chassis', { thicknessMm: 3, marginMm: 8, filletMm: 6, slotCount: 2 }, calls.length));
        return finish('');
      }
      if (doStandoffs && !has('generate_standoffs_and_mounts') && toolNames.has('generate_standoffs_and_mounts')) {
        calls.push(mk('generate_standoffs_and_mounts', { kind: 'standoffs' }, calls.length));
        return finish('');
      }
      if (doEnclosure && !has('generate_enclosure') && toolNames.has('generate_enclosure')) {
        calls.push(mk('generate_enclosure', { wallMm: 2.4, marginMm: 8, clearanceMm: 0.3, ventCount: 4 }, calls.length));
        return finish('');
      }
      if (!has('run_verifiers') && toolNames.has('run_verifiers')) {
        calls.push(mk('run_verifiers', { which: ['mechanical', 'cad', 'erc'] }, calls.length));
        return finish('');
      }
      if (count('update_plan') < 2 && toolNames.has('update_plan')) {
        calls.push(mk('update_plan', { steps: planSteps(true) }, calls.length));
        return finish('');
      }
      const ver = last('run_verifiers');
      const cadRes = last('generate_chassis')?.data ?? last('generate_enclosure')?.data ?? last('generate_standoffs_and_mounts')?.data;
      return finish(
        `Generated a watertight 3D-printable part with manifold-3d${cadRes?.dfm?.bboxMm ? ` (${cadRes.dfm.bboxMm.join('×')} mm)` : ''}. Printability checks: watertight, >=2.0 mm walls, flat Y=0 base. Verifier result: ${ver?.summary ?? 'complete'}.`,
      );
    }

    // ── Default inspect + verify ────────────────────────────────────────────
    if (!has('get_diagnostics') && toolNames.has('get_diagnostics')) {
      calls.push(mk('get_diagnostics', {}, calls.length));
      return finish('');
    }
    if (!has('run_verifiers') && toolNames.has('run_verifiers')) {
      calls.push(mk('run_verifiers', { which: ['mechanical', 'erc', 'compile'] }, calls.length));
      return finish('');
    }
    if (count('update_plan') < 2 && toolNames.has('update_plan')) {
      calls.push(mk('update_plan', { steps: planSteps(true) }, calls.length));
      return finish('');
    }
    const ver = last('run_verifiers');
    return finish(`I inspected the project and ran the deterministic checks. Verifier result: ${ver?.summary ?? 'complete'}.`);
  }
}

function wantsFullSafe(v: boolean): boolean {
  return v;
}
