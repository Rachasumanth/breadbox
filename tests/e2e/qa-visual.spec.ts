import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(process.cwd(), 'test-results/qa-screenshots');
mkdirSync(OUT, { recursive: true });

function uniq(prefix: string): string {
  return `${prefix}${Date.now()}${Math.floor(Math.random() * 900 + 100)}@example.com`;
}

async function openTemplate(page: Page, name: string) {
  await page.goto('/');
  await page.locator('.starter-card').first().waitFor({ timeout: 20_000 });
  await page.locator('.starter-card', { hasText: name }).first().click();
  await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
  await page.waitForTimeout(1100);
}

async function openBlank(page: Page) {
  await page.goto('/');
  await page.locator('.starter-card.is-blank').waitFor({ timeout: 20_000 });
  await page.locator('.starter-card.is-blank').click();
  await page.waitForTimeout(900);
}

async function addPart(page: Page, name: string) {
  const partsTab = page.getByRole('button', { name: 'Parts', exact: true });
  if (await partsTab.count()) await partsTab.first().click();
  const search = page.locator('input[aria-label="Search components"]');
  await search.fill(name);
  await page.waitForTimeout(160);
  await page.locator('.part-tile').first().click();
  await page.waitForTimeout(300);
  await search.fill('');
}

async function openOutliner(page: Page) {
  await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
  await page.waitForTimeout(200);
}

async function selectOutliner(page: Page, text: RegExp) {
  await openOutliner(page);
  await page.locator('.outliner-row', { hasText: text }).first().click();
  await page.waitForTimeout(220);
}

