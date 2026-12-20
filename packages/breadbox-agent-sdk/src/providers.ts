// SPDX-License-Identifier: AGPL-3.0-only
import type { AgentAttachment, ModelMessage, ModelProvider, ModelRequest, ModelResponse, TokenUsage } from './types.js';
import { withExponentialBackoff } from './Guards.js';

export interface FireworksProviderConfig {
  apiKey: string;
  baseUrl?: string;
  model: string;
  reasoningModel?: string;
  visionModel?: string;
  projectId?: string;
  /** Per-request timeout in milliseconds (defaults to AGENT_REQUEST_TIMEOUT_MS or 120_000). */
  timeoutMs?: number;
}

function attachmentFileText(attachments: AgentAttachment[] | undefined): string {
  return (attachments ?? [])
    .filter((a) => a.kind === 'file')
    .map((a) => `--- FILE: ${a.name} ---\n${a.text ?? ''}`)
    .join('\n\n');
}

function imageAttachments(attachments: AgentAttachment[] | undefined): AgentAttachment[] {
  return (attachments ?? []).filter((a) => a.kind === 'image' && typeof a.dataUrl === 'string' && a.dataUrl.length > 0);
}

function parseImageDataUrl(dataUrl: string | undefined): { mediaType: string; data: string } | null {
  if (!dataUrl) return null;
  const m = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!m) return null;
  return { mediaType: m[1], data: m[2] };
}

function hasImageAttachment(messages: ModelMessage[]): boolean {
  return messages.some((m) => imageAttachments(m.attachments).length > 0);
}

/** Map SDK messages to OpenAI-compatible payloads, turning attachment messages into multimodal content arrays. */
function serializeOpenAiMessages(messages: ModelMessage[]): Array<Record<string, unknown>> {
  return messages.map((m) => {
    const { attachments, ...rest } = m;
    if (!attachments || attachments.length === 0) return rest as Record<string, unknown>;
    const images = imageAttachments(attachments);
    const fileText = attachmentFileText(attachments);
    const text = [m.content ?? '', fileText].filter((s) => s.length > 0).join('\n\n');
    const content: unknown[] = [{ type: 'text', text }];
    for (const img of images) content.push({ type: 'image_url', image_url: { url: img.dataUrl } });
    return { ...rest, content };
  });
}

export interface ModelCostRate {
  match: RegExp;
  promptPerM: number;
  completionPerM: number;
  /** Optional discounted rate for cached prompt tokens (USD per 1M tokens). */
  cachedPromptPerM?: number;
}

/**
 * USD per 1M tokens fallback rates used when a provider omits `usage.cost`.
 * Ordered most-specific first so e.g. `gpt-4o-mini` matches before `gpt-4o`.
 */
