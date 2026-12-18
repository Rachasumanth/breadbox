import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Load the repo-root .env into process.env (no-op if missing or already loaded). */
export function loadEnv(startDir?: string): void {
  const candidates = [
    startDir ? resolve(startDir, '.env') : undefined,
    resolve(import.meta.dirname, '../../../.env'),
    resolve(process.cwd(), '.env'),
  ].filter(Boolean) as string[];
  for (const file of candidates) {
    if (existsSync(file) && typeof (process as any).loadEnvFile === 'function') {
      try {
        (process as any).loadEnvFile(file);
        return;
      } catch {
        /* ignore */
      }
    }
  }
}

export interface FireworksConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  modelFrontier: string;
  projectId?: string;
}

export function loadFireworksConfig(env: NodeJS.ProcessEnv = process.env): FireworksConfig {
  const apiKey = env.FIREWORKS_API_KEY;
  if (!apiKey) throw new Error('FIREWORKS_API_KEY is not set (see .env.example)');
  return {
    apiKey,
    baseUrl: (env.FIREWORKS_BASE_URL ?? 'https://api.fireworks.ai/inference/v1').replace(/\/$/, ''),
    model: env.FIREWORKS_MODEL ?? 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
    modelFrontier: env.FIREWORKS_MODEL_FRONTIER ?? 'auto',
    projectId: env.FIREWORKS_PROJECT_ID,
  };
}

export interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd?: number;
}

export interface ChatResponse {
  model: string;
  content: string;
  toolCalls: ChatToolCall[];
  finishReason: string;
  usage: ChatUsage;
}

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  tools?: Array<{ type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
  temperature?: number;
  maxTokens?: number;
  toolChoice?: 'auto' | 'none';
}

export async function chatCompletion(config: FireworksConfig, req: ChatRequest): Promise<ChatResponse> {
  const body: Record<string, unknown> = {
    model: req.model ?? config.model,
    messages: req.messages,
    temperature: req.temperature ?? 0.1,
    max_tokens: req.maxTokens ?? 4096,
  };
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools;
    body.tool_choice = req.toolChoice ?? 'auto';
  }
  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      'X-Title': 'Breadbox',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Fireworks API error ${res.status}: ${text.slice(0, 500)}`);
  }
  const json: any = await res.json();
  const choice = json.choices?.[0];
  const msg = choice?.message ?? {};
  return {
    model: json.model ?? req.model ?? config.model,
    content: typeof msg.content === 'string' ? msg.content : '',
    toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
    finishReason: choice?.finish_reason ?? 'stop',
    usage: {
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
      totalTokens: json.usage?.total_tokens ?? 0,
      costUsd: typeof json.usage?.cost === 'number' ? json.usage.cost : undefined,
    },
  };
}
