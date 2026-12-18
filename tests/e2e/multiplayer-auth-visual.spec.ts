import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(process.cwd(), 'test-results/multiplayer-e2e');
mkdirSync(OUT, { recursive: true });

function uniq(prefix: string): string {
  return `${prefix}${Date.now()}${Math.floor(Math.random() * 900 + 100)}@example.com`;
}

async function newUserPage(browser: Browser, errors: string[]): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page };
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
  await page.waitForTimeout(180);
  await page.locator('.part-tile').first().click();
  await page.waitForTimeout(350);
  await search.fill('');
}

async function completeEmailAuth(page: Page, email: string) {
  await page.locator('input[aria-label="Email address"]').waitFor({ timeout: 10_000 });
  await page.locator('input[aria-label="Email address"]').fill(email);
  await page.locator('.auth-card button', { hasText: /Send 6-digit code/i }).click();
  await page.locator('[data-testid="dev-otp"]').waitFor({ timeout: 10_000 });
  const code = await page.locator('[data-testid="dev-otp"]').innerText();
  expect(code).toMatch(/^\d{6}$/);
  await page.locator('input[aria-label="6-digit verification code"]').fill(code);
  await page.locator('.auth-card button', { hasText: /Verify & continue/i }).click();
}

async function waitOnline(page: Page, count = 2) {
  await expect(page.locator('[data-testid="collaborator-pill"]')).toContainText('Synced', { timeout: 20_000 });
  await expect(page.locator('[data-testid="collaborator-pill"] .presence-count')).toHaveText(String(count), { timeout: 20_000 });
}

async function setupOwner(browser: Browser, errors: string[], opts: { parts?: string[] } = {}) {
  const { ctx, page } = await newUserPage(browser, errors);
  await openBlank(page);
  for (const p of opts.parts ?? ['Arduino Uno']) await addPart(page, p);
  const email = uniq('owner');
  await page.locator('.topbar button[title*="Share"]').click();
  await completeEmailAuth(page, email);
  await page.locator('.share-modal').waitFor({ timeout: 20_000 });
  await page.locator('.share-modal button', { hasText: /Create invite link/i }).click();
  await page.locator('input[aria-label="Invite link"]').waitFor({ timeout: 10_000 });
  const inviteUrl = await page.locator('input[aria-label="Invite link"]').inputValue();
  expect(inviteUrl).toContain('/join/');
  await page.locator('.share-modal .modal-head .mini-icon').click();
  await page.waitForTimeout(600);
  return { ctx, page, email, inviteUrl };
}