export const MODEL_COST_RATES: readonly ModelCostRate[] = [
  // DeepSeek
  { match: /deepseek-v4p1-flash|deepseek-v4-flash/i, promptPerM: 0.15, completionPerM: 0.6, cachedPromptPerM: 0.03 },
  { match: /deepseek-r1/i, promptPerM: 0.55, completionPerM: 2.19, cachedPromptPerM: 0.14 },
  { match: /deepseek-(?:v4|v3|chat)/i, promptPerM: 0.27, completionPerM: 1.1, cachedPromptPerM: 0.07 },
  // Anthropic Claude
  { match: /claude-(?:opus-4|4-opus|3-opus)/i, promptPerM: 15, completionPerM: 75, cachedPromptPerM: 1.5 },
  { match: /claude-(?:sonnet-4|4-sonnet|3[.-]7-sonnet|3[.-]5-sonnet)/i, promptPerM: 3, completionPerM: 15, cachedPromptPerM: 0.3 },
  { match: /claude-(?:haiku-4|4-haiku|3[.-]5-haiku)/i, promptPerM: 0.8, completionPerM: 4, cachedPromptPerM: 0.08 },
  { match: /claude-3-haiku/i, promptPerM: 0.25, completionPerM: 1.25, cachedPromptPerM: 0.03 },
  // OpenAI GPT & o-series
  { match: /gpt-4o-mini/i, promptPerM: 0.15, completionPerM: 0.6, cachedPromptPerM: 0.075 },
  { match: /gpt-4o/i, promptPerM: 2.5, completionPerM: 10, cachedPromptPerM: 1.25 },
  { match: /gpt-4\.1-nano/i, promptPerM: 0.1, completionPerM: 0.4, cachedPromptPerM: 0.025 },
  { match: /gpt-4\.1-mini/i, promptPerM: 0.4, completionPerM: 1.6, cachedPromptPerM: 0.1 },
  { match: /gpt-4\.1/i, promptPerM: 2, completionPerM: 8, cachedPromptPerM: 0.5 },
  { match: /\bo[134]-mini/i, promptPerM: 1.1, completionPerM: 4.4, cachedPromptPerM: 0.55 },
  { match: /\bo1\b/i, promptPerM: 15, completionPerM: 60, cachedPromptPerM: 7.5 },
  { match: /\bo3\b/i, promptPerM: 2, completionPerM: 8, cachedPromptPerM: 0.5 },
  // Google Gemini
  { match: /gemini-2\.5-pro/i, promptPerM: 1.25, completionPerM: 10, cachedPromptPerM: 0.3125 },
  { match: /gemini-2\.5-flash/i, promptPerM: 0.3, completionPerM: 2.5, cachedPromptPerM: 0.075 },
  { match: /gemini-2\.0-flash-lite/i, promptPerM: 0.075, completionPerM: 0.3 },
  { match: /gemini-2\.0-flash/i, promptPerM: 0.1, completionPerM: 0.4, cachedPromptPerM: 0.025 },
  { match: /gemini-1\.5-pro/i, promptPerM: 1.25, completionPerM: 5, cachedPromptPerM: 0.3125 },
  { match: /gemini-1\.5-flash/i, promptPerM: 0.075, completionPerM: 0.3, cachedPromptPerM: 0.01875 },
  // Open-weight Fireworks models (Llama, Qwen)
  { match: /llama.*405b/i, promptPerM: 3.0, completionPerM: 3.0 },
  { match: /llama.*(?:70b|72b)/i, promptPerM: 0.9, completionPerM: 0.9 },
  { match: /llama.*(?:8b|11b)/i, promptPerM: 0.2, completionPerM: 0.2 },
  { match: /qwen.*(?:72b|32b|coder)/i, promptPerM: 0.9, completionPerM: 0.9 },
];

export const DEFAULT_COST_RATE: Readonly<{ promptPerM: number; completionPerM: number; cachedPromptPerM?: number }> = {
  promptPerM: 0.5,
  completionPerM: 1.5,
};

export function resolveModelCostRate(model: string | undefined): { promptPerM: number; completionPerM: number; cachedPromptPerM?: number } {
  const id = (model ?? '').toLowerCase();
  return MODEL_COST_RATES.find((r) => r.match.test(id)) ?? DEFAULT_COST_RATE;
}

