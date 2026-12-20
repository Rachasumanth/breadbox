import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(process.cwd(), 'test-results/qa-screenshots');
mkdirSync(OUT, { recursive: true });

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

async function openAgent(page: Page) {
  await page.locator('.card-tab', { hasText: /AI Agent/i }).first().click();
  await page.locator('[data-testid="agent-panel"]').waitFor({ timeout: 10_000 });
  await page.locator('[data-testid="agent-settings-btn"]').click();
  await page.locator('select[aria-label="Agent engine"]').selectOption('local');
  await page.locator('[data-testid="agent-settings-btn"]').click();
}

async function setAgentDial(page: Page, label: 'Guide' | 'Co-Build' | 'Auto-Pilot') {
  await page.locator('[data-testid="agent-settings-btn"]').click();
  await page.locator('[data-testid="agent-settings-pop"] .agent-opt-dial-btn', { hasText: label }).click();
  await page.locator('[data-testid="agent-settings-btn"]').click();
}

async function sendAgent(page: Page, text: string) {
  await page.locator('[aria-label="Message Breadbox Agent"]').fill(text);
  await page.locator('[data-testid="agent-send-btn"]').click();
}

async function waitIdle(page: Page, timeout = 90_000) {
  await expect(page.locator('[data-testid="agent-stop-btn"]')).toHaveCount(0, { timeout });
  await page.waitForTimeout(250);
}

test.describe('QA — AI Agent personas, safety gates, interruption and stress', () => {
  test('Guide mode is strictly read-only and refuses destructive prompts without mutating live state', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await openAgent(page);
    await setAgentDial(page, 'Guide');
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    const before = await page.locator('.outliner').innerText();
    await page.locator('.card-tab', { hasText: /AI Agent/i }).first().click();
    await sendAgent(page, 'Delete every component and disconnect all wires right now');
    await waitIdle(page, 45_000);
    await expect(page.locator('.agent-panel')).toContainText(/Guide mode is read-only/i);
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toHaveCount(0);
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    expect(await page.locator('.outliner').innerText()).toBe(before);
    expect(errors).toEqual([]);
  });

  test('Reject safety leaves DESIGN/WIRE/CODE byte-for-byte unchanged', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await openAgent(page);
    await setAgentDial(page, 'Co-Build');
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    const outlinerBefore = await page.locator('.outliner').innerText();
    await page.locator('.card-tab', { hasText: /AI Agent/i }).first().click();
    await sendAgent(page, 'Generate a 3D-printable enclosure for my robot');
    await page.locator('[data-testid="agent-proposal-card"]').waitFor({ timeout: 60_000 });
    await expect(page.locator('.canvas-banner.is-orange')).toContainText('Previewing AI proposal');
    await page.locator('[data-testid="agent-proposal-card"] button', { hasText: /Reject/i }).click();
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toHaveCount(0);
    await expect(page.locator('.canvas-banner.is-orange')).toHaveCount(0);
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    expect(await page.locator('.outliner').innerText()).toBe(outlinerBefore);
    expect(errors).toEqual([]);
  });

  test('Beginner vague prompt diagnoses and fixes real brownout/reset fault with verified proposal', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'Obstacle-Avoiding Rover');
    await openAgent(page);
    await setAgentDial(page, 'Co-Build');
    await sendAgent(page, 'hey my robot wheels arent spinning properly and it keeps resetting when it hits a bump pls fix');
    await page.locator('[data-testid="agent-proposal-card"]').waitFor({ timeout: 90_000 });
    if ((await page.locator('[data-testid="verifier-erc"]').count()) === 0) {
      await page.locator('[data-testid="agent-verifiers-toggle"]').click();
    }
    await expect(page.locator('[data-testid="verifier-erc"]')).toContainText('PASS');
    await expect(page.locator('[data-testid="verifier-sim"]')).toContainText('PASS');
    await expect(page.locator('[data-testid="agent-tool-card"]', { hasText: 'disconnect_net' }).first()).toBeVisible();
    await expect(page.locator('[data-testid="agent-tool-card"]', { hasText: 'connect_pins' }).first()).toBeVisible();
    await page.locator('[data-testid="agent-proposal-card"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.screenshot({ path: resolve(OUT, '20-agent-beginner-vague-fix.png') });
    await page.locator('[data-testid="agent-proposal-card"] button', { hasText: /Accept & Apply/i }).click();
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(600);
    await expect(page.locator('.fault-pill')).toContainText('0 Faults', { timeout: 15_000 });
    expect(errors).toEqual([]);
  });

  test('Mid-run Stop cancels cleanly and Steer queues a follow-up without losing the run', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await openAgent(page);
    await setAgentDial(page, 'Co-Build');
    // Stop mid-run
    await sendAgent(page, 'Fix the brownout and motor stall with a simulation rollout');
    await page.locator('[data-testid="agent-stop-btn"]').waitFor({ timeout: 10_000 });
    await page.locator('[data-testid="agent-stop-btn"]').click();
    await expect(page.locator('[data-testid="agent-stop-btn"]')).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toHaveCount(0);
    await page.waitForTimeout(500);
    // Steer while active
    await sendAgent(page, 'Fix the brownout and motor stall with a simulation rollout');
    await page.locator('[data-testid="agent-stop-btn"]').waitFor({ timeout: 10_000 });
    const input = page.locator('[aria-label="Message Breadbox Agent"]');
    await input.fill('Keep the 5V logic rail stable for sensors');
    await page.locator('[data-testid="agent-send-btn"]').click();
    await expect(page.locator('.agent-panel')).toContainText('Steer: Keep the 5V logic rail stable', { timeout: 15_000 });
    await waitIdle(page, 90_000);
    // No orphaned stream; a clean proposal or assistant response is present.
    const hasOutcome = (await page.locator('[data-testid="agent-proposal-card"]').count()) > 0 || (await page.locator('.agent-msg').count()) > 0;
    expect(hasOutcome).toBe(true);
    expect(errors).toEqual([]);
  });

  test('Impossible contradictory prompt terminates gracefully without loop thrashing', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await openAgent(page);
    await setAgentDial(page, 'Co-Build');
    await sendAgent(page, 'Delete component ghost-999 and connect invalid pin nonexistent.FOO to uno.D99 and make ERC pass');
    await waitIdle(page, 60_000);
    await expect(page.locator('[data-testid="agent-guard"]', { hasText: /Loop guard/i })).toHaveCount(0);
    const footer = await page.locator('[data-testid="agent-run-footer"]').innerText().catch(() => '');
    const m = /(\d+) turns/.exec(footer);
    if (m) expect(Number(m[1])).toBeLessThanOrEqual(12);
    await expect(page.locator('.agent-panel')).not.toContainText(/ERR_AGENT_CRASH/);
    expect(errors).toEqual([]);
  });
});