async function joinViaInvite(browser: Browser, errors: string[], inviteUrl: string, prefix = 'editor') {
  const { ctx, page } = await newUserPage(browser, errors);
  const email = uniq(prefix);
  await page.goto(inviteUrl);
  await page.locator('.join-invite-head h1').waitFor({ timeout: 20_000 });
  await completeEmailAuth(page, email);
  await page.locator('.join-btn').waitFor({ timeout: 15_000 });
  await page.locator('.join-btn').click();
  await expect.poll(async () => page.locator('.topbar').count(), { timeout: 20_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(800);
  return { ctx, page, email };
}

test.describe('Multiplayer, email-only auth, team chat & commits', () => {
  test('01 guest local mode and email upgrade gate', async ({ browser }) => {
    const errors: string[] = [];
    const { page } = await newUserPage(browser, errors);
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await expect(page.locator('.profile-label')).toHaveText('Guest');
    await expect(page.locator('[data-testid="collaborator-pill"]')).toContainText('Local Guest Mode');
    // Share opens the Email-Only sign-in gate (zero OAuth buttons)
    await page.locator('.topbar button[title*="Share"]').click();
    await expect(page.getByTestId('email-auth-card')).toBeVisible();
    expect(await page.locator('.auth-modal button', { hasText: /Google|GitHub|Apple|Discord|Facebook/i }).count()).toBe(0);
    await page.locator('.auth-close').click();
    // Guest's local component survives the gated attempt
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await expect(page.locator('.outliner')).toContainText('Arduino Uno');
    // RL Studio gate
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await page.getByRole('tab', { name: 'RL Studio' }).click();
    await expect(page.getByTestId('rl-auth-gate')).toBeVisible();
    await page.getByTestId('rl-auth-gate').locator('button', { hasText: /Verify Email/i }).click();
    await expect(page.getByTestId('email-auth-card')).toBeVisible();
    expect(await page.locator('.auth-modal button', { hasText: /Google|GitHub|Apple|Discord/i }).count()).toBe(0);
    await page.screenshot({ path: resolve(OUT, '01-guest-local-and-gate.png') });
    await page.locator('.auth-close').click();
    await page.getByRole('tab', { name: /DESIGN/i }).click();
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await expect(page.locator('.outliner')).toContainText('Arduino Uno');
    expect(errors).toEqual([]);
  });

  test('02 email OTP upgrade migrates guest project', async ({ browser }) => {
    const errors: string[] = [];
    const { page } = await newUserPage(browser, errors);
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    const xIn = page.locator('input[aria-label="X position in millimetres"]');
    await xIn.fill('25');
    await xIn.press('Tab');
    await page.waitForTimeout(300);
    const email = uniq('migrate');
    await page.locator('.topbar button[title*="Share"]').click();
    await page.locator('input[aria-label="Email address"]').fill(email);
    await page.locator('.auth-card button', { hasText: /Send 6-digit code/i }).click();
    await expect(page.locator('[data-testid="dev-otp"]')).toBeVisible();
    await expect(page.locator('.auth-dev-banner')).toContainText('DEV ONLY');
    await page.locator('.auth-card button', { hasText: /Use code/i }).click();
    await page.locator('.auth-card button', { hasText: /Verify & continue/i }).click();
    await page.locator('.share-modal').waitFor({ timeout: 20_000 });
    await page.locator('.share-modal .modal-head .mini-icon').click();
    await expect(page.locator('.profile-label')).not.toHaveText('Guest');
    await expect(page.locator('.outliner')).toContainText('Arduino Uno');
    expect(await xIn.inputValue()).toBe('25');
    await page.screenshot({ path: resolve(OUT, '02-email-otp-upgrade-migration.png') });
    // Reload: migrated project persists in the cloud account
    await page.reload();
    await page.waitForTimeout(1500);
    const recent = page.locator('.wr-recent-row, .recent-row, .mw-recent-row, .recent-list button').first();
    if (await recent.count()) {
      await recent.click();
      await page.waitForTimeout(1500);
    } else {
      const p = await page.locator('text=Untitled project').first().click().catch(() => {});
      void p;
    }
    await page.waitForTimeout(800);
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click().catch(() => {});
    await expect(page.locator('.outliner')).toContainText('Arduino Uno');
    expect(errors).toEqual([]);
  });

  test('03 share invite link modal with role/revoke controls', async ({ browser }) => {
    const errors: string[] = [];
    const { page } = await setupOwner(browser, errors);
    await page.locator('.topbar button[title*="Share"]').click();
    await page.locator('.share-modal').waitFor();
    await page.waitForTimeout(400);
    expect(await page.locator('select[aria-label="Invite role"] option').allInnerTexts()).toEqual(['Can Edit', 'Can View (read-only)']);
    expect(await page.locator('select[aria-label="Invite expiry"] option').allInnerTexts()).toEqual(['In 7 days', 'In 30 days', 'Never']);
    await page.locator('.share-modal button', { hasText: /Create invite link/i }).click();
    await page.locator('input[aria-label="Invite link"]').waitFor();
    const link = await page.locator('input[aria-label="Invite link"]').inputValue();
    expect(link).toMatch(/\/join\/[A-Za-z0-9_-]+/);
    await expect(page.locator('.share-link-actions')).toContainText('Revoke & regenerate link');
    expect(await page.locator('.share-member-row').count()).toBeGreaterThanOrEqual(1);
    await expect(page.locator('.share-members')).toContainText('owner');
    await page.screenshot({ path: resolve(OUT, '03-share-invite-link-modal.png') });
    expect(errors).toEqual([]);
  });

  test('04 two-user join via invite link and live presence', async ({ browser }) => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const owner = await setupOwner(browser, errorsA, { parts: ['Arduino Uno', 'HC-SR04'] });
    const editor = await joinViaInvite(browser, errorsB, owner.inviteUrl, 'bob');
    await expect(editor.page.locator('.profile-label')).toHaveText(editor.email.split('@')[0]);
    await waitOnline(owner.page, 2);
    await waitOnline(editor.page, 2);
    // Presence popover lists both collaborators with their active tabs
    await owner.page.locator('[data-testid="collaborator-pill"]').click();
    await expect(owner.page.locator('.presence-popover')).toContainText(owner.email);
    await expect(owner.page.locator('.presence-popover')).toContainText(editor.email);
    await expect(owner.page.locator('.presence-popover')).toContainText('DESIGN');
    await owner.page.screenshot({ path: resolve(OUT, '04-two-user-join-and-presence.png') });
    await owner.page.keyboard.press('Escape');
    await editor.page.screenshot({ path: resolve(OUT, '04b-joined-editor.png') });
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test('05 realtime sync across DESIGN, WIRE and CODE with presence', async ({ browser }) => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const owner = await setupOwner(browser, errorsA, { parts: ['Arduino Uno', 'HC-SR04'] });
    const editor = await joinViaInvite(browser, errorsB, owner.inviteUrl, 'sync');
    await waitOnline(owner.page, 2);
    await waitOnline(editor.page, 2);
    const A = owner.page;
    const B = editor.page;
    // DESIGN: move Uno on A -> B updates live
    await A.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await A.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await A.waitForTimeout(250);
    const xA = A.locator('input[aria-label="X position in millimetres"]');
    await xA.fill('45');
    await xA.press('Tab');
    await B.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await B.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await B.waitForTimeout(500);
    await expect(B.locator('input[aria-label="X position in millimetres"]')).toHaveValue('45');
    await B.screenshot({ path: resolve(OUT, '05b-design-sync-B.png') });
    // WIRE: connect TRIG -> D7 on A, B sees netlist + live remote cursor
    await A.getByRole('tab', { name: /WIRE/i }).click();
    await A.waitForTimeout(900);
    const ids = await A.locator('.w2d-comp').evaluateAll((els) => els.map((e) => e.getAttribute('data-component-id')!));
    const uno = ids.find((i) => i.startsWith('arduino'))!;
    const sonar = ids.find((i) => i.startsWith('hc'))!;
    const clickPin = async (cid: string, pin: string) => {
      await A.locator(`.w2d-comp[data-component-id="${cid}"] .w2d-pin-hit[data-pin-id="${pin}"]`).dispatchEvent('pointerdown', { button: 0, bubbles: true });
      await A.waitForTimeout(200);
    };
    await clickPin(sonar, 'TRIG');
    await clickPin(uno, 'D7');
    await A.waitForTimeout(500);
    await B.getByRole('tab', { name: /WIRE/i }).click();
    await B.waitForTimeout(900);
    await expect(B.locator('.netlist')).toContainText('D7', { timeout: 10_000 });
    const box = (await A.locator('.w2d-svg').boundingBox())!;
    await A.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.5);
    await A.waitForTimeout(500);
    await expect(B.locator('.w2d-remote-cursor').first()).toBeVisible({ timeout: 10_000 });
    await B.screenshot({ path: resolve(OUT, '05c-wire-sync-B.png') });
    // CODE: both open the IDE, A types in Monaco -> B receives live + remote caret
    await A.getByRole('tab', { name: /CODE/i }).click();
    await A.locator('.ide-shell').waitFor();
    await A.waitForTimeout(1000);
    await B.getByRole('tab', { name: /CODE/i }).click();
    await B.locator('.ide-shell').waitFor();
    await B.waitForTimeout(1600);
    await A.locator('.monaco-editor').click();
    await A.waitForTimeout(200);
    await A.keyboard.press('Control+End');
    await A.keyboard.type('\n// live sync from owner');
    await expect(B.locator('.view-lines')).toContainText('live sync from owner', { timeout: 15_000 });
    await expect.poll(() => B.locator('.yRemoteSelectionHead').count(), { timeout: 10_000 }).toBeGreaterThan(0);
    await waitOnline(B, 2);
    await B.screenshot({ path: resolve(OUT, '05-realtime-sync-design-wire-code.png') });
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test('06 team chat and explicit commit card', async ({ browser }) => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const owner = await setupOwner(browser, errorsA, { parts: ['Arduino Uno'] });
    const editor = await joinViaInvite(browser, errorsB, owner.inviteUrl, 'chat');
    await waitOnline(owner.page, 2);
    await waitOnline(editor.page, 2);
    const A = owner.page;
    const B = editor.page;
    await A.locator('.chat-top-btn').click();
    await A.locator('[data-testid="team-chat-drawer"]').waitFor();
    await expect(A.getByTestId('uncommitted-pill')).toContainText('part added');
    await A.locator('input[aria-label="Team chat message"]').fill('Hello @Arduino_Uno — check #net:net-1');
    await A.locator('.chat-input-row button.btn-primary').click();
    await expect(A.locator('.chat-msg-row').first()).toContainText('@Arduino_Uno');
    await B.locator('.chat-top-btn').click();
    await B.locator('[data-testid="team-chat-drawer"]').waitFor();
    await expect(B.locator('.chat-msg-row').first()).toContainText('@Arduino_Uno', { timeout: 10_000 });
    // Commit with message + tag
    await A.locator('input[aria-label="Commit message"]').fill('Initial rover layout');
    await A.locator('.tag-chip', { hasText: 'Fix brownout' }).click();
    await A.locator('.commit-row button.btn-primary').click();
    await expect(A.getByTestId('commit-card').first()).toBeVisible({ timeout: 15_000 });
    await expect(A.getByTestId('commit-card').first()).toContainText('Initial rover layout');
    await expect(A.getByTestId('commit-card').first()).toContainText('#');
    await expect(B.getByTestId('commit-card').first()).toBeVisible({ timeout: 15_000 });
    await expect(B.getByTestId('commit-card').first()).toContainText('Initial rover layout');
    await expect(B.getByTestId('commit-card').first()).toContainText('+1 part added');
    await A.screenshot({ path: resolve(OUT, '06-team-chat-and-commit-card.png') });
    await B.screenshot({ path: resolve(OUT, '06b-team-chat-B.png') });
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test('07 commit diff viewer and live rollback to earlier commit', async ({ browser }) => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const owner = await setupOwner(browser, errorsA, { parts: ['Arduino Uno'] });
    const editor = await joinViaInvite(browser, errorsB, owner.inviteUrl, 'rollback');
    await waitOnline(owner.page, 2);
    await waitOnline(editor.page, 2);
    const A = owner.page;
    const B = editor.page;
    // Commit 1 at X=0
    await A.locator('.chat-top-btn').click();
    await A.locator('input[aria-label="Commit message"]').fill('Initial rover layout');
    await A.locator('.commit-row button.btn-primary').click();
    await expect(A.getByTestId('commit-card')).toHaveCount(1, { timeout: 15_000 });
    await A.locator('.chat-drawer .mini-icon[aria-label="Close team chat"]').click();
    // Move Uno to X=80
    await A.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await A.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await A.waitForTimeout(250);
    const xA = A.locator('input[aria-label="X position in millimetres"]');
    await xA.fill('80');
    await xA.press('Tab');
    await A.waitForTimeout(600);
    // Commit 2
    await A.locator('.chat-top-btn').click();
    await A.locator('input[aria-label="Commit message"]').fill('Move Uno right');
    await A.locator('.commit-row button.btn-primary').click();
    await expect(A.getByTestId('commit-card')).toHaveCount(2, { timeout: 15_000 });
    // View Diff on latest commit
    await A.getByTestId('commit-card').last().locator('button', { hasText: /View Diff/i }).click();
    await expect(A.locator('.commit-diff-modal')).toBeVisible({ timeout: 10_000 });
    await expect(A.locator('.commit-diff-modal')).toContainText('DESIGN');
    await expect(A.locator('.commit-diff-modal')).toContainText('WIRE');
    await expect(A.locator('.commit-diff-modal')).toContainText('CODE');
    await expect(A.locator('.commit-diff-modal')).toContainText('moved');
    await A.screenshot({ path: resolve(OUT, '07-commit-diff-and-rollback.png') });
    await A.locator('.commit-diff-modal .modal-head .mini-icon').click();
    // Restore commit 1
    await A.getByTestId('commit-card').first().locator('button', { hasText: /Restore/i }).click();
    await expect(A.getByTestId('commit-card')).toHaveCount(3, { timeout: 15_000 });
    await expect(A.getByTestId('commit-card').last()).toContainText('Reverted to #');
    // B rolls back live without reload
    await B.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await B.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await expect(B.locator('input[aria-label="X position in millimetres"]')).toHaveValue('0', { timeout: 15_000 });
    await B.locator('.chat-top-btn').click();
    await expect(B.getByTestId('commit-card').last()).toContainText('Reverted to #', { timeout: 10_000 });
    await A.screenshot({ path: resolve(OUT, '07b-rollback-A.png') });
    await B.screenshot({ path: resolve(OUT, '07c-rollback-B.png') });
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test('08 viewer invite is read-only in UI and server', async ({ browser }) => {
    const errorsA: string[] = [];
    const errorsB: string[] = [];
    const owner = await setupOwner(browser, errorsA, { parts: ['Arduino Uno'] });
    await owner.page.locator('.topbar button[title*="Share"]').click();
    await owner.page.locator('.share-modal').waitFor();
    await owner.page.locator('select[aria-label="Invite role"]').selectOption('viewer');
    await owner.page.locator('.share-modal button', { hasText: /Create invite link/i }).click();
    await owner.page.locator('input[aria-label="Invite link"]').waitFor();
    const viewerUrl = await owner.page.locator('input[aria-label="Invite link"]').inputValue();
    await owner.page.locator('.share-modal .modal-head .mini-icon').click();
    const viewer = await joinViaInvite(browser, errorsB, viewerUrl, 'viewer');
    await waitOnline(owner.page, 2);
    await waitOnline(viewer.page, 2);
    // Viewer sees read-only gating in UI
    await viewer.page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await viewer.page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await expect(viewer.page.locator('input[aria-label="X position in millimetres"]')).toBeDisabled();
    await viewer.page.locator('.chat-top-btn').click();
    await expect(viewer.page.locator('.chat-viewer-note')).toBeVisible();
    await expect(viewer.page.locator('.commit-row button.btn-primary')).toBeDisabled();
    // Server rejects mutations from viewer session cookie
    const projectId = await viewer.page.evaluate(() => (window as any).__breadboxProjectId ?? null);
    const res = await viewer.page.evaluate(async () => {
      const r = await fetch('/api/projects', { credentials: 'include' });
      const j = await r.json();
      return j.projects?.[0]?.id ?? null;
    });
    const pid = projectId ?? res;
    if (pid) {
      const chatRes = await viewer.page.evaluate(async (id) => {
        const r = await fetch(`/api/projects/${id}/chat`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'viewer should fail' }) });
        return r.status;
      }, pid);
      expect(chatRes).toBe(403);
    }
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);
  });
});