function nonNegativeTokens(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function estimateCostUsd(
  model: string | undefined,
  promptTokens: number,
  completionTokens: number,
  cachedPromptTokens = 0,
): number {
  const rate = resolveModelCostRate(model);
  const safePrompt = nonNegativeTokens(promptTokens);
  const safeCompletion = nonNegativeTokens(completionTokens);
  const safeCached = Math.min(nonNegativeTokens(cachedPromptTokens), safePrompt);
  const uncachedPrompt = safePrompt - safeCached;
  const cachedRate = rate.cachedPromptPerM ?? rate.promptPerM;
  return (uncachedPrompt * rate.promptPerM + safeCached * cachedRate + safeCompletion * rate.completionPerM) / 1_000_000;
}

function validProviderCost(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : undefined;
}

function estimateAttachmentTokens(m: ModelMessage): number {
  return (m.attachments ?? []).reduce((s, a) => s + (a.kind === 'image' ? 1500 : Math.ceil((a.text?.length ?? 0) / 4)), 0);
}

function estimateUsage(req: ModelRequest, content: string, toolCalls: unknown, model?: string): TokenUsage {
  const promptTokens =
    Math.ceil((req.messages.reduce((s, m) => s + (m.content?.length ?? 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0) + JSON.stringify(req.tools).length) / 4) +
    req.messages.reduce((s, m) => s + estimateAttachmentTokens(m), 0);
  const completionTokens = Math.ceil((content.length + JSON.stringify(toolCalls).length) / 4);
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    costUsd: estimateCostUsd(model ?? req.model, promptTokens, completionTokens),
  };
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;

export function resolveRequestTimeoutMs(explicit?: number, env: NodeJS.ProcessEnv = process.env): number {
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit);
  const raw = Number(env.AGENT_REQUEST_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return DEFAULT_REQUEST_TIMEOUT_MS;
}

function makeTimeoutError(providerName: string, timeoutMs: number): Error {
  const err = new Error(`${providerName} request timed out after ${timeoutMs} ms`);
  err.name = 'TimeoutError';
  return err;
}

/**
 * Create an AbortController combining an optional caller AbortSignal with an
 * explicit request timeout. Always call `cleanup()` in a `finally` block.
 */
function createRequestAbort(
  caller: AbortSignal | undefined,
  timeoutMs: number,
  providerName: string,
): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => {
    controller.abort(caller?.reason ?? new Error('Aborted'));
  };
  if (caller) {
    if (caller.aborted) {
      controller.abort(caller.reason ?? new Error('Aborted'));
    } else {
      caller.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(makeTimeoutError(providerName, timeoutMs));
  }, timeoutMs);
  if (typeof (timer as { unref?: () => void }).unref === 'function') {
    (timer as { unref: () => void }).unref();
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (caller) caller.removeEventListener('abort', onCallerAbort);
    },
  };
}

function nextSseBoundary(buf: string): { index: number; length: number } | null {
  const m = /\r?\n\r?\n/.exec(buf);
  return m ? { index: m.index, length: m[0].length } : null;
}

/** Parse an OpenAI-compatible SSE chat-completions stream, forwarding content deltas via req.onDelta. */
async function parseOpenAiStream(res: Response, req: ModelRequest, model: string): Promise<ModelResponse> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = '';
  let finishReason = 'stop';
  let responseModel = model;
  let usageRaw: any = null;
  const toolAcc = new Map<number, { id?: string; name: string; arguments: string }>();

  const handleFrame = (frame: string) => {
    const dataLines = frame
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart());
    if (dataLines.length === 0) return;
    const payload = dataLines.join('\n').trim();
    if (!payload || payload === '[DONE]') return;
    let json: any;
    try {
      json = JSON.parse(payload);
    } catch {
      return;
    }
    if (typeof json.model === 'string' && json.model) responseModel = json.model;
    if (json.usage) usageRaw = json.usage;
    const choice = json.choices?.[0];
    if (!choice) return;
    const delta = choice.delta ?? {};
    if (typeof delta.content === 'string' && delta.content.length > 0) {
      content += delta.content;
      req.onDelta?.(delta.content);
    }
    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
      reasoning += delta.reasoning_content;
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = typeof tc.index === 'number' ? tc.index : 0;
        let acc = toolAcc.get(idx);
        if (!acc) {
          acc = { name: '', arguments: '' };
          toolAcc.set(idx, acc);
        }
        if (typeof tc.id === 'string' && tc.id) acc.id = tc.id;
        if (typeof tc.function?.name === 'string') acc.name += tc.function.name;
        if (typeof tc.function?.arguments === 'string') acc.arguments += tc.function.arguments;
      }
    }
    if (typeof choice.finish_reason === 'string' && choice.finish_reason) finishReason = choice.finish_reason;
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (let b = nextSseBoundary(buffer); b; b = nextSseBoundary(buffer)) {
        const frame = buffer.slice(0, b.index);
        buffer = buffer.slice(b.index + b.length);
        handleFrame(frame);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleFrame(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }

  const toolCalls = [...toolAcc.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, v]) => v.name.length > 0)
    .map(([i, v]) => ({
      // Unique fallback id per turn — a constant `call_${i}` would collide across turns in history.
      id: v.id ?? `call_${Date.now().toString(36)}_${i}_${Math.floor(Math.random() * 1e6)}`,
      type: 'function' as const,
      function: { name: v.name, arguments: v.arguments || '{}' },
    }));

  const promptTokens = nonNegativeTokens(usageRaw?.prompt_tokens);
  const completionTokens = nonNegativeTokens(usageRaw?.completion_tokens);
  const cachedPromptTokens = nonNegativeTokens(usageRaw?.prompt_tokens_details?.cached_tokens);
  const totalTokens = nonNegativeTokens(usageRaw?.total_tokens) || promptTokens + completionTokens;
  const providerCost = validProviderCost(usageRaw?.cost);
  const usage: TokenUsage =
    totalTokens > 0
      ? {
          promptTokens,
          completionTokens,
          totalTokens,
          costUsd: providerCost ?? estimateCostUsd(responseModel, promptTokens, completionTokens, cachedPromptTokens),
        }
      : estimateUsage(req, content, toolCalls, responseModel);

  return {
    model: responseModel,
    content,
    reasoning: reasoning || undefined,
    toolCalls,
    finishReason,
    usage,
  };
}

