// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { catalog } from '../../packages/catalog/src/index';
import { getTemplate, TEMPLATES } from '../../packages/projects/src/index';

const WEB_ROOT = resolve(process.cwd(), 'apps/web');
const DIST_INDEX = resolve(WEB_ROOT, 'dist/index.html');

/** Build a minimal valid binary STL payload (1 triangle, 134 bytes). */
function makeMinimalStlBase64(): string {
  const buf = Buffer.alloc(84 + 50, 0);
  buf.write('breadbox smoke stl', 0, 'ascii');
  buf.writeUInt32LE(1, 80); // triangle count
  // normal (0, 0, 1)
  buf.writeFloatLE(0, 84);
  buf.writeFloatLE(0, 88);
  buf.writeFloatLE(1, 92);
  // v1 (0,0,0), v2 (10,0,0), v3 (0,10,0)
  buf.writeFloatLE(0, 96);
  buf.writeFloatLE(0, 100);
  buf.writeFloatLE(0, 104);
  buf.writeFloatLE(10, 108);
  buf.writeFloatLE(0, 112);
  buf.writeFloatLE(0, 116);
  buf.writeFloatLE(0, 120);
  buf.writeFloatLE(10, 124);
  buf.writeFloatLE(0, 128);
  return buf.toString('base64');
}

const MINIMAL_STL_B64 = makeMinimalStlBase64();
const CATALOG_PARTS = catalog.all();
const TEMPLATE_SUMMARIES = TEMPLATES.map((t) => ({ id: t.id, name: t.meta.name, description: t.meta.description, doc: t }));

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate free port')));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolvePort(port)));
    });
  });
}

