#!/usr/bin/env tsx
/**
 * Breadbox MCP server (stdio transport, newline-delimited JSON-RPC 2.0).
 *
 * Exposes the same typed tool surface as the web UI and the Fireworks agent to external
 * MCP clients (Claude Code, Codex, Cursor, ...).
 *
 * Usage:
 *   npx tsx cloud/mcp-server/src/server.ts --template line-follower [--save project.json]
 *   npx tsx cloud/mcp-server/src/server.ts --project project.json
 */
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { catalog } from '@breadbox/catalog';
import { TEMPLATES } from '@breadbox/projects';
import { validateProjectDoc, type ProjectDoc } from '@breadbox/schema';
import { TOOLS, TOOL_MAP } from '@breadbox/tool-registry';
import { handleRpc } from './rpc.js';
import { writeFileAtomic } from './io.js';

const args = process.argv.slice(2);
const getArg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

function loadInitialDoc(): ProjectDoc {
  const projectPath = getArg('project');
  if (projectPath) return JSON.parse(readFileSync(projectPath, 'utf8')) as ProjectDoc;
  const templateId = getArg('template') ?? 'line-follower';
  const tpl = TEMPLATES.find((t) => t.id === templateId || t.id === `tpl-${templateId}`);
  if (!tpl) throw new Error(`Unknown template "${templateId}". Available: ${TEMPLATES.map((t) => t.id).join(', ')}`);
  return structuredClone(tpl);
}

const savePath = getArg('save');
const state = { doc: loadInitialDoc(), catalog };

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg: any;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
    return;
  }
  const response = await handleRpc(msg, state, {
    onMutate: () => {
      if (!savePath) return;
      const check = validateProjectDoc(state.doc, catalog.get);
      if (check.ok) writeFileAtomic(savePath, JSON.stringify(state.doc, null, 2));
    },
    tools: TOOLS,
    toolMap: TOOL_MAP,
  });
  if (response) process.stdout.write(JSON.stringify(response) + '\n');
});

rl.on('close', () => process.exit(0));