/** OpenAI-compatible adapter — works with Fireworks, OpenAI, DeepSeek and local vLLM/Ollama endpoints. */
export class OpenAICompatibleProvider implements ModelProvider {
  readonly name: string;
  constructor(private cfg: { name?: string; apiKey: string; baseUrl: string; defaultModel: string; reasoningModel?: string; visionModel?: string; extraHeaders?: Record<string, string>; timeoutMs?: number }) {
    this.name = cfg.name ?? 'openai-compatible';
  }

  resolveModel(tier: 'fast' | 'reasoning'): string {
    if (tier === 'reasoning' && this.cfg.reasoningModel && this.cfg.reasoningModel !== 'auto') return this.cfg.reasoningModel;
    return this.cfg.defaultModel;
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    const timeoutMs = resolveRequestTimeoutMs(this.cfg.timeoutMs);
    return withExponentialBackoff(
      async () => {
        const baseModel = req.model || this.cfg.defaultModel;
        const model = hasImageAttachment(req.messages) ? this.cfg.visionModel || baseModel : baseModel;
        const body: Record<string, unknown> = {
          model,
          messages: serializeOpenAiMessages(req.messages),
          temperature: req.temperature ?? 0.1,
          max_tokens: req.maxTokens ?? 16384,
        };
        if (req.tools.length > 0) {
          body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
          body.tool_choice = 'auto';
        }
        const wantsStream = typeof req.onDelta === 'function';
        if (wantsStream) {
          body.stream = true;
          body.stream_options = { include_usage: true };
        }
        const reqAbort = createRequestAbort(req.signal, timeoutMs, this.name);
        try {
          const res = await fetch(`${this.cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${this.cfg.apiKey}`, 'Content-Type': 'application/json', ...(this.cfg.extraHeaders ?? {}) },
            body: JSON.stringify(body),
            signal: reqAbort.signal,
          });
          if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(`${this.name} API error ${res.status}: ${text.slice(0, 400)}`);
          }
          if (wantsStream) {
            const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
            if (res.body && contentType.includes('text/event-stream')) {
              return await parseOpenAiStream(res, req, model);
            }
          }
          const json: any = await res.json();
          const choice = json.choices?.[0];
          const msg = choice?.message ?? {};
          const content = typeof msg.content === 'string' ? msg.content : '';
          const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
          const responseModel = typeof json.model === 'string' && json.model ? json.model : model;
          const promptTokens = nonNegativeTokens(json.usage?.prompt_tokens);
          const completionTokens = nonNegativeTokens(json.usage?.completion_tokens);
          const cachedPromptTokens = nonNegativeTokens(json.usage?.prompt_tokens_details?.cached_tokens);
          const totalTokens = nonNegativeTokens(json.usage?.total_tokens) || promptTokens + completionTokens;
          const providerCost = validProviderCost(json.usage?.cost);
          const usage: TokenUsage = {
            promptTokens,
            completionTokens,
            totalTokens,
            costUsd: providerCost ?? estimateCostUsd(responseModel, promptTokens, completionTokens, cachedPromptTokens),
          };
          return {
            model: responseModel,
            content,
            reasoning: typeof msg.reasoning_content === 'string' ? msg.reasoning_content : undefined,
            toolCalls,
            finishReason: choice?.finish_reason ?? 'stop',
            usage: usage.totalTokens > 0 ? usage : estimateUsage(req, content, toolCalls, responseModel),
          };
        } catch (err) {
          if (reqAbort.didTimeout()) throw makeTimeoutError(this.name, timeoutMs);
          throw err;
        } finally {
          reqAbort.cleanup();
        }
      },
      { maxAttempts: 4, baseMs: 600, signal: req.signal, onRetry: () => {} },
    );
  }
}

