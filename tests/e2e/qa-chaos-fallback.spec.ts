import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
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

async function completeEmailAuth(page: Page, email: string) {
  await page.locator('input[aria-label="Email address"]').waitFor({ timeout: 10_000 });
  await page.locator('input[aria-label="Email address"]').fill(email);
  await page.locator('.auth-card button', { hasText: /Send 6-digit code/i }).click();
  await page.locator('[data-testid="dev-otp"]').waitFor({ timeout: 10_000 });
  const code = await page.locator('[data-testid="dev-otp"]').innerText();
  await page.locator('input[aria-label="6-digit verification code"]').fill(code);
  await page.locator('.auth-card button', { hasText: /Verify & continue/i }).click();
}

async function waitOnline(page: Page, count = 2) {
  await expect(page.locator('[data-testid="collaborator-pill"]')).toContainText('Synced', { timeout: 25_000 });
  await expect(page.locator('[data-testid="collaborator-pill"] .presence-count')).toHaveText(String(count), { timeout: 25_000 });
}

async function setupOwner(browser: Browser, errors: string[]) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await openBlank(page);
  await addPart(page, 'Arduino Uno');
  await page.locator('.topbar button[title*="Share"]').click();
  await completeEmailAuth(page, uniq('chaosowner'));
  await page.locator('.share-modal').waitFor({ timeout: 20_000 });
  await page.locator('.share-modal button', { hasText: /Create invite link/i }).click();
  await page.locator('input[aria-label="Invite link"]').waitFor({ timeout: 10_000 });
  const inviteUrl = await page.locator('input[aria-label="Invite link"]').inputValue();
  await page.locator('.share-modal .modal-head .mini-icon').click();
  await page.waitForTimeout(500);
  return { ctx, page, inviteUrl };
}