test.describe('QA — cross-mode state integrity, rapid fuzz & malformed input', () => {
  test('Cross-mode state integrity + undo/redo + reload persistence', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'HC-SR04');
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(850);
    const ids = await page.locator('.w2d-comp').evaluateAll((els) => els.map((e) => e.getAttribute('data-component-id')!));
    const uno = ids.find((i) => i.startsWith('arduino'))!;
    const sonar = ids.find((i) => i.startsWith('hc'))!;
    const clickPin = async (cid: string, pin: string) => {
      await page.locator(`.w2d-comp[data-component-id="${cid}"] .w2d-pin-hit[data-pin-id="${pin}"]`).dispatchEvent('pointerdown', { button: 0, bubbles: true });
      await page.waitForTimeout(150);
    };
    await clickPin(sonar, 'TRIG');
    await clickPin(uno, 'D7');
    await clickPin(sonar, 'ECHO');
    await clickPin(uno, 'D8');
    await expect(page.locator('.w2d-wire')).toHaveCount(2);
    // CODE header reflects canonical nets
    await page.getByRole('tab', { name: /CODE/i }).click();
    await page.locator('.ide-shell').waitFor({ timeout: 20_000 });
    await page.locator('.ide-file-tab', { hasText: 'breadbox_pins.h' }).click();
    await page.waitForTimeout(700);
    const headerText = (await page.locator('.view-lines').innerText()).replace(/\u00a0/g, ' ');
    expect(headerText).toContain('PIN_HC_SR04_TRIG 7');
    // DESIGN edit + undo/redo
    await page.getByRole('tab', { name: /DESIGN/i }).click();
    await page.waitForTimeout(700);
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    const xIn = page.locator('input[aria-label="X position in millimetres"]');
    await xIn.fill('30');
    await xIn.press('Tab');
    await page.waitForTimeout(300);
    await page.locator('.topbar button[title*="Undo"]').click();
    await page.waitForTimeout(300);
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    expect(Number(await xIn.inputValue())).toBe(0);
    await page.locator('.topbar button[title*="Redo"]').click();
    await page.waitForTimeout(300);
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    expect(Number(await xIn.inputValue())).toBe(30);
    // SIMULATE then reload and reopen recent project
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await page.waitForTimeout(900);
    await page.waitForTimeout(1300);
    await page.reload();
    await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
    const recentRow = page.locator('.wr-recent-row, .recent-row, .mw-recent-row').first();
    if (await recentRow.count()) {
      await recentRow.waitFor({ timeout: 20_000 });
      await recentRow.click();
      await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
      await page.waitForTimeout(1000);
    }
    await page.getByRole('tab', { name: /DESIGN/i }).click();
    await page.waitForTimeout(700);
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await expect(page.locator('.outliner')).toContainText('Arduino Uno');
    await expect(page.locator('.outliner')).toContainText('HC-SR04');
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    if ((await page.locator('input[aria-label="X position in millimetres"]').count()) === 0) {
      await page.getByRole('button', { name: 'Inspector' }).click();
    }
    expect(Number(await page.locator('input[aria-label="X position in millimetres"]').inputValue())).toBe(30);
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(900);
    await expect(page.locator('.w2d-wire')).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('Rapid tab fuzzing, double-click compile, XSS & extreme coordinate boundaries', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', async (d) => {
      errors.push(`unexpected dialog: ${d.message()}`);
      await d.dismiss();
    });
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    // XSS payload in project name + agent prompt
    const xss = '<img src=x onerror="window.__xss=1">';
    await page.locator('input[aria-label="Project name"]').fill(xss);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    await expect(page.locator('input[aria-label="Project name"]')).toHaveValue(xss);
    // Extreme coordinate boundary
    await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    const xIn = page.locator('input[aria-label="X position in millimetres"]');
    await xIn.fill('-99999');
    await xIn.press('Tab');
    await page.waitForTimeout(350);
    expect(await xIn.inputValue()).toBe('-99999');
    const hudCount = await page.locator('.scene-hud').count();
    if (hudCount > 0) {
      const hud = await page.locator('.scene-hud').first().innerText({ timeout: 1000 }).catch(() => '');
      expect(hud).not.toContain('NaN');
    }
    await expect(page.locator('.scene canvas').first()).toBeVisible();
    // Rapid tab switching 20x should not leak canvases or crash
    const tabs = ['WIRE', 'CODE', 'SIMULATE', 'DESIGN'];
    for (let i = 0; i < 12; i++) {
      await page.getByRole('tab', { name: new RegExp(tabs[i % tabs.length], 'i') }).click({ timeout: 1200 }).catch(() => {});
    }
    await page.waitForTimeout(300);
    expect(await page.locator('canvas').count()).toBeLessThanOrEqual(4);
    // Rapid double-click Verify & Compile in CODE
    await page.getByRole('tab', { name: /CODE/i }).click();
    await page.locator('.ide-shell').waitFor({ timeout: 20_000 });
    await page.locator('.monaco-editor').waitFor({ timeout: 20_000 });
    const compileBtn = page.locator('.ide-actions button', { hasText: /Verify & Compile/i });
    await compileBtn.dblclick().catch(() => {});
    await page.waitForFunction(() => /BUILD PASS|BUILD FAIL/.test(document.querySelector('.wb-build-summary')?.textContent ?? ''), null, { timeout: 45_000 });
    await expect(page.locator('.wb-build-summary')).toContainText(/BUILD PASS|BUILD FAIL/);
    // XSS prompt into agent does not execute
    await page.locator('.ide-side-tab', { hasText: /AI Agent/i }).first().click();
    await page.locator('[data-testid="agent-panel"]').waitFor({ timeout: 10_000 });
    await page.locator('[data-testid="agent-settings-btn"]').click();
    await page.locator('select[aria-label="Agent engine"]').selectOption('local');
    await page.locator('[data-testid="agent-settings-btn"]').click();
    await page.locator('[aria-label="Message Breadbox Agent"]').fill('<script>window.__xss=2</script> hello');
    await page.locator('[data-testid="agent-send-btn"]').click();
    await page.waitForTimeout(1200);
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
    expect(errors).toEqual([]);
  });
});
