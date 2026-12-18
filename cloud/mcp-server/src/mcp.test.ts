import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

function startServer(args: string[]) {
  const serverPath = resolve(import.meta.dirname, 'server.ts');
  const child = spawn('npx', ['tsx', serverPath, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = createInterface({ input: child.stdout });
  const pending: Array<(line: string) => void> = [];
  const received: string[] = [];
  rl.on('line', (line) => {
    received.push(line);
    const waiter = pending.shift();
    if (waiter) waiter(line);
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += String(d)));
  const request = (msg: unknown): Promise<any> =>
    new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout; stderr=${stderr}`)), 8000);
      pending.push((line) => {
        clearTimeout(timer);
        resolvePromise(JSON.parse(line));
      });
      child.stdin.write(JSON.stringify(msg) + '\n');
    });
  return { child, request, stderr: () => stderr };
}

describe('Breadbox MCP server (stdio JSON-RPC)', () => {
  it('initializes, lists the 15 tools and executes tools against a project', async () => {
    const srv = startServer(['--template', 'line-follower']);
    try {
      const init = await srv.request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
      expect(init.result.serverInfo).toEqual({ name: 'breadbox', version: '0.1.0' });
      expect(init.result.capabilities.tools).toBeTruthy();

      // notification → no response expected; next request still works
      srv.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

      const list = await srv.request({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const names = list.result.tools.map((t: any) => t.name);
      expect(names.length).toBe(15);
      expect(names).toContain('connect_pins');
      expect(names).toContain('run_simulation');
      expect(list.result.tools.find((t: any) => t.name === 'place_component').inputSchema.type).toBe('object');

      const summary = await srv.request({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_scene_summary', arguments: {} } });
      const summaryPayload = JSON.parse(summary.result.content[0].text);
      expect(summaryPayload.ok).toBe(true);
      expect(summaryPayload.data.components.length).toBe(9);
      expect(summary.result.isError).toBe(false);

      const erc = await srv.request({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'run_erc', arguments: {} } });
      const ercPayload = JSON.parse(erc.result.content[0].text);
      expect(ercPayload.data.errors).toBe(0);
      expect(ercPayload.data.warnings).toBe(0);

      // Mutating tool through MCP: place a component
      const place = await srv.request({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'place_component', arguments: { partId: 'led-5mm', position: [120, 0, 0] } } });
      expect(JSON.parse(place.result.content[0].text).ok).toBe(true);
      const summary2 = await srv.request({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_scene_summary', arguments: {} } });
      expect(JSON.parse(summary2.result.content[0].text).data.components.length).toBe(10);

      // Unknown tool → JSON-RPC error
      const bad = await srv.request({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'nope', arguments: {} } });
      expect(bad.error.code).toBe(-32602);
    } finally {
      srv.child.kill();
    }
  }, 20_000);
});
