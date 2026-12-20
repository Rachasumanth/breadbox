import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { writeFileAtomic } from './io.js';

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
  const rawRequest = (raw: string): Promise<any> =>
    new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout; stderr=${stderr}`)), 8000);
      pending.push((line) => {
        clearTimeout(timer);
        resolvePromise(JSON.parse(line));
      });
      child.stdin.write(raw + '\n');
    });
  const request = (msg: unknown) => rawRequest(JSON.stringify(msg));
  return { child, request, rawRequest, stderr: () => stderr };
}

const waitForFile = async (path: string) => {
  for (let i = 0; i < 100; i++) {
    try {
      return readFileSync(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
  }
  throw new Error(`Timed out waiting for ${path}`);
};

describe('Breadbox MCP server (stdio JSON-RPC)', () => {
  it('initializes, lists the 22 tools, executes tools and atomically saves mutations', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'breadbox-mcp-save-'));
    const savePath = join(tempDir, 'project.json');
    const srv = startServer(['--template', 'line-follower', '--save', savePath]);
    try {
      const init = await srv.request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
      expect(init.result.serverInfo).toEqual({ name: 'breadbox', version: '0.1.0' });
      expect(init.result.capabilities.tools).toBeTruthy();

      // notification → no response expected; next request still works
      srv.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

      const list = await srv.request({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const names = list.result.tools.map((t: any) => t.name);
      expect(names.length).toBe(22);
      expect(names).toContain('connect_pins');
      expect(names).toContain('run_simulation');
      expect(names).toContain('run_fmea');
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
      const placePayload = JSON.parse(place.result.content[0].text);
      expect(placePayload.ok).toBe(true);
      const summary2 = await srv.request({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_scene_summary', arguments: {} } });
      expect(JSON.parse(summary2.result.content[0].text).data.components.length).toBe(10);

      const saved = JSON.parse(await waitForFile(savePath));
      expect(saved.components[placePayload.data.componentId].partId).toBe('led-5mm');
      expect(readdirSync(tempDir)).toEqual(['project.json']);

      // Unknown tool → JSON-RPC error
      const bad = await srv.request({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'nope', arguments: {} } });
      expect(bad.error.code).toBe(-32602);

      // Invalid / malformed tool arguments are rejected cleanly with -32602 (never crash or mutate)
      const invalidArgCases: Array<[number, string, unknown]> = [
        [8, 'place_component', { partId: 'led-5mm' }], // missing required position
        [9, 'place_component', { partId: 'led-5mm', position: [1, 2] }], // wrong tuple length
        [10, 'place_component', { partId: 'led-5mm', position: [1, 2, 3], bogusKey: true }], // additionalProperties: false
        [11, 'place_component', 'not-an-object'], // non-object arguments
        [12, 'place_component', null], // null arguments
        [13, 'list_catalog', { category: 'unknown-cat' }], // invalid enum
        [14, 'run_simulation', { durationMs: 99999 }], // exceeds maximum
        [15, 'run_simulation', { inputs: [{ atMs: 0, componentId: 'b1', pinId: 'S', value: 2 }] }], // invalid enum
        [16, 'write_firmware', { files: {} }], // minProperties: 1
      ];
      for (const [id, name, args] of invalidArgCases) {
        const res = await srv.request({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
        expect(res.error?.code, `tool=${name} args=${JSON.stringify(args)}`).toBe(-32602);
        expect(res.error?.message).toContain(`Invalid arguments for "${name}"`);
        expect(res.result).toBeUndefined();
      }

      // Raw JSON containing __proto__ key is rejected by strict validation
      const protoRes = await srv.rawRequest(
        '{"jsonrpc":"2.0","id":17,"method":"tools/call","params":{"name":"place_component","arguments":{"partId":"led-5mm","position":[0,0,0],"__proto__":{"polluted":true}}}}',
      );
      expect(protoRes.error?.code).toBe(-32602);
      expect(protoRes.error?.message).toContain('forbidden key');

      // Server remains healthy after invalid argument rejections
      const summary3 = await srv.request({ jsonrpc: '2.0', id: 18, method: 'tools/call', params: { name: 'get_scene_summary', arguments: {} } });
      expect(JSON.parse(summary3.result.content[0].text).data.components.length).toBe(10);
    } finally {
      srv.child.kill();
      rmSync(tempDir, { recursive: true, force: true });
    }
  }, 20_000);

  it('returns -32700 for malformed JSON and rejects missing or invalid params.name', async () => {
    const srv = startServer(['--template', 'line-follower']);
    try {
      const parseError = await srv.rawRequest('{"jsonrpc":"2.0",');
      expect(parseError).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });

      for (const [id, params] of [
        [1, null],
        [2, {}],
        [3, { name: null }],
        [4, { name: '' }],
        [5, { name: '   ' }],
        [6, { name: 42 }],
      ] as const) {
        const response = await srv.request({ jsonrpc: '2.0', id, method: 'tools/call', params });
        expect(response.error.code, `params=${JSON.stringify(params)}`).toBe(-32602);
        expect(response.error.message).toContain('name');
        expect(response.result).toBeUndefined();
      }

      // Object-prototype properties are not callable tools.
      for (const [id, name] of [[7, '__proto__'], [8, 'constructor']] as const) {
        const response = await srv.request({ jsonrpc: '2.0', id, method: 'tools/call', params: { name } });
        expect(response.error).toEqual({ code: -32602, message: `Unknown tool "${name}"` });
        expect(response.result).toBeUndefined();
      }

      // A parse error or invalid call must not poison subsequent requests.
      const pong = await srv.request({ jsonrpc: '2.0', id: 9, method: 'ping' });
      expect(pong).toEqual({ jsonrpc: '2.0', id: 9, result: {} });
    } finally {
      srv.child.kill();
    }
  }, 20_000);
});

describe('MCP atomic persistence', () => {
  it('replaces the destination and leaves no temporary files', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'breadbox-mcp-atomic-'));
    const destination = join(tempDir, 'project.json');
    try {
      writeFileSync(destination, 'old contents', 'utf8');
      writeFileAtomic(destination, '{"complete":true}\n');
      expect(readFileSync(destination, 'utf8')).toBe('{"complete":true}\n');
      expect(readdirSync(tempDir)).toEqual(['project.json']);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
