// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Minimal live check of the built-in agent providers. Credentials come from the
 * caller's environment; this script never prints them or writes them to disk.
 * Run with provider env vars loaded and `npx tsx scripts/agent-provider-smoke.ts`.
 */
import { resolveAgentProvider } from '../backend/agent-runtime/src/index.js';
import { createArenaProviders } from '../packages/breadbox-agent-sdk/src/providers.js';
import type { ModelProvider } from '../packages/breadbox-agent-sdk/src/types.js';

async function check(name: string, provider: ModelProvider): Promise<void> {
  const result = await provider.complete({
    model: provider.resolveModel?.('fast') ?? name,
    messages: [{ role: 'user', content: 'Reply with exactly BREADBOX_PROVIDER_OK.' }],
    tools: [],
    maxTokens: 64,
    temperature: 0,
  });
  const response = result.content.trim() || (result.reasoning ? '[reasoning returned]' : '');
  if (!response && result.toolCalls.length === 0) {
    throw new Error(`${name} returned HTTP success but no content, reasoning, or tool call`);
  }
  console.log(JSON.stringify({ provider: name, model: result.model, ok: true, response: response.slice(0, 100) }));
}

const mode = process.env.AGENT_PROVIDER ?? 'auto';
await check(mode, resolveAgentProvider(process.env));
for (const [index, provider] of createArenaProviders(process.env).entries()) {
  await check(`arena-key-${index + 1}`, provider);
}
