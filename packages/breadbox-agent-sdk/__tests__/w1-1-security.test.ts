// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import { TOOL_BY_NAME, type ToolContext } from '../src/index.js';
import { normalizeSkillUrl } from '../src/skillRegistry.js';
import { safeFetchText } from '../src/tools.js';

const PUBLIC_LOOKUP = async () => [{ address: '93.184.216.34', family: 4 }];

function makeCtx(user?: ToolContext['user']): ToolContext {
  const doc = structuredClone(getTemplate('tpl-plant-waterer')!);
  doc.firmware.files = { 'src/main.cpp': 'void setup() {}\nvoid loop() {}\n', 'src/data.txt': `${'a'.repeat(10_000)}!` };
  return {
    shadow: { doc, simConfig: {}, cadSolids: [], rlJobs: [] },
    original: { doc: structuredClone(doc), simConfig: {}, cadSolids: [], rlJobs: [] },
    catalog,
    mode: 'autopilot',
    user,
    plan: [],
    skills: [],
    steerQueue: [],
  };
}

const previousExternal = process.env.AGENT_ALLOW_EXTERNAL_TOOLS;

beforeEach(() => {
  delete process.env.AGENT_ALLOW_EXTERNAL_TOOLS;
});

afterEach(() => {
  if (previousExternal === undefined) delete process.env.AGENT_ALLOW_EXTERNAL_TOOLS;
  else process.env.AGENT_ALLOW_EXTERNAL_TOOLS = previousExternal;
  vi.restoreAllMocks();
});

describe('W1-1 host execution lockdown', () => {
  it('requires explicit opt-in and a verified user for every host execution path', async () => {
    const verified = makeCtx({ id: 'u1', email: 'u@example.com', verifiedEmail: true });
    for (const args of [
      { tool: 'check_toolchains' },
      { tool: 'python_calc', code: 'print(1)' },
      { tool: 'arduino_cli', subcommand: 'version' },
    ]) {
      const result = await TOOL_BY_NAME.run_external_tool.handler(verified, args);
      expect(result.ok).toBe(false);
      expect(result.errorCode).toBe('ERR_EXTERNAL_DISABLED');
    }
    const installDisabled = await TOOL_BY_NAME.library_install.handler(verified, { library: 'Servo', installNow: true });
    expect(installDisabled.errorCode).toBe('ERR_EXTERNAL_DISABLED');
    expect(verified.shadow.doc.firmware.libraries ?? []).not.toContain('Servo');

    process.env.AGENT_ALLOW_EXTERNAL_TOOLS = 'true';
    for (const user of [undefined, { id: 'guest', email: null, verifiedEmail: false }]) {
      const ctx = makeCtx(user);
      const result = await TOOL_BY_NAME.run_external_tool.handler(ctx, { tool: 'python_calc', code: 'print(1)' });
      expect(result.errorCode).toBe('EMAIL_VERIFIED_REQUIRED');
      const installGuest = await TOOL_BY_NAME.library_install.handler(ctx, { library: 'Servo', installNow: true });
      expect(installGuest.errorCode).toBe('EMAIL_VERIFIED_REQUIRED');
      expect(ctx.shadow.doc.firmware.libraries ?? []).not.toContain('Servo');
    }
  });

  it('preserves manifest-only library changes without host execution', async () => {
    const guest = makeCtx({ id: 'guest', email: null, verifiedEmail: false });
    const result = await TOOL_BY_NAME.library_install.handler(guest, { library: 'Servo' });
    expect(result.ok).toBe(true);
    expect(guest.shadow.doc.firmware.libraries).toContain('Servo');
  });
});