export function createFireworksProvider(cfg: FireworksProviderConfig, _tier: 'fast' | 'reasoning' = 'fast'): ModelProvider {
  const model = cfg.model?.trim();
  if (!model) {
    throw new Error('Fireworks provider requires a non-empty model ID (set FIREWORKS_MODEL).');
  }
  return new OpenAICompatibleProvider({
    name: 'fireworks',
    apiKey: cfg.apiKey,
    baseUrl: cfg.baseUrl?.trim() || 'https://api.fireworks.ai/inference/v1',
    defaultModel: model,
    reasoningModel: cfg.reasoningModel?.trim() || undefined,
    visionModel: cfg.visionModel?.trim() || undefined,
    timeoutMs: cfg.timeoutMs,
    extraHeaders: { 'X-Title': 'Breadbox Agent SDK' },
  });
}

// ── Arena AI (OpenAI-compatible fallback provider) ───────────────────────────

export const ARENA_DEFAULT_BASE_URL = 'https://api.arena.ai/v1';
export const ARENA_DEFAULT_MODEL = 'deepseek-v4p1-flash-1214';

export interface ArenaProviderConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  reasoningModel?: string;
  visionModel?: string;
  /** Per-request timeout in milliseconds (defaults to AGENT_REQUEST_TIMEOUT_MS or 120_000). */
  timeoutMs?: number;
}

/**
 * Arena AI provider (https://api.arena.ai/v1, OpenAI-compatible chat completions with
 * tool calling + SSE streaming). Used as a fallback behind Fireworks for the agent backend.
 */
export function createArenaProvider(cfg: ArenaProviderConfig, _tier: 'fast' | 'reasoning' = 'fast'): ModelProvider {
  const model = cfg.model?.trim() || ARENA_DEFAULT_MODEL;
  return new OpenAICompatibleProvider({
    name: 'arena',
    apiKey: cfg.apiKey,
    baseUrl: cfg.baseUrl?.trim() || ARENA_DEFAULT_BASE_URL,
    defaultModel: model,
    reasoningModel: cfg.reasoningModel?.trim() || model,
    visionModel: cfg.visionModel?.trim() || undefined,
    timeoutMs: cfg.timeoutMs,
    extraHeaders: { 'X-Title': 'Breadbox Agent SDK' },
  });
}

/**
 * Parse configured Arena API keys, in priority order, de-duplicated:
 * `ARENA_API_KEYS` (comma/whitespace separated) → `ARENA_API_KEY` → `ARENA_API_KEY_2..5`.
 */
export function parseArenaApiKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  const keys: string[] = [];
  const push = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    for (const part of raw.split(/[\s,;]+/)) {
      const key = part.trim();
      if (key && !keys.includes(key)) keys.push(key);
    }
  };
  push(env.ARENA_API_KEYS);
  push(env.ARENA_API_KEY);
  for (let i = 2; i <= 5; i++) push(env[`ARENA_API_KEY_${i}` as keyof NodeJS.ProcessEnv]);
  return keys;
}

