// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@breadbox/catalog';
import { TOOL_BY_NAME } from '../src/tools.js';
import { scopedToolsForSkills } from '../src/skills.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('research_web tool', () => {
  it('is always available to scoped skills', () => {
    expect(scopedToolsForSkills(['cad-engineer']).has('research_web')).toBe(true);
    expect(scopedToolsForSkills([]).has('research_web')).toBe(true);
  });

  it('searches the web and parses DuckDuckGo results into title/url/snippet', async () => {
    const html = `
      <div class="result">
        <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fmg996r%3Fa%3D1&amp;rut=x">MG996R Datasheet</a>
        <a class="result__snippet" href="#">Stall current 2.5 A at 6 V, 11 kg·cm torque.</a>
      </div>`;
    const fetchMock = vi.fn(async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }));
    vi.stubGlobal('fetch', fetchMock);
    const res: any = await TOOL_BY_NAME.research_web.handler({} as any, { query: 'MG996R stall current', maxResults: 3 });
    expect(res.ok).toBe(true);
    expect(res.data.results).toEqual([
      { title: 'MG996R Datasheet', url: 'https://example.com/mg996r?a=1', snippet: 'Stall current 2.5 A at 6 V, 11 kg·cm torque.' },
    ]);
    expect(String(fetchMock.mock.calls[0][0])).toContain('html.duckduckgo.com/html/?q=MG996R%20stall%20current');
  });

  it('reads a page and strips scripts/markup into readable text', async () => {
    const html = '<html><head><title>HC-SR04 Notes</title><script>alert(1)</script></head><body><h1>Sensor</h1><p>Uses 5V &amp; 15mA.</p></body></html>';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })));
    const res: any = await TOOL_BY_NAME.research_web.handler({} as any, { url: 'https://example.com/hcsr04' });
    expect(res.ok).toBe(true);
    expect(res.data.title).toBe('HC-SR04 Notes');
    expect(res.data.text).toContain('Uses 5V & 15mA.');
    expect(res.data.text).not.toContain('alert(1)');
  });

  it('rejects private/local URLs without fetching (SSRF guard)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res: any = await TOOL_BY_NAME.research_web.handler({} as any, { url: 'http://127.0.0.1:4311/health' });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('ERR_RESEARCH_FETCH');
    expect(res.error).toMatch(/private\/local/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('set_sim_environment tool', () => {
  it('records normalized sensor readings in simConfig.environment and stages a client action', async () => {
    const ctx: any = {
      mode: 'cobuild',
      catalog,
      shadow: {
        doc: { components: { soil1: { partId: 'soil-moisture-sensor' }, ldr1: { partId: 'ldr-module' } } },
        simConfig: { arena: {} },
      },
    };
    const res: any = await TOOL_BY_NAME.set_sim_environment.handler(ctx, { values: { soil1: 0.15, ldr1: 1.4 } });
    expect(res.ok).toBe(true);
    expect(ctx.shadow.simConfig.environment).toEqual({ soil1: 0.15, ldr1: 1 });
    expect(res.data.clientAction).toEqual({ type: 'set_sim_environment', params: { values: { soil1: 0.15, ldr1: 1 }, reset: false } });
    // reset clears previous overrides before applying new values
    const res2: any = await TOOL_BY_NAME.set_sim_environment.handler(ctx, { reset: true, values: { soil1: 0.9 } });
    expect(res2.ok).toBe(true);
    expect(ctx.shadow.simConfig.environment).toEqual({ soil1: 0.9 });
  });
});