describe('W1-1 VFS safety', () => {
  it('validates paths and prefixes in every VFS tool, including reads', async () => {
    const ctx = makeCtx();
    const badPath = '../outside.ino';
    for (const [name, args] of [
      ['vfs_read', { path: badPath }],
      ['vfs_patch', { path: badPath, find: 'setup', replace: 'loop' }],
      ['vfs_delete', { path: badPath }],
      ['format_code', { path: badPath }],
      ['vfs_write', { path: badPath, content: 'bad' }],
      ['vfs_list', { prefix: badPath }],
      ['vfs_grep', { pattern: 'setup', pathPrefix: badPath }],
    ] as const) {
      const result = await TOOL_BY_NAME[name].handler(ctx, args as any);
      expect(result.ok, name).toBe(false);
      expect(result.errorCode, name).toBe('ERR_INVALID_ARGS');
    }
    expect(ctx.shadow.doc.firmware.files[badPath]).toBeUndefined();
    expect(ctx.shadow.doc.firmware.files['src/main.cpp']).toContain('void setup()');
  });

  it('runs benign grep and terminates catastrophic backtracking', async () => {
    const ctx = makeCtx();
    const benign = await TOOL_BY_NAME.vfs_grep.handler(ctx, { pattern: 'void (setup|loop)', pathPrefix: 'src/' });
    expect(benign.ok).toBe(true);
    expect((benign.data as any).matches).toHaveLength(2);

    const hostile = await TOOL_BY_NAME.vfs_grep.handler(ctx, { pattern: '^(a+)+$', pathPrefix: 'src/data.txt' });
    expect(hostile.ok).toBe(false);
    expect(hostile.errorCode).toBe('ERR_REGEX_TIMEOUT');
  }, 5_000);
});

describe('W1-1 outbound request safety', () => {
  it('blocks CGNAT, localhost subdomains, private IPv6 and IPv4-mapped IPv6', () => {
    for (const url of [
      'https://100.64.0.1/skill.md',
      'https://foo.localhost/skill.md',
      'https://[fd00::1]/skill.md',
      'https://[fe80::1]/skill.md',
      'https://[::ffff:127.0.0.1]/skill.md',
      'https://[::ffff:7f00:1]/skill.md',
    ]) {
      expect(() => normalizeSkillUrl(url), url).toThrow(/private|local/i);
    }
  });

  it('revalidates redirect targets and DNS results on every hop', async () => {
    const redirectFetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }));
    const redirected = await safeFetchText('https://public.example/start', 1_000, redirectFetch as any, undefined, PUBLIC_LOOKUP);
    expect(redirected.ok).toBe(false);
    expect(redirected.ok ? '' : redirected.error).toMatch(/private|local/i);
    expect(redirectFetch).toHaveBeenCalledTimes(1);

    const dnsFetch = vi.fn(async () => new Response('should not be read'));
    const rebound = await safeFetchText('https://rebind.example/', 1_000, dnsFetch as any, undefined, async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.8', family: 4 },
    ]);
    expect(rebound.ok).toBe(false);
    expect(rebound.ok ? '' : rebound.error).toMatch(/resolves to a private/i);
    expect(dnsFetch).not.toHaveBeenCalled();

    const hopFetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://second.example/final' } }));
    const reboundOnRedirect = await safeFetchText('https://first.example/start', 1_000, hopFetch as any, undefined, async (hostname) => [
      { address: hostname === 'first.example' ? '93.184.216.34' : '127.0.0.1', family: 4 },
    ]);
    expect(reboundOnRedirect.ok).toBe(false);
    expect(reboundOnRedirect.ok ? '' : reboundOnRedirect.error).toMatch(/resolves to a private/i);
    expect(hopFetch).toHaveBeenCalledTimes(1);
  });

  it('bounds streamed responses instead of buffering an unlimited body', async () => {
    let cancelled = false;
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 2) return;
        sent++;
        controller.enqueue(new Uint8Array(400_000));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchImpl = vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/plain' } }));
    const result = await safeFetchText('https://public.example/large', 1_000, fetchImpl as any, undefined, PUBLIC_LOOKUP);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.error).toMatch(/exceeds|too large/i);
    expect(cancelled).toBe(true);
  });

  it('still reads a normal public text response', async () => {
    const fetchImpl = vi.fn(async () => new Response('public documentation', { status: 200, headers: { 'content-type': 'text/plain' } }));
    const result = await safeFetchText('https://public.example/doc', 1_000, fetchImpl as any, undefined, PUBLIC_LOOKUP);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toBe('public documentation');
  });
});