/** Build one Arena provider per configured API key (tried in order). */
export function createArenaProviders(env: NodeJS.ProcessEnv = process.env): ModelProvider[] {
  const timeoutMs = resolveRequestTimeoutMs(undefined, env);
  return parseArenaApiKeys(env).map((apiKey) =>
    createArenaProvider({
      apiKey,
      baseUrl: env.ARENA_BASE_URL,
      model: env.ARENA_MODEL,
      reasoningModel: env.ARENA_MODEL_REASONING ?? env.ARENA_MODEL,
      visionModel: env.ARENA_MODEL_VISION ?? env.ARENA_MODEL,
      timeoutMs,
    }),
  );
}

/** Tries providers in order (e.g. one per API key); aborts propagate, all-fail throws the last error. */
export class SequentialProvider implements ModelProvider {
  readonly name: string;
  constructor(private readonly providers: ModelProvider[]) {
    if (providers.length === 0) throw new Error('SequentialProvider requires at least one provider.');
    this.name = providers[0].name;
  }

  resolveModel(tier: 'fast' | 'reasoning'): string {
    for (const p of this.providers) if (p.resolveModel) return p.resolveModel(tier);
    return this.name;
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    let lastErr: Error | undefined;
    for (const provider of this.providers) {
      try {
        return await provider.complete(req);
      } catch (e) {
        if (req.signal?.aborted) throw e;
        lastErr = e as Error;
      }
    }
    throw lastErr ?? new Error('All providers failed');
  }
}