function validateStl(file: string) {
  const buf = readFileSync(file);
  expect(buf.length).toBeGreaterThan(84);
  const tris = buf.readUInt32LE(80);
  const edges = new Map<string, number>();
  let finite = true;
  for (let t = 0; t < tris; t++) {
    const off = 84 + t * 50;
    const keys: string[] = [];
    for (let i = 0; i < 3; i++) {
      const v = [buf.readFloatLE(off + 12 + i * 12), buf.readFloatLE(off + 16 + i * 12), buf.readFloatLE(off + 20 + i * 12)];
      if (!v.every(Number.isFinite)) finite = false;
      keys.push(v.map((n) => n.toFixed(4)).join(','));
    }
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const key = keys[a] < keys[b] ? `${keys[a]}|${keys[b]}` : `${keys[b]}|${keys[a]}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let boundary = 0;
  let nonManifold = 0;
  for (const c of edges.values()) {
    if (c === 1) boundary++;
    else if (c !== 2) nonManifold++;
  }
  return { tris, finite, boundary, nonManifold, watertight: finite && boundary === 0 && nonManifold === 0 };
}

async function completeEmailAuth(page: Page, email: string) {
  await page.locator('input[aria-label="Email address"]').waitFor({ timeout: 10_000 });
  await page.locator('input[aria-label="Email address"]').fill(email);
  await page.locator('.auth-card button', { hasText: /Send 6-digit code/i }).click();
  await page.locator('[data-testid="dev-otp"]').waitFor({ timeout: 10_000 });
  const code = await page.locator('[data-testid="dev-otp"]').innerText();
  await page.locator('input[aria-label="6-digit verification code"]').fill(code);
  await page.locator('.auth-card button', { hasText: /Verify & continue/i }).click();
}

test.describe('QA — exhaustive desktop controls & visual capture', () => {
  test('DESIGN: 1:1 scale lineup, layers, measure, CAD & watertight export', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    for (const name of ['Arduino Uno', 'Raspberry Pi Pico', 'ESP32', 'SG90', 'TT Yellow Gear']) await addPart(page, name);
    await page.mouse.click(1040, 760);
    await page.waitForTimeout(200);
    await page.locator('.design-toolbar button', { hasText: /Frame/i }).click();
    await page.waitForTimeout(700);
    await selectOutliner(page, /Arduino Uno/i);
    const unoText = await page.locator('.inspector').innerText();
    expect(unoText).toContain('68.6 × 53.4 × 15.0 mm');
    expect(unoText).toContain('4 × Ø3.2 mm');
    await selectOutliner(page, /Raspberry Pi Pico/i);
    expect(await page.locator('.inspector').innerText()).toContain('51.0 × 21.0 × 12.5 mm');
    await page.mouse.click(1040, 760);
    await page.waitForTimeout(250);
    // Canvas has non-zero size and non-trivial screenshot content.
    const canvas = page.locator('.scene canvas').first();
    const box = (await canvas.boundingBox())!;
    expect(box.width).toBeGreaterThan(300);
    expect(box.height).toBeGreaterThan(200);
    const shot1 = await page.screenshot({ path: resolve(OUT, '01-design-scale-lineup.png') });
    expect(shot1.length).toBeGreaterThan(25_000);

    // Baseplate + layers + measure
    await page.locator('.design-toolbar button', { hasText: /Baseplate/i }).click();
    await page.waitForTimeout(1700);
    await page.locator('.layers-card').getByText('X-Ray Chassis').click();
    await page.locator('.layers-card').getByText('Sensor Cones').click();
    await page.locator('.viewcube-btns button', { hasText: /^Iso$/ }).click();
    await page.waitForTimeout(600);
    await page.locator('.tool-btn', { hasText: /Measure/i }).click();
    const mbox = (await page.locator('.scene canvas').first().boundingBox())!;
    await page.mouse.click(mbox.x + mbox.width * 0.4, mbox.y + mbox.height * 0.55);
    await page.mouse.click(mbox.x + mbox.width * 0.6, mbox.y + mbox.height * 0.62);
    await page.waitForTimeout(400);
    await expect(page.getByTestId('measure-readout')).toContainText('mm');
    await page.locator('.tool-btn', { hasText: /Select/i }).click();
    await page.screenshot({ path: resolve(OUT, '02-design-layers-measure.png') });

    // Export STL & 3MF and verify watertight manifold topology
    await page.locator('.topbar button', { hasText: /Export Kit/i }).click();
    await page.waitForTimeout(1000);
    await page.locator('.export-tab', { hasText: /STL/i }).click();
    await page.waitForTimeout(2500);
    const dl = page.locator('.stl-card button', { hasText: /Download STL/i }).first();
    await expect(dl).toBeEnabled({ timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent('download'), dl.click()]);
    const stlPath = resolve(OUT, 'qa-exported.stl');
    await download.saveAs(stlPath);
    const check = validateStl(stlPath);
    expect(check.tris).toBeGreaterThan(100);
    expect(check.watertight).toBe(true);
    const mfBtn = page.locator('.stl-card button', { hasText: /3MF/ }).first();
    const [mfDownload] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), mfBtn.click()]);
    const mfPath = resolve(OUT, 'qa-exported.3mf');
    await mfDownload.saveAs(mfPath);
    expect(readFileSync(mfPath).subarray(0, 2).toString()).toBe('PK');
    // STEP export must either provide a real STEP download button or state why it is unavailable.
    const firstCard = page.locator('.stl-card').first();
    const hasStepLink = await firstCard.getByRole('button', { name: /Download STEP/i }).count();
    const hasStepReason = await firstCard.getByTestId('step-unavailable-reason').count();
    expect(hasStepLink + hasStepReason).toBeGreaterThan(0);
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    writeFileSync(resolve(OUT, 'qa-stl-validation.json'), JSON.stringify({ stl: check, stlBytes: readFileSync(stlPath).length }, null, 2));
    expect(errors).toEqual([]);
  });

  test('WIRE: flat 2D unstacking, colors, routing, footprint drag isolation and 2D↔3D sync', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'HC-SR04');
    // Stack both parts at the same 3D XY in DESIGN.
    await selectOutliner(page, /HC-SR04/i);
    await page.locator('input[aria-label="X position in millimetres"]').fill('0');
    await page.locator('input[aria-label="X position in millimetres"]').press('Tab');
    await page.locator('input[aria-label="Y position in millimetres"]').fill('0');
    await page.locator('input[aria-label="Y position in millimetres"]').press('Tab');
    await page.waitForTimeout(350);
    const before3D = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.outliner-row')];
      return rows.length;
    });
    expect(before3D).toBeGreaterThanOrEqual(2);
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(900);
    // 2D footprints must unstack cleanly side-by-side (no overlapping boxes).
    const boxes = await page.locator('.w2d-comp').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { id: e.getAttribute('data-component-id'), x: r.x, y: r.y, w: r.width, h: r.height };
      }),
    );
    expect(boxes.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const ox = Math.min(boxes[i].x + boxes[i].w, boxes[j].x + boxes[j].w) - Math.max(boxes[i].x, boxes[j].x);
        const oy = Math.min(boxes[i].y + boxes[i].h, boxes[j].y + boxes[j].h) - Math.max(boxes[i].y, boxes[j].y);
        expect(Math.min(ox, oy)).toBeLessThanOrEqual(2);
      }
    }
    // Drag the HC-SR04 footprint in 2D and assert transform3D is untouched.
    const sonarId = boxes.find((b) => (b.id ?? '').startsWith('hc'))?.id ?? boxes[1].id;
    const unoId = boxes.find((b) => (b.id ?? '').startsWith('arduino'))?.id ?? boxes[0].id;
    await page.locator('.tool-btn', { hasText: /Move/i }).click();
    await page.waitForTimeout(200);
    const comp = page.locator(`.w2d-comp[data-component-id="${sonarId}"]`);
    const cb = (await comp.boundingBox())!;
    const xBefore = await page.evaluate((id) => {
      const el = document.querySelector(`.w2d-comp[data-component-id="${id}"]`) as Element;
      return el?.getAttribute('transform') ?? '';
    }, sonarId);
    await page.mouse.move(cb.x + 30, cb.y + 30);
    await page.mouse.down();
    await page.mouse.move(cb.x + 90, cb.y + 55, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const xAfter = await page.evaluate((id) => {
      const el = document.querySelector(`.w2d-comp[data-component-id="${id}"]`) as Element;
      return el?.getAttribute('transform') ?? '';
    }, sonarId);
    expect(xAfter).not.toBe(xBefore);
    // Back in DESIGN, the 3D transform is still stacked at 0,0 (2D layout is independent).
    await page.getByRole('tab', { name: /DESIGN/i }).click();
    await page.waitForTimeout(700);
    await selectOutliner(page, /HC-SR04/i);
    expect(await page.locator('input[aria-label="X position in millimetres"]').inputValue()).toBe('0');
    expect(await page.locator('input[aria-label="Y position in millimetres"]').inputValue()).toBe('0');
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(800);
    const clickPin = async (cid: string, pin: string) => {
      await page.locator(`.w2d-comp[data-component-id="${cid}"] .w2d-pin-hit[data-pin-id="${pin}"]`).dispatchEvent('pointerdown', { button: 0, bubbles: true });
      await page.waitForTimeout(150);
    };
    await clickPin(sonarId, 'TRIG');
    await clickPin(unoId, 'D7');
    await clickPin(sonarId, 'ECHO');
    await clickPin(unoId, 'D8');
    await page.waitForTimeout(400);
    await expect(page.locator('.w2d-wire')).toHaveCount(2);
    // Wire color + routing toggles
    const swatches = page.locator('.wire-bar .wire-swatch');
    if (await swatches.count()) await swatches.first().click().catch(() => {});
    const orthoBtn = page.locator('.wire-bar label', { hasText: /Wire Style|Orthogonal|Curved/i }).first();
    if (await orthoBtn.count()) await orthoBtn.click().catch(() => {});
    await expect(page.locator('.netlist')).toContainText('D7');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    await page.screenshot({ path: resolve(OUT, '03-wire-flat-2d.png') });
    expect(errors).toEqual([]);
  });

  test('CODE: VFS, Monaco, real compile, debug workbench tabs & live 3D pin reference', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await page.getByRole('tab', { name: /CODE/i }).click();
    await page.locator('.ide-shell').waitFor({ timeout: 20_000 });
    await page.locator('.monaco-editor').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1300);
    expect(await page.locator('.vfs-tree').innerText()).toContain('breadbox_pins.h');
    // Debug workbench tabs all expand/switch
    for (const tab of ['Problems', 'Serial Monitor', 'Serial Plotter', 'Logic Analyzer', 'Debugger']) {
      const btn = page.locator('.wb-tab', { hasText: tab }).first();
      if (await btn.count()) {
        await btn.click();
        await page.waitForTimeout(180);
      }
    }
    await expect(page.locator('.wb-debugger')).toContainText(/Editor markers only/i);
    await page.locator('.wb-tab', { hasText: 'Build & Output' }).first().click();
    // Real compile
    await page.locator('.ide-actions button', { hasText: /Verify & Compile/i }).click();
    await page.waitForFunction(
      () => {
        const s = document.querySelector('.wb-build-summary')?.textContent ?? '';
        return /BUILD PASS|BUILD FAIL/.test(s);
      },
      null,
      { timeout: 45_000 },
    );
    await expect(page.locator('.wb-build-summary')).toContainText('BUILD PASS');
    await expect(page.locator('.wb-build-summary')).toContainText('Flash');
    await expect(page.locator('.wb-build-summary')).toContainText('SRAM');
    await expect(page.locator('.ide-actions button', { hasText: /Download Binary/i })).toBeEnabled();
    // Live 3D pin reference
    await page.locator('.ide-side-tab', { hasText: 'Live 3D Pin Ref' }).click();
    await page.waitForTimeout(900);
    await expect(page.locator('.pin-ref-hint')).toContainText(/Click a #define|→/);
    await page.screenshot({ path: resolve(OUT, '04-code-ide.png') });
    expect(errors).toEqual([]);
  });

  test('SIMULATE: real physics motion, finite telemetry, arena tools, low-power and cloud sim offload', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'Obstacle-Avoiding Rover');
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await page.waitForTimeout(2500);
    const state = await page.evaluate(() => {
      const eng = (window as any).__simRenderer;
      return { hasRenderer: !!eng, backend: eng?.getBackend?.() ?? null };
    });
    expect(state.hasRenderer).toBe(true);
    // Ensure running, switch camera modes, speed, low power, cloud offload
    const playBtn = page.locator('.sim-toolbar button[title="Play"]');
    if (await playBtn.count()) await playBtn.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(1600);
    await page.locator('.sim-toolbar .sim-seg', { hasText: '2×' }).click();
    await page.locator('.sim-toolbar .sim-seg', { hasText: 'Top-Down' }).click();
    await page.locator('.sim-toolbar .sim-seg', { hasText: 'Orbit' }).click();
    await page.getByTestId('sim-low-power-btn').click();
    await expect(page.getByTestId('sim-low-power-btn')).toHaveClass(/is-on/);
    await page.getByTestId('sim-engine-popover-btn').click();
    await page.getByTestId('cloud-sim-btn').click();
    await expect(page.getByTestId('cloud-sim-btn')).toContainText(/Cloud Sim: (OK|.*fault)/, { timeout: 20_000 });
    await page.keyboard.press('Escape');
    // Arena tool interaction (lives under "Arena & Pose" tab on mobile robots)
    const arenaTab = page.locator('.sim-left-tabs [role="tab"]', { hasText: /Arena & Pose/i });
    if (await arenaTab.count()) await arenaTab.click();
    const wallTool = page.locator('.arena-tool', { hasText: 'Wall' });
    await wallTool.click();
    await expect(wallTool).toHaveClass(/is-active/);
    await page.locator('.arena-tool', { hasText: 'Select' }).click();
    await page.waitForTimeout(600);
    const toolbarText = await page.locator('.sim-toolbar').innerText();
    expect(toolbarText).not.toContain('NaN');
    expect(toolbarText).not.toContain('Infinity');
    const telemetryText = await page.getByTestId('sim-telemetry-panel').or(page.locator('.sim-layer')).first().innerText();
    expect(telemetryText).not.toContain('NaN');
    expect(telemetryText).not.toContain('Infinity');
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    await page.screenshot({ path: resolve(OUT, '05-simulate-mid-motion.png') });
    expect(errors).toEqual([]);
  });

  test('AI Agent: live plan, collapsible tool cards and 3D proposal preview', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await page.locator('.card-tab', { hasText: /AI Agent/i }).first().click();
    await page.getByTestId('agent-settings-btn').click();
    await page.getByTestId('agent-settings-pop').waitFor({ timeout: 10_000 });
    await page.locator('select[aria-label="Agent engine"]').selectOption('local');
    await page.keyboard.press('Escape');
    await page.locator('[aria-label="Message Breadbox Agent"]').fill('Add a printable mount for my HC-SR04');
    await page.locator('[data-testid="agent-send-btn"]').click();
    await page.locator('[data-testid="agent-proposal-card"]').waitFor({ timeout: 60_000 });
    await expect(page.locator('[data-testid="agent-plan-card"]')).toBeVisible();
    await expect(page.locator('[data-testid="agent-tool-card"]').first()).toContainText('get_project_summary');
    await expect(page.locator('.canvas-banner.is-orange')).toContainText('Previewing AI proposal');
    // Toggle preview off/on
    await page.locator('[data-testid="agent-proposal-card"] .check-row input').uncheck();
    await expect(page.locator('.canvas-banner.is-orange')).toHaveCount(0);
    await page.locator('[data-testid="agent-proposal-card"] .check-row input').check();
    await expect(page.locator('.canvas-banner.is-orange')).toContainText('Previewing AI proposal');
    await page.locator('[data-testid="agent-proposal-card"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(OUT, '06-agent-plan-tools-preview.png') });
    expect(errors).toEqual([]);
  });

  test('Multiplayer: presence, chat, commit card and diff modal screenshots', async ({ browser }) => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const A = await ctxA.newPage();
    A.on('pageerror', (e) => errorsA.push(e.message));
    await openBlank(A);
    await addPart(A, 'Arduino Uno');
    const emailA = uniq('qaowner');
    await A.locator('.topbar button[title*="Share"]').click();
    await completeEmailAuth(A, emailA);
    await A.locator('.share-modal').waitFor({ timeout: 20_000 });
    await A.locator('.share-modal button', { hasText: /Create invite link/i }).click();
    await A.locator('input[aria-label="Invite link"]').waitFor({ timeout: 10_000 });
    const inviteUrl = await A.locator('input[aria-label="Invite link"]').inputValue();
    await A.locator('.share-modal .modal-head .mini-icon').click();
    await A.waitForTimeout(500);

    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const B = await ctxB.newPage();
    B.on('pageerror', (e) => errorsB.push(e.message));
    await B.goto(inviteUrl);
    await B.locator('.join-invite-head h1').waitFor({ timeout: 20_000 });
    await B.locator('.join-btn, [data-testid="email-auth-card"]').first().waitFor({ timeout: 15_000 });
    if (await B.getByTestId('email-auth-card').isVisible()) {
      await completeEmailAuth(B, uniq('qaeditor'));
    }
    await B.locator('.join-btn').waitFor({ timeout: 15_000 });
    await B.locator('.join-btn').click();
    await expect.poll(async () => B.locator('.topbar').count(), { timeout: 20_000 }).toBeGreaterThan(0);
    await B.waitForTimeout(700);
    await expect(A.locator('[data-testid="collaborator-pill"] .presence-count')).toHaveText('2', { timeout: 20_000 });
    await expect(B.locator('[data-testid="collaborator-pill"] .presence-count')).toHaveText('2', { timeout: 20_000 });
    await A.locator('[data-testid="collaborator-pill"]').click();
    await expect(A.locator('.presence-popover')).toContainText('2 online');
    await A.screenshot({ path: resolve(OUT, '07-multiplayer-presence.png') });
    await A.keyboard.press('Escape');
    if (await A.locator('.presence-wrap .menu-backdrop').count()) await A.locator('.presence-wrap .menu-backdrop').click();

    await A.locator('.chat-top-btn').click();
    await B.locator('.chat-top-btn').click();
    await A.locator('[data-testid="team-chat-drawer"]').waitFor();
    await A.locator('input[aria-label="Team chat message"]').fill('QA check @Arduino_Uno #net:net-1');
    await A.locator('.chat-input-row button.btn-primary').click();
    await expect(B.locator('.chat-msg-row').first()).toContainText('QA check', { timeout: 10_000 });
    await A.locator('input[aria-label="Commit message"]').fill('QA verified layout');
    await A.locator('.commit-row button.btn-primary').click();
    await expect(A.getByTestId('commit-card').first()).toContainText('QA verified layout', { timeout: 15_000 });
    await expect(B.getByTestId('commit-card').first()).toContainText('QA verified layout', { timeout: 15_000 });
    await A.getByTestId('commit-card').first().locator('button', { hasText: /View Diff/i }).click();
    await A.locator('.commit-diff-modal, .modal').filter({ hasText: /Commit #/ }).waitFor({ timeout: 10_000 });
    await A.waitForTimeout(350);
    await A.screenshot({ path: resolve(OUT, '08-multiplayer-chat-commit-diff.png') });
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);
    await ctxA.close();
    await ctxB.close();
  });

  test('Mobile: portrait & landscape layouts across all 4 tabs, agent drawer and export kit', async ({ browser }) => {
    for (const profile of [
      { name: 'portrait', width: 390, height: 844 },
      { name: 'landscape', width: 844, height: 390 },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('/');
      await page.locator('.mw-template, .starter-card').first().waitFor({ timeout: 20_000 });
      await page.locator('.mw-template, .starter-card', { hasText: /Smart Plant Care|IoT Smart Plant Waterer/i }).first().click();
      await page.locator('.m-app').waitFor({ timeout: 20_000 });
      await page.waitForTimeout(1300);
      const noOverflow = async () => {
        const res = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
        expect(res.sw).toBeLessThanOrEqual(res.iw + 2);
      };
      await noOverflow();
      const modeHeights = await page.locator('.m-mode-btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
      expect(Math.min(...modeHeights)).toBeGreaterThanOrEqual(42);
      const navHeights = await page.locator('.m-nav-btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
      expect(Math.min(...navHeights)).toBeGreaterThanOrEqual(42);
      const tabs: Array<{ label: string; shot?: string }> = [
        { label: 'Design', shot: '09-mobile-portrait-design.png' },
        { label: 'Wire', shot: '10-mobile-portrait-wire.png' },
        { label: 'Code', shot: '11-mobile-portrait-code.png' },
        { label: 'Simulate', shot: '12-mobile-portrait-simulate.png' },
      ];
      for (const t of tabs) {
        await page.locator('.m-mode-btn', { hasText: t.label }).click();
        await page.waitForTimeout(t.label === 'Code' ? 1300 : t.label === 'Simulate' ? 2000 : 900);
        await noOverflow();
        if (profile.name === 'portrait' && t.shot) await page.screenshot({ path: resolve(OUT, t.shot) });
        if (profile.name === 'landscape' && (t.label === 'Design' || t.label === 'Code')) {
          await page.screenshot({ path: resolve(OUT, t.label === 'Design' ? '14-mobile-landscape-design.png' : '15-mobile-landscape-code.png') });
        }
      }
      // Agent bottom sheet
      await page.locator('.m-nav-btn', { hasText: /AI Agent/i }).click();
      await page.waitForTimeout(600);
      await noOverflow();
      if (profile.name === 'portrait') await page.screenshot({ path: resolve(OUT, '13-mobile-portrait-agent.png') });
      // Export Kit sheet
      await page.locator('.m-nav-btn', { hasText: /Export Kit/i }).click();
      await page.locator('.export-backdrop').waitFor({ timeout: 15_000 });
      await noOverflow();
      await expect(page.getByTestId('error-boundary')).toHaveCount(0);
      if (profile.name === 'portrait') await page.screenshot({ path: resolve(OUT, '16-mobile-export-kit.png') });
      expect(errors).toEqual([]);
      await ctx.close();
    }
  });
});
