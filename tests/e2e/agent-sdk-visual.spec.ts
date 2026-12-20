import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(process.cwd(), 'test-results/agent-e2e');
mkdirSync(OUT, { recursive: true });

function uniq(prefix: string): string {
  return `${prefix}${Date.now()}${Math.floor(Math.random() * 900 + 100)}@example.com`;
}

async function openTemplate(page: Page, name: string) {
  await page.goto('/');
  await page.locator('.starter-card').first().waitFor({ timeout: 20_000 });
  await page.locator('.starter-card', { hasText: name }).first().click();
  await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
  await page.waitForTimeout(1200);
}

async function openAgentPanel(page: Page) {
  const tab = page.locator('.card-tab', { hasText: /AI Agent|AI Assistant/i }).first();
  if (await tab.count()) await tab.click();
  const ideTab = page.locator('.ide-side-tab', { hasText: /AI Agent|AI Vibecoder/i }).first();
  if (await ideTab.count()) await ideTab.click();
  await page.locator('[data-testid="agent-panel"]').waitFor({ timeout: 15_000 });
}

async function openAgentSettings(page: Page) {
  await page.locator('[data-testid="agent-settings-btn"]').click();
  await page.locator('[data-testid="agent-settings-pop"]').waitFor({ timeout: 10_000 });
}

async function closeAgentSettings(page: Page) {
  await page.locator('[data-testid="agent-settings-btn"]').click();
  await page.waitForTimeout(120);
}

async function setEngineLocal(page: Page) {
  await openAgentSettings(page);
  await page.locator('select[aria-label="Agent engine"]').selectOption('local');
  await closeAgentSettings(page);
}

async function setDial(page: Page, label: 'Guide' | 'Co-Build' | 'Auto-Pilot') {
  await openAgentSettings(page);
  await page.locator('[data-testid="agent-settings-pop"] .agent-opt-dial-btn', { hasText: label }).click();
  await closeAgentSettings(page);
}

async function expandVerifiers(page: Page) {
  const badge = page.locator('[data-testid^="verifier-"]').first();
  if ((await badge.count()) === 0) {
    const toggle = page.locator('[data-testid="agent-verifiers-toggle"]').first();
    if (await toggle.count()) await toggle.click();
  }
}

async function sendPrompt(page: Page, text: string) {
  const input = page.locator('[aria-label="Message Breadbox Agent"]');
  await input.fill(text);
  await page.locator('[data-testid="agent-send-btn"]').click();
}

async function waitProposal(page: Page, timeout = 90_000) {
  await page.locator('[data-testid="agent-proposal-card"]').waitFor({ timeout });
}

async function completeEmailAuth(page: Page, email: string) {
  await page.locator('input[aria-label="Email address"]').waitFor({ timeout: 10_000 });
  await page.locator('input[aria-label="Email address"]').fill(email);
  await page.locator('[data-testid="dev-login-btn"]').click();
  await expect(page.locator('[data-testid="google-auth-card"]')).toHaveCount(0, { timeout: 15_000 });
}