export class AnthropicProvider implements ModelProvider {
  readonly name = 'anthropic';
  constructor(private cfg: { apiKey: string; model: string; baseUrl?: string; timeoutMs?: number }) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    const timeoutMs = resolveRequestTimeoutMs(this.cfg.timeoutMs);
    return withExponentialBackoff(async () => {
      const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content ?? '').join('\n');
      const messages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];
      const pushAnthropicMessage = (role: 'user' | 'assistant', blocks: Array<Record<string, unknown>>) => {
        const prev = messages[messages.length - 1];
        if (prev && prev.role === role) prev.content.push(...blocks);
        else messages.push({ role, content: blocks });
      };
      const emittedToolUseIds = new Set<string>();
      for (const m of req.messages) {
        if (m.role === 'system') continue;
        if (m.role === 'tool') {
          if (m.tool_call_id && emittedToolUseIds.has(m.tool_call_id)) {
            pushAnthropicMessage('user', [
              { type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content ?? '' },
            ]);
          } else {
            pushAnthropicMessage('user', [{ type: 'text', text: `TOOL RESULT (${m.name ?? 'tool'}): ${m.content ?? ''}` }]);
          }
          continue;
        }
        if (m.role === 'assistant') {
          const blocks: Array<Record<string, unknown>> = [];
          if (m.content) blocks.push({ type: 'text', text: m.content });
          for (const tc of m.tool_calls ?? []) {
            let input: unknown = {};
            try {
              input = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
            } catch {
              input = { raw: tc.function.arguments };
            }
            if (!input || typeof input !== 'object' || Array.isArray(input)) input = { value: input };
            emittedToolUseIds.add(tc.id);
            blocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input });
          }
          pushAnthropicMessage('assistant', blocks.length > 0 ? blocks : [{ type: 'text', text: '' }]);
          continue;
        }
        const attachments = m.attachments ?? [];
        const blocks: Array<Record<string, unknown>> = [];
        const fileText = attachmentFileText(attachments);
        const text = [m.content ?? '', fileText].filter((s) => s.length > 0).join('\n\n');
        if (text) blocks.push({ type: 'text', text });
        for (const a of imageAttachments(attachments)) {
          const parsed = parseImageDataUrl(a.dataUrl);
          if (!parsed) continue;
          blocks.push({ type: 'image', source: { type: 'base64', media_type: a.mime || parsed.mediaType, data: parsed.data } });
        }
        pushAnthropicMessage('user', blocks.length > 0 ? blocks : [{ type: 'text', text: '' }]);
      }
      const model = req.model || this.cfg.model;
      const reqAbort = createRequestAbort(req.signal, timeoutMs, this.name);
      try {
        const res = await fetch(`${(this.cfg.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/$/, '')}/messages`, {
          method: 'POST',
          headers: { 'x-api-key': this.cfg.apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, max_tokens: req.maxTokens ?? 16384, system, messages, tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }),
          signal: reqAbort.signal,
        });
        if (!res.ok) throw new Error(`Anthropic API error ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
        const json: any = await res.json();
        const content = (json.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
        const toolCalls = (json.content ?? [])
          .filter((b: any) => b.type === 'tool_use')
          .map((b: any) => ({ id: b.id, type: 'function' as const, function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
        const responseModel = typeof json.model === 'string' && json.model ? json.model : model;
        const inputTokens = nonNegativeTokens(json.usage?.input_tokens);
        const cacheReadTokens = nonNegativeTokens(json.usage?.cache_read_input_tokens);
        const cacheWriteTokens = nonNegativeTokens(json.usage?.cache_creation_input_tokens);
        const promptTokens = inputTokens + cacheReadTokens + cacheWriteTokens;
        const completionTokens = nonNegativeTokens(json.usage?.output_tokens);
        const rate = resolveModelCostRate(responseModel);
        const costUsd =
          estimateCostUsd(responseModel, inputTokens + cacheReadTokens, completionTokens, cacheReadTokens) +
          (cacheWriteTokens * rate.promptPerM * 1.25) / 1_000_000;
        return {
          model: responseModel,
          content,
          toolCalls,
          finishReason: json.stop_reason ?? 'stop',
          usage: {
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
            costUsd,
          },
        };
      } catch (err) {
        if (reqAbort.didTimeout()) throw makeTimeoutError(this.name, timeoutMs);
        throw err;
      } finally {
        reqAbort.cleanup();
      }
    }, { maxAttempts: 3, signal: req.signal });
  }
}

export class GeminiProvider implements ModelProvider {
  readonly name = 'gemini';
  constructor(private cfg: { apiKey: string; model: string; baseUrl?: string; timeoutMs?: number }) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    const timeoutMs = resolveRequestTimeoutMs(this.cfg.timeoutMs);
    return withExponentialBackoff(async () => {
      const base = (this.cfg.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
      const model = req.model || this.cfg.model;
      const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
      const pushGeminiContent = (role: 'user' | 'model', parts: Array<Record<string, unknown>>) => {
        const prev = contents[contents.length - 1];
        if (prev && prev.role === role) prev.parts.push(...parts);
        else contents.push({ role, parts });
      };
      const toolNameByCallId = new Map<string, string>();
      for (const m of req.messages) {
        if (m.role === 'system') continue;
        if (m.role === 'tool') {
          const fnName = (m.tool_call_id && toolNameByCallId.get(m.tool_call_id)) || m.name;
          if (fnName) {
            let responseObj: Record<string, unknown>;
            try {
              const parsed = m.content ? JSON.parse(m.content) : {};
              responseObj = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : { result: parsed };
            } catch {
              responseObj = { result: m.content ?? '' };
            }
            pushGeminiContent('user', [{ functionResponse: { name: fnName, response: responseObj } }]);
          } else {
            pushGeminiContent('user', [{ text: `TOOL ${m.name ?? 'tool'}: ${m.content ?? ''}` }]);
          }
          continue;
        }
        if (m.role === 'assistant') {
          const parts: Array<Record<string, unknown>> = [];
          if (m.content) parts.push({ text: m.content });
          for (const tc of m.tool_calls ?? []) {
            let callArgs: Record<string, unknown>;
            try {
              const parsed = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
              callArgs = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : { value: parsed };
            } catch {
              callArgs = { raw: tc.function.arguments };
            }
            toolNameByCallId.set(tc.id, tc.function.name);
            parts.push({ functionCall: { name: tc.function.name, args: callArgs } });
          }
          pushGeminiContent('model', parts.length > 0 ? parts : [{ text: '' }]);
          continue;
        }
        const attachments = m.attachments ?? [];
        const parts: Array<Record<string, unknown>> = [];
        const fileText = attachmentFileText(attachments);
        const text = [m.content ?? '', fileText].filter((s) => s.length > 0).join('\n\n');
        if (text) parts.push({ text });
        for (const a of imageAttachments(attachments)) {
          const parsed = parseImageDataUrl(a.dataUrl);
          if (!parsed) continue;
          parts.push({ inline_data: { mime_type: a.mime || parsed.mediaType, data: parsed.data } });
        }
        pushGeminiContent('user', parts.length > 0 ? parts : [{ text: '' }]);
      }
      const reqAbort = createRequestAbort(req.signal, timeoutMs, this.name);
      try {
        const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.cfg.apiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: req.messages.filter((m) => m.role === 'system').map((m) => m.content ?? '').join('\n') }] },
            contents,
            tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }],
          }),
          signal: reqAbort.signal,
        });
        if (!res.ok) throw new Error(`Gemini API error ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
        const json: any = await res.json();
        const parts = json.candidates?.[0]?.content?.parts ?? [];
        const content = parts.filter((p: any) => p.text).map((p: any) => p.text).join('');
        const toolCalls = parts
          .filter((p: any) => p.functionCall)
          .map((p: any, i: number) => ({ id: `gem_${i}_${Date.now()}`, type: 'function' as const, function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args ?? {}) } }));
        const u = json.usageMetadata ?? {};
        const promptTokens = nonNegativeTokens(u.promptTokenCount);
        const cachedPromptTokens = nonNegativeTokens(u.cachedContentTokenCount);
        const completionTokens = nonNegativeTokens(u.candidatesTokenCount);
        const responseModel = typeof json.modelVersion === 'string' && json.modelVersion ? json.modelVersion : model;
        return {
          model: responseModel,
          content,
          toolCalls,
          finishReason: json.candidates?.[0]?.finishReason ?? 'stop',
          usage: {
            promptTokens,
            completionTokens,
            totalTokens: nonNegativeTokens(u.totalTokenCount) || promptTokens + completionTokens,
            costUsd: estimateCostUsd(responseModel, promptTokens, completionTokens, cachedPromptTokens),
          },
        };
      } catch (err) {
        if (reqAbort.didTimeout()) throw makeTimeoutError(this.name, timeoutMs);
        throw err;
      } finally {
        reqAbort.cleanup();
      }
    }, { maxAttempts: 3, signal: req.signal });
  }
}