async function waitForHttp(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* server still starting */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Preview server did not become ready at ${url} within ${timeoutMs} ms`);
}

async function installApiMocks(page: Page) {
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    // Only intercept backend/API endpoints; let static app assets and WASM through untouched.
    const isApiPath =
      path === '/health' ||
      path === '/catalog' ||
      path === '/templates' ||
      path === '/verify' ||
      path === '/bom' ||
      path === '/compile' ||
      path === '/simulate' ||
      path === '/projects' ||
      path.startsWith('/projects/') ||
      path.startsWith('/cad/') ||
      path.startsWith('/artifacts/') ||
      path.startsWith('/api/');

    if (!isApiPath) return route.continue();

    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/health') return json({ ok: true, status: 'ok', mode: 'smoke-mock' });
    if (path === '/catalog') return json({ version: 'smoke', parts: CATALOG_PARTS });
    if (path === '/templates') return json({ templates: TEMPLATE_SUMMARIES });
    if (path === '/api/auth/me') return json({ user: null, guest: true });
    if (path === '/api/rl/health') return json({ ok: false, status: 'offline' });
    if (path === '/api/rl/jobs') return json({ jobs: [] });
    if (path === '/api/agent/sessions' || path.startsWith('/api/agent/sessions/')) return json({ sessions: [], messages: [] });
    if (path === '/verify') return json({ ok: true, errors: 0, warnings: 0, diagnostics: [] });
    if (path === '/bom') {
      return json({
        ok: true,
        pricing: { source: 'curated' },
        data: {
          items: [
            { partId: 'arduino-uno-r3', name: 'Arduino Uno R3', qty: 1, unitInr: 450, lineInr: 450, vendor: 'curated' },
          ],
          totalInr: 450,
        },
      });
    }
    if (path === '/artifacts/guide') {
      return json({ markdown: '# Smoke Guide', wiringCsv: 'net,from,to\n', bomCsv: 'part,qty\n', steps: [] });
    }
    if (path === '/cad/generate') {
      let kind = 'plate';
      try {
        const parsed = req.postDataJSON();
        if (parsed?.kind) kind = String(parsed.kind);
      } catch {
        /* default */
      }
      return json({
        ok: true,
        kind,
        stlBase64: MINIMAL_STL_B64,
        stepUnavailableReason: 'Exact STEP (B-rep) export is unavailable in this environment (build123d not configured).',
        dfm: {
          watertight: true,
          isVolume: true,
          bodies: 1,
          triangles: 1,
          volumeMm3: 4800,
          overhangAreaPct: 0,
          minWallMm: 2,
          bboxMm: [120, 80, 4],
        },
        diagnostics: [
          {
            code: 'STEP_UNAVAILABLE',
            severity: 'info',
            title: 'STEP unavailable',
            message: 'Exact STEP (B-rep) export is unavailable in this environment (build123d not configured).',
          },
        ],
      });
    }
    if (path === '/compile') {
      return json({
        success: true,
        durationMs: 120,
        cached: false,
        diagnostics: [],
        buildLog: ['Sketch uses 1024 bytes (3%) of program storage space.'],
        memory: { flashUsed: 1024, flashMax: 32256, flashPct: 3, sramUsed: 128, sramMax: 2048, sramPct: 6 },
      });
    }
    if (path === '/api/sim/cloud') {
      return json({ ok: true, durationMs: 42, errors: 0, warnings: 0, diagnostics: [] });
    }
    if (path === '/projects' && method === 'GET') return json({ projects: [] });
    if (path === '/projects' && method === 'POST') {
      let templateId = 'tpl-plant-waterer';
      let name = 'Smoke Test';
      try {
        const parsed = req.postDataJSON();
        if (parsed?.templateId) templateId = String(parsed.templateId);
        if (parsed?.name) name = String(parsed.name);
      } catch {
        /* default */
      }
      const tpl = getTemplate(templateId) ?? getTemplate('tpl-plant-waterer')!;
      const doc = structuredClone(tpl);
      doc.id = `smoke-${templateId}`;
      doc.meta.name = name;
      doc.meta.ownerId = 'local';
      doc.meta.rev = 1;
      doc.meta.updatedAt = new Date().toISOString();
      return json({ project: doc });
    }
    if (path.startsWith('/projects/') && method === 'PUT') {
      let doc: any = null;
      try {
        doc = req.postDataJSON()?.doc ?? null;
      } catch {
        /* ignore */
      }
      if (doc?.meta) {
        doc.meta.rev = (doc.meta.rev ?? 0) + 1;
        doc.meta.updatedAt = new Date().toISOString();
      }
      return json({ project: doc });
    }
    if (path.startsWith('/projects/')) return json({ ok: true });
    return json({ ok: true });
  });
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `${label}: horizontal overflow (${scrollWidth}px > ${innerWidth}px)`).toBeLessThanOrEqual(innerWidth + 1);
}

test.describe('Production smoke pass (built apps/web/dist with mocked API)', () => {
  let server: ChildProcess | null = null;
  let baseUrl = process.env.BREADBOX_URL ?? '';

  test.beforeAll(async () => {
    if (baseUrl) return;
    if (!existsSync(DIST_INDEX)) {
      throw new Error(`Missing built frontend at ${DIST_INDEX}. Run "npm run build:web" first.`);
    }
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    server = spawn(
      process.execPath,
      [resolve(process.cwd(), 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      { cwd: WEB_ROOT, stdio: 'pipe', env: { ...process.env } },
    );
    server.on('error', (err) => {
      throw err;
    });
    await waitForHttp(baseUrl);
  });

  test.afterAll(async () => {
    if (!server) return;
    const proc = server;
    server = null;
    proc.kill('SIGTERM');
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        done();
      }, 3000);
      proc.once('exit', () => {
        clearTimeout(timer);
        done();
      });
    });
  });

  test('Desktop flow: Welcome → Design → Wire → Code → Simulate → Export Kit (STEP honesty)', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installApiMocks(page);

    // 1. Welcome
    await page.goto(baseUrl);
    await page.locator('.starter-card').first().waitFor({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: /Welcome to Breadbox/i })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'desktop welcome');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);

    // 2. Workspace → Design (Scene3D canvas)
    await page.locator('.starter-card', { hasText: 'IoT Smart Plant Waterer' }).first().click();
    await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
    const canvas = page.locator('.scene canvas').first();
    await canvas.waitFor({ timeout: 20_000 });
    const box = await canvas.boundingBox();
    expect(box, 'Scene3D canvas bounding box').toBeTruthy();
    expect(box!.width).toBeGreaterThan(300);
    expect(box!.height).toBeGreaterThan(200);
    await assertNoHorizontalOverflow(page, 'desktop design');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);

    // 3. Wire
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.locator('.w2d-comp').first().waitFor({ timeout: 20_000 });
    await expect(page.locator('.netlist')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'desktop wire');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);

    // 4. Code
    await page.getByRole('tab', { name: /CODE/i }).click();
    await page.locator('.ide-shell').waitFor({ timeout: 20_000 });
    await page.locator('.monaco-editor').waitFor({ timeout: 25_000 });
    await page.locator('.wb-tab', { hasText: 'Debugger' }).click();
    await expect(page.locator('.wb-debugger')).toContainText(/Editor markers only/i);
    await assertNoHorizontalOverflow(page, 'desktop code');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);

    // 5. Simulate
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await page.locator('.sim-layer').waitFor({ timeout: 20_000 });
    await expect(page.getByTestId('sim-engine-popover-btn')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.sim-subswitch button', { hasText: 'Bench Test' })).toBeVisible();
    await page.getByTestId('sim-engine-popover-btn').click();
    await expect(page.locator('.sim-status-popover')).toContainText(/RL Backend/i);
    await expect(page.locator('.sim-status-popover')).toContainText(/Offline/i);
    await page.keyboard.press('Escape');
    await assertNoHorizontalOverflow(page, 'desktop simulate');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);

    // 6. Export Kit (verifies STEP honesty when unavailable)
    await page.locator('.topbar button', { hasText: /Export Kit/i }).click();
    await page.locator('.export-backdrop').waitFor({ timeout: 15_000 });
    await page.locator('.export-tab', { hasText: /STL/i }).click();
    const regenBtn = page.getByRole('button', { name: /Regenerate STLs/i });
    await expect(regenBtn).toBeVisible();
    const dlBtn = page.locator('.stl-card button', { hasText: /Download STL/i }).first();
    if (!(await dlBtn.isEnabled().catch(() => false))) {
      await regenBtn.click();
    }
    await expect(dlBtn).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByTestId('step-unavailable-reason').first()).toContainText(/STEP unavailable/i);
    await expect(page.locator('.stl-card button', { hasText: /Download STEP/i })).toHaveCount(0);
    await page.locator('.export-close').first().click();
    await expect(page.locator('.export-backdrop')).toHaveCount(0);

    expect(pageErrors, `pageerrors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    await ctx.close();
  });

  test('Mobile 390×844 layout: Welcome → Workspace tabs → Export Kit with zero overflow or errors', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installApiMocks(page);

    await page.goto(baseUrl);
    await page.locator('.mw-template').first().waitFor({ timeout: 20_000 });
    await assertNoHorizontalOverflow(page, 'mobile welcome');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);

    await page.locator('.mw-template', { hasText: /Smart Plant Care/i }).first().click();
    await page.locator('.m-app').waitFor({ timeout: 20_000 });
    await page.locator('.m-stage canvas').first().waitFor({ timeout: 20_000 });
    await assertNoHorizontalOverflow(page, 'mobile design');

    for (const label of ['Wire', 'Code', 'Simulate', 'Design']) {
      await page.locator('.m-mode-btn', { hasText: label }).click();
      await page.waitForTimeout(350);
      await assertNoHorizontalOverflow(page, `mobile ${label.toLowerCase()}`);
      await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    }

    await page.locator('.m-nav-btn', { hasText: /Export Kit/i }).click();
    await page.locator('.export-backdrop').waitFor({ timeout: 15_000 });
    await assertNoHorizontalOverflow(page, 'mobile export kit');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    await page.locator('.export-close').first().click();

    expect(pageErrors, `pageerrors: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    await ctx.close();
  });
});