test.describe('Breadbox Agent SDK — unified agentic workbench', () => {
  test('01 agent shell, skill routing, @ mentions and cross-tab persistence', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await openAgentPanel(page);
    await setEngineLocal(page);
    await setDial(page, 'Guide');
    // Mention autocomplete opens on @ and lists real project entities.
    const input = page.locator('[aria-label="Message Breadbox Agent"]');
    await input.fill('Explain a printable mount for @');
    await expect(page.locator('[data-testid="agent-mention-pop"]')).toBeVisible();
    await expect(page.locator('[data-testid="agent-mention-pop"]')).toContainText('@net:');
    await page.keyboard.press('Escape');
    // Guide mode runs read-only through the SDK and loads the CAD Engineer skill.
    await sendPrompt(page, 'Explain how to add a printable mount for my HC-SR04');
    await expect(page.locator('.agent-panel')).toContainText(/Guide mode is read-only/i, { timeout: 30_000 });
    await openAgentSettings(page);
    await expect(page.locator('[data-testid="agent-skill-pill"]').first()).toContainText(/CAD Engineer|Hardware Architect/i, { timeout: 30_000 });
    await closeAgentSettings(page);
    // Re-open mention popover for the shell screenshot.
    await input.fill('Reference @');
    await expect(page.locator('[data-testid="agent-mention-pop"]')).toBeVisible();
    await page.screenshot({ path: resolve(OUT, '01-agent-shell-and-skills.png') });
    await page.keyboard.press('Escape');
    // The same live session persists across DESIGN → WIRE → CODE → SIMULATE.
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await expect(page.locator('[data-testid="agent-panel"]')).toBeVisible();
    await openAgentSettings(page);
    await expect(page.locator('[data-testid="agent-skill-pill"]').first()).toBeVisible();
    await closeAgentSettings(page);
    await page.getByRole('tab', { name: /CODE/i }).click();
    await expect(page.locator('[data-testid="agent-panel"]')).toBeVisible();
    await openAgentSettings(page);
    await expect(page.locator('[data-testid="agent-skill-pill"]').first()).toContainText(/CAD Engineer|Hardware Architect/i);
    await closeAgentSettings(page);
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await page.waitForTimeout(500);
    await expect(page.locator('[data-testid="agent-panel"]')).toBeVisible();
    await page.getByRole('tab', { name: /DESIGN/i }).click();
    expect(errors).toEqual([]);
  });

  test('02 single-part CAD mount proposal with verifiers and Accept & Apply', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await openAgentPanel(page);
    await setEngineLocal(page);
    await setDial(page, 'Co-Build');
    await sendPrompt(page, 'Add a printable mount for my HC-SR04');
    await waitProposal(page);
    await expandVerifiers(page);
    await expect(page.locator('[data-testid="verifier-mechanical"]')).toContainText('PASS');
    await expect(page.locator('[data-testid="verifier-cad"]')).toContainText('PASS');
    await expect(page.locator('[data-testid="agent-tool-card"]').first()).toContainText('get_project_summary');
    // Expand a tool trace card to prove collapsible raw JSON.
    await page.locator('[data-testid="agent-tool-card"]').nth(1).locator('.agent-tool-head').click();
    await page.waitForTimeout(200);
    await expect(page.locator('[data-testid="agent-tool-card"]').nth(1)).toContainText('args');
    // Collapse back and scroll to the staged proposal card for the visual capture.
    await page.locator('[data-testid="agent-tool-card"]').nth(1).locator('.agent-tool-head').click();
    await page.locator('[data-testid="agent-proposal-card"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toContainText('Preview proposal in 3D');
    await page.screenshot({ path: resolve(OUT, '02-single-part-cad-and-wire-fix.png') });
    await page.locator('[data-testid="agent-proposal-card"] button', { hasText: /Accept & Apply/i }).click();
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('.toast, .toast-stack')).toContainText(/applied/i, { timeout: 10_000 }).catch(() => {});
    expect(errors).toEqual([]);
  });

  test('03 full-project Auto-Pilot plan, verifier-gated apply, Undo Run and Stop', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await openAgentPanel(page);
    await setEngineLocal(page);
    await setDial(page, 'Auto-Pilot');
    await sendPrompt(page, 'Build a complete obstacle-avoiding rover using an ESP32 and 2S 18650 pack');
    await expect(page.locator('[data-testid="agent-applied-card"]')).toBeVisible({ timeout: 120_000 });
    if ((await page.locator('[data-testid="agent-plan-card"].is-collapsed').count()) > 0) {
      await page.locator('[data-testid="agent-plan-toggle"]').click();
    }
    await expect(page.locator('[data-testid="agent-plan-card"]')).toContainText(/DESIGN/i);
    await expect(page.locator('[data-testid="agent-plan-card"]')).toContainText(/SIMULATE/i);
    await expect(page.locator('[data-testid="agent-applied-card"] button', { hasText: /Undo Run/i })).toBeVisible();
    await expandVerifiers(page);
    await expect(page.locator('[data-testid="verifier-compile"]')).toContainText('PASS');
    await expect(page.locator('[data-testid="verifier-sim"]')).toContainText('PASS');
    await page.screenshot({ path: resolve(OUT, '03-full-project-autopilot-plan.png') });
    // Undo Run reverts the applied snapshot in one click.
    await page.locator('[data-testid="agent-applied-card"] button', { hasText: /Undo Run/i }).click();
    await expect(page.locator('[data-testid="agent-applied-card"]')).toHaveCount(0, { timeout: 10_000 });
    // Mid-run Stop interrupts an active run cleanly.
    await setDial(page, 'Co-Build');
    await sendPrompt(page, 'Fix the brownout and motor stall with a simulation rollout');
    await page.locator('[data-testid="agent-stop-btn"]').waitFor({ timeout: 10_000 });
    await page.locator('[data-testid="agent-stop-btn"]').click();
    await expect(page.locator('[data-testid="agent-stop-btn"]')).toHaveCount(0, { timeout: 20_000 });
    expect(errors).toEqual([]);
  });

  test('04 CODE mode multi-file patch, real compile PASS and full diff viewer', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await page.getByRole('tab', { name: /CODE/i }).click();
    await page.locator('.ide-shell').waitFor({ timeout: 20_000 });
    await openAgentPanel(page);
    await setEngineLocal(page);
    await setDial(page, 'Co-Build');
    await sendPrompt(page, 'Add PID ramping to the main firmware and compile it');
    await waitProposal(page);
    await expandVerifiers(page);
    await expect(page.locator('[data-testid="verifier-compile"]')).toContainText('PASS');
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toContainText(/1 file|firmware/i);
    await page.locator('[data-testid="agent-tool-card"]', { hasText: 'vfs_patch' }).first().locator('.agent-tool-head').click();
    await page.waitForTimeout(200);
    await expect(page.locator('[data-testid="agent-tool-card"]', { hasText: 'vfs_patch' }).first()).toContainText('args');
    await page.locator('[data-testid="agent-tool-card"]', { hasText: 'vfs_patch' }).first().locator('.agent-tool-head').click();
    await page.locator('[data-testid="agent-proposal-card"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.screenshot({ path: resolve(OUT, '04-code-vibecoding-diff-verify.png') });
    await page.locator('[data-testid="agent-proposal-card"] button', { hasText: /Inspect Full Diff/i }).click();
    await expect(page.locator('[data-testid="agent-diff-modal"]')).toBeVisible();
    await expect(page.locator('[data-testid="diff-code"]')).toContainText('+');
    await page.screenshot({ path: resolve(OUT, '04b-code-full-diff.png') });
    await page.locator('[data-testid="agent-diff-modal"] .modal-head .mini-icon').click();
    expect(errors).toEqual([]);
  });

  test('05 SIMULATE sim-debugger closed loop clears brownout faults', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'Obstacle-Avoiding Rover');
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await page.waitForTimeout(900);
    await openAgentPanel(page);
    await setEngineLocal(page);
    await setDial(page, 'Co-Build');
    await sendPrompt(page, 'Fix the brownout and motor stall with a simulation rollout');
    await waitProposal(page, 120_000);
    await expandVerifiers(page);
    await expect(page.locator('[data-testid="verifier-sim"]')).toContainText('PASS');
    await expect(page.locator('[data-testid="verifier-erc"]')).toContainText('PASS');
    await expect(page.locator('[data-testid="agent-tool-card"]', { hasText: 'disconnect_net' }).first()).toBeVisible();
    await expect(page.locator('[data-testid="agent-tool-card"]', { hasText: 'run_sim_rollout' }).first()).toBeVisible();
    await page.screenshot({ path: resolve(OUT, '05-sim-debugger-closed-loop.png') });
    await page.locator('[data-testid="agent-proposal-card"] button', { hasText: /Accept & Apply/i }).click();
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(800);
    await expect(page.locator('.fault-pill')).toContainText('0 Faults', { timeout: 15_000 });
    await page.screenshot({ path: resolve(OUT, '05b-sim-debugger-after-fix.png') });
    expect(errors).toEqual([]);
  });

  test('06 RL Trainer guest auth gate preserves context and verified job proposal card', async ({ browser }) => {
    const errors: string[] = [];
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'IoT Smart Plant Waterer');
    await openAgentPanel(page);
    await setEngineLocal(page);
    await setDial(page, 'Co-Build');
    await sendPrompt(page, 'Train an RL policy and export policy_weights.h');
    await expect(page.locator('[data-testid="agent-rl-auth-gate"]')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('[data-testid="agent-skill-pill"]').first()).toContainText(/RL Trainer/i);
    await page.screenshot({ path: resolve(OUT, '06-rl-skill-and-auth-gate.png') });
    // Verify email inline; the pending RL prompt resumes automatically with context intact.
    await page.locator('[data-testid="agent-rl-auth-gate"] button', { hasText: /Sign in with Google/i }).click();
    await completeEmailAuth(page, uniq('agentrl'));
    await expect(page.locator('[data-testid="agent-rl-card"]')).toBeVisible({ timeout: 90_000 });
    await expect(page.locator('[data-testid="agent-proposal-card"]')).toContainText(/policy_weights\.h|CODE/i);
    await expect(page.locator('[data-testid="verifier-compile"]')).toContainText('PASS');
    await page.locator('[data-testid="agent-rl-card"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.screenshot({ path: resolve(OUT, '06b-rl-verified-job-proposal.png') });
    expect(errors).toEqual([]);
    await ctx.close();
  });
});