async function acceptInviteJoin(page: Page) {
  await page.locator('.join-invite-head h1').waitFor({ timeout: 20_000 });
  await page.locator('.join-btn, [data-testid="email-auth-card"]').first().waitFor({ timeout: 15_000 });
  if (await page.getByTestId('email-auth-card').isVisible()) {
    await completeEmailAuth(page, uniq('chaoseditor'));
  }
  await page.locator('.join-btn').waitFor({ timeout: 15_000 });
  await page.locator('.join-btn').click();
  await expect.poll(async () => page.locator('.topbar').count(), { timeout: 20_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(700);
}

async function joinViaInvite(browser: Browser, errors: string[], inviteUrl: string) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(inviteUrl);
  await acceptInviteJoin(page);
  return { ctx, page };
}

test.describe('QA — chaos, offline, slow network, revoked invites', () => {
  test('Revoked invite shows clean recovery and guest API gates stay enforced', async ({ browser }) => {
    const errors: string[] = [];
    const owner = await setupOwner(browser, errors);
    // Owner already created one invite in setup; create a second, then revoke it.
    await owner.page.locator('.topbar button[title*="Share"]').click();
    await owner.page.locator('.share-modal').waitFor();
    await owner.page.locator('.share-modal button', { hasText: /Create invite link/i }).click();
    await owner.page.locator('input[aria-label="Invite link"]').waitFor({ timeout: 10_000 });
    const inviteUrl = await owner.page.locator('input[aria-label="Invite link"]').inputValue();
    // Revoke every active invite link (list refreshes after each revoke).
    for (let i = 0; i < 6; i++) {
      const revokeBtn = owner.page.locator('.share-invite-row button', { hasText: /^Revoke$/ }).first();
      if (!(await revokeBtn.count())) break;
      await revokeBtn.click();
      await owner.page.waitForTimeout(350);
    }
    await owner.page.locator('.share-modal .modal-head .mini-icon').click();

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(inviteUrl);
    await expect(page.locator('.join-error, .auth-error')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.join-card')).toContainText(/not valid|revoked|expired/i);
    await page.screenshot({ path: resolve(OUT, '19-revoked-invite-recovery.png') });
    // Guest API gate (server-side)
    const status = await page.evaluate(async () => {
      const r = await fetch('/api/rl/jobs', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      return r.status;
    });
    expect([401, 403]).toContain(status);
    await ctx.close();
    expect(errors).toEqual([]);
    await owner.ctx.close();
  });

  test('WebSocket drop mid-edit reconnects and merges offline edits without loss', async ({ browser }) => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const owner = await setupOwner(browser, errorsA);
    // Intercept editor WebSockets before the page connects so we can force a 1011 drop mid-edit.
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const B = await ctxB.newPage();
    B.on('pageerror', (e) => errorsB.push(e.message));
    let activeRoute: any = null;
    let activeServer: any = null;
    await B.routeWebSocket(/\/collab\//, (ws) => {
      activeRoute = ws;
      activeServer = ws.connectToServer();
    });
    await B.goto(owner.inviteUrl);
    await acceptInviteJoin(B);
    await waitOnline(owner.page, 2);
    await waitOnline(B, 2);
    // Force-close the editor socket with code 1011.
    expect(activeRoute).toBeTruthy();
    activeRoute.close({ code: 1011, reason: 'chaos-drop' });
    activeServer?.close({ code: 1011, reason: 'chaos-drop' });
    await expect(B.locator('[data-testid="collaborator-pill"]')).toContainText(/Offline|Syncing/, { timeout: 10_000 });
    // Local edit while disconnected (editor moves Arduino Uno X to 45)
    await B.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await B.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await B.locator('input[aria-label="X position in millimetres"]').fill('45');
    await B.locator('input[aria-label="X position in millimetres"]').press('Tab');
    await B.waitForTimeout(400);
    // Auto-backoff reconnect restores presence and merges the offline edit.
    await waitOnline(B, 2);
    await waitOnline(owner.page, 2);
    await owner.page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await owner.page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await expect(owner.page.locator('input[aria-label="X position in millimetres"]')).toHaveValue('45', { timeout: 15_000 });
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);
    await owner.ctx.close();
    await ctxB.close();
  });

  test('Offline → online concurrent edits converge via CRDT', async ({ browser }) => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const owner = await setupOwner(browser, errorsA);
    const editor = await joinViaInvite(browser, errorsB, owner.inviteUrl);
    await waitOnline(owner.page, 2);
    await waitOnline(editor.page, 2);
    // Editor goes offline and adds a part; owner edits concurrently online.
    await editor.ctx.setOffline(true);
    await addPart(editor.page, 'LED 5mm');
    await owner.page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await owner.page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await owner.page.locator('input[aria-label="X position in millimetres"]').fill('35');
    await owner.page.locator('input[aria-label="X position in millimetres"]').press('Tab');
    await owner.page.waitForTimeout(500);
    await editor.ctx.setOffline(false);
    await waitOnline(editor.page, 2);
    await waitOnline(owner.page, 2);
    // Both converge: owner sees the LED, editor sees Arduino at X=35.
    await owner.page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await expect(owner.page.locator('.outliner')).toContainText(/LED 5mm/i, { timeout: 20_000 });
    await editor.page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await editor.page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await expect(editor.page.locator('input[aria-label="X position in millimetres"]')).toHaveValue('35', { timeout: 20_000 });
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);
    await owner.ctx.close();
    await editor.ctx.close();
  });

  test('Slow network: rapid double-click commit creates exactly one commit and clears loader', async ({ browser }) => {
    const errors: string[] = [];
    const owner = await setupOwner(browser, errors);
    await owner.page.route('**/api/projects/*/commits', async (route) => {
      if (route.request().method() === 'POST') {
        await new Promise((r) => setTimeout(r, 900));
      }
      await route.continue();
    });
    await owner.page.locator('.chat-top-btn').click();
    await owner.page.locator('[data-testid="team-chat-drawer"]').waitFor();
    await owner.page.locator('input[aria-label="Commit message"]').fill('Slow network single commit');
    const btn = owner.page.locator('.commit-row button.btn-primary');
    await btn.dblclick();
    await expect(owner.page.getByTestId('commit-card').first()).toContainText('Slow network single commit', { timeout: 20_000 });
    await owner.page.waitForTimeout(1200);
    await expect(owner.page.getByTestId('commit-card')).toHaveCount(1);
    const count = await owner.page.evaluate(async () => {
      const r = await fetch('/api/projects', { credentials: 'include' });
      const j = await r.json();
      const id = j.projects[0].id;
      const c = await (await fetch(`/api/projects/${id}/commits`, { credentials: 'include' })).json();
      return c.commits.length;
    });
    expect(count).toBe(1);
    // Button returns to idle state (no stuck committing spinner); disabled because there are no uncommitted changes.
    await expect(btn).toContainText('Commit');
    await expect(btn.locator('.spinner')).toHaveCount(0);
    await expect(owner.page.locator('.commit-message-input')).toHaveValue('');
    expect(errors).toEqual([]);
    await owner.ctx.close();
  });

  test('Guest local IndexedDB persistence survives reload and offline edit queue', async ({ browser }) => {
    const errors: string[] = [];
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await openOutliner(page);
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await page.locator('input[aria-label="Project name"]').fill('Offline Rover QA');
    await page.waitForTimeout(1600);
    await ctx.setOffline(true);
    await page.locator('input[aria-label="X position in millimetres"]').fill('22');
    await page.locator('input[aria-label="X position in millimetres"]').press('Tab');
    await page.waitForTimeout(1400);
    await ctx.setOffline(false);
    await page.reload();
    await page.locator('.wr-recent-row, .recent-row, .mw-recent-row').first().waitFor({ timeout: 20_000 });
    await page.locator('.wr-recent-row, .recent-row, .mw-recent-row', { hasText: 'Offline Rover QA' }).first().click();
    await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
    await page.waitForTimeout(900);
    await openOutliner(page);
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await expect(page.locator('input[aria-label="X position in millimetres"]')).toHaveValue('22');
    expect(errors).toEqual([]);
    await ctx.close();
  });
});