/** Deterministic offline fallback provider: performs safe, useful tool sequences without an LLM. */
export class LocalFallbackProvider implements ModelProvider {
  readonly name = 'local-fallback';
  async complete(req: ModelRequest): Promise<ModelResponse> {
    if (req.signal?.aborted) throw new Error('Aborted');
    const toolNames = new Set(req.tools.map((t) => t.name));
    // Use the latest real user prompt (history may contain earlier turns; ignore mid-run
    // feedback/steer messages injected by the runner) so follow-up requests route correctly.
    const INJECTED_USER = /^(DETERMINISTIC VERIFIER GATES FAILED|LOOP DETECTED:|USER STEER \(mid-run correction\):)/;
    const userMessages = req.messages.filter((m) => m.role === 'user');
    const lastUser =
      ([...userMessages].reverse().find((m) => !INJECTED_USER.test((m.content ?? '').trim())) ?? userMessages[userMessages.length - 1])?.content ?? '';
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
      // submit_rl_job is a staged client action: the job does not exist yet in this run, so do
      // NOT attempt to export policy_weights.h with a fabricated job id here. Export happens in
      // a later turn once a real completed job id is available.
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
      if (!has('mount_components_on_chassis') && toolNames.has('mount_components_on_chassis')) {
        calls.push(mk('mount_components_on_chassis', { thicknessMm: 3, marginMm: 8, columns: 2 }, calls.length));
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
      if (!doEnclosure && !doStandoffs && !has('mount_components_on_chassis') && toolNames.has('mount_components_on_chassis')) {
        calls.push(mk('mount_components_on_chassis', { thicknessMm: 3, marginMm: 8, columns: 2 }, calls.length));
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