test.describe('QA — client condition fallbacks', () => {
  test('WebGPU/WebSerial/WebUSB/SharedArrayBuffer unavailable: multi-option fallbacks all work', async ({ browser }) => {
    const errors: string[] = [];
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      try {
        Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
        Object.defineProperty(navigator, 'serial', { value: undefined, configurable: true });
        Object.defineProperty(navigator, 'usb', { value: undefined, configurable: true });
        (window as any).SharedArrayBuffer = undefined;
        (window as any).__copied = '';
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as any).__copied = t; } }, configurable: true });
      } catch {
        /* ignore */
      }
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    // CODE → Hardware USB fallback options
    await page.getByRole('tab', { name: /CODE/i }).click();
    await page.locator('.ide-shell').waitFor({ timeout: 20_000 });
    await page.locator('.ide-actions button', { hasText: /Verify & Compile/i }).click();
    await page.waitForFunction(() => /BUILD PASS|BUILD FAIL/.test(document.querySelector('.wb-build-summary')?.textContent ?? ''), null, { timeout: 45_000 });
    await page.locator('.ide-side-tab', { hasText: 'Hardware USB' }).click();
    await page.waitForTimeout(500);
    await expect(page.locator('.usb-warning')).toContainText('WebSerial is unavailable');
    const fallbacks = page.locator('.usb-fallback-row');
    await expect(fallbacks).toHaveCount(4);
    await expect(fallbacks.nth(0)).toContainText('Download Ready Binary');
    await expect(fallbacks.nth(1)).toContainText('CLI Flash Command');
    await expect(fallbacks.nth(2)).toContainText('OTA / Wi-Fi Upload Instructions (.txt)');
    await expect(fallbacks.nth(3)).toContainText('Desktop Handoff Link');
    const [dl] = await Promise.all([page.waitForEvent('download'), fallbacks.nth(0).click()]);
    expect(dl.suggestedFilename()).toMatch(/\.(hex|bin|uf2|py)$/);
    await fallbacks.nth(1).click();
    await page.waitForTimeout(300);
    const copied = await page.evaluate(() => (window as any).__copied as string);
    expect(copied).toMatch(/arduino-cli|esptool|flash/i);
    const [ota] = await Promise.all([page.waitForEvent('download'), fallbacks.nth(2).click()]);
    expect(ota.suggestedFilename()).toContain('ota_pack');
    await page.screenshot({ path: resolve(OUT, '17-client-fallbacks-usb.png') });
    // SIMULATE fallbacks: WebGL2 badge, WASM single-thread status in engine popover, low-power, cloud sim
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await expect(page.getByTestId('sim-engine-popover-btn')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.sim-hw-pill', { hasText: /Client: WebGL2 Fallback/i }).first()).toBeVisible();
    await page.getByTestId('sim-engine-popover-btn').click();
    await expect(page.locator('.sim-status-popover')).toContainText('WebGL2');
    await expect(page.locator('.sim-status-popover')).toContainText('WASM 1-thread');
    await page.getByTestId('cloud-sim-btn').click();
    await expect(page.getByTestId('cloud-sim-btn')).toContainText(/Cloud Sim: (OK|.*fault)/, { timeout: 20_000 });
    await page.keyboard.press('Escape');
    await page.getByTestId('sim-low-power-btn').click();
    await expect(page.getByTestId('sim-low-power-btn')).toHaveClass(/is-on/);
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    await page.screenshot({ path: resolve(OUT, '18-client-fallbacks-simulate.png') });
    expect(errors).toEqual([]);
    await ctx.close();
  });
});
