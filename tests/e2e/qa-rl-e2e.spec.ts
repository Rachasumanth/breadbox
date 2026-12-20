import { test, expect, type Page } from '@playwright/test';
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

async function openRlStudio(page: Page) {
  await page.getByRole('tab', { name: /SIMULATE/i }).click();
  await page.getByTestId('sim-tab-rl').waitFor({ timeout: 20_000 });
  await page.getByTestId('sim-tab-rl').click();
  await page.locator('.rl-studio').waitFor({ timeout: 15_000 });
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

test.describe('QA — real tiny RL training, detached persistence, artifacts & browser inference', () => {
  test('Guest RL Studio is gated in UI and server-side', async ({ browser }) => {
    const errors: string[] = [];
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'Obstacle-Avoiding Rover');
    await openRlStudio(page);
    await expect(page.getByTestId('rl-auth-gate')).toBeVisible();
    await expect(page.getByTestId('rl-auth-gate')).toContainText(/Email verification required/i);
    const status = await page.evaluate(async () => {
      const r = await fetch('/api/rl/jobs', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      return r.status;
    });
    expect([401, 403]).toContain(status);
    await page.screenshot({ path: resolve(OUT, '21-rl-guest-gate.png') });
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('Verified tiny PPO run survives browser close, exports ONNX + MCU weights, compiles weights and loads policy in 3D sandbox', async ({ browser }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await openTemplate(page, 'Obstacle-Avoiding Rover');
    // Email-only auth + guest project migration
    await page.locator('.topbar button[title*="Share"]').click();
    await completeEmailAuth(page, uniq('qarl'));
    await page.locator('.share-modal').waitFor({ timeout: 20_000 });
    await page.locator('.share-modal .modal-head .mini-icon').click();
    await page.waitForTimeout(400);
    await openRlStudio(page);
    await expect(page.locator('.rl-head .pill')).toContainText(/RL Backend: Connected/i, { timeout: 15_000 });
    await expect(page.getByTestId('rl-auth-gate')).toHaveCount(0);
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    // Configure tiny fast budget: 1024 timesteps, 1 env
    const selects = page.locator('.rl-hp-grid select');
    await selects.nth(0).selectOption('1024');
    await selects.nth(1).selectOption('1');
    await page.locator('.rl-launch-btn').click();
    await expect(page.locator('.rl-job-card, .rl-status').first()).toBeVisible({ timeout: 20_000 });
    // Identify job id from persisted active job / API
    await expect.poll(async () => page.evaluate(() => localStorage.getItem('breadbox.rl.activeJob')), { timeout: 15_000 }).toBeTruthy();
    const jobId = await page.evaluate(() => localStorage.getItem('breadbox.rl.activeJob')!);
    expect(jobId).toMatch(/^rl_/);
    // Live WebSocket metrics arrive in UI
    await expect.poll(async () => page.locator('.rl-job-stats').innerText(), { timeout: 60_000 }).not.toContain('reward —');
    await expect(page.locator('.rl-progress-row')).toContainText(/steps/);
    await page.waitForTimeout(400);
    await page.screenshot({ path: resolve(OUT, '22-rl-live-training.png') });
    const state = await ctx.storageState();
    const beforeClose = await page.evaluate(async (id) => {
      const r = await fetch(`/api/rl/jobs/${id}`, { credentials: 'include' });
      const j = await r.json();
      return { status: j.job?.status, step: j.job?.step ?? 0 };
    }, jobId);
    // Close the browser completely while the detached job is still running.
    await ctx.close();
    await new Promise((r) => setTimeout(r, 2500));

    // Reopen with the same session storage state and reconnect to the running/completed job.
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: state });
    const page2 = await ctx2.newPage();
    page2.on('pageerror', (e) => errors.push(e.message));
    await page2.goto('/');
    await page2.locator('.wr-recent-row, .recent-row, .mw-recent-row').first().waitFor({ timeout: 20_000 });
    await page2.locator('.wr-recent-row, .recent-row, .mw-recent-row', { hasText: /rover_v1/i }).first().click();
    await page2.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
    await page2.waitForTimeout(900);
    await openRlStudio(page2);
    // Reconnect to the persisted job (active job auto-selected from localStorage, or click history row)
    await expect.poll(async () => page2.locator('.rl-job-card').count(), { timeout: 20_000 }).toBeGreaterThan(0);
    await expect(page2.locator('.rl-status')).toContainText(/completed|running|paused/i, { timeout: 15_000 });
    await expect.poll(async () => page2.locator('.rl-status').innerText(), { timeout: 90_000 }).toBe('completed');
    const after = await page2.evaluate(async (id) => {
      const r = await fetch(`/api/rl/jobs/${id}`, { credentials: 'include' });
      const j = await r.json();
      return { status: j.job?.status, step: j.job?.step ?? 0, artifacts: (j.artifacts ?? []).map((a: any) => a.name) };
    }, jobId);
    expect(after.status).toBe('completed');
    expect(after.step).toBeGreaterThanOrEqual(beforeClose.step);
    expect(after.step).toBe(1024);
    for (const name of ['policy.onnx', 'policy.json', 'policy_weights.h', 'firmware_bundle.zip']) {
      expect(after.artifacts).toContain(name);
    }
    await expect(page2.locator('.rl-artifacts')).toContainText('policy.onnx');
    await expect(page2.locator('.rl-artifacts')).toContainText('policy_weights.h');
    await page2.locator('.rl-artifacts').scrollIntoViewIfNeeded();
    await page2.waitForTimeout(400);
    await page2.screenshot({ path: resolve(OUT, '23-rl-reconnected-artifacts.png') });

    // Verify ONNX binary + MCU header compile cleanly in CODE (real compiler).
    const artifacts = await page2.evaluate(async (id) => {
      const onnxRes = await fetch(`/api/rl/jobs/${id}/artifacts/policy.onnx`, { credentials: 'include' });
      const onnx = new Uint8Array(await onnxRes.arrayBuffer());
      const header = await (await fetch(`/api/rl/jobs/${id}/artifacts/policy_weights.h`, { credentials: 'include' })).text();
      const projects = await (await fetch('/api/projects', { credentials: 'include' })).json();
      const proj = await (await fetch(`/api/projects/${projects.projects[0].id}`, { credentials: 'include' })).json();
      const doc = proj.project;
      const boardId = doc.firmware.activeBoardId ?? 'uno';
      doc.firmware.files[`firmware/${boardId}/include/policy_weights.h`] = header;
      const mainPath = Object.keys(doc.firmware.files).find((p) => /src\/main\.cpp$/.test(p)) ?? `firmware/${boardId}/src/main.cpp`;
      doc.firmware.files[mainPath] = `#include "policy_weights.h"\nvoid setup(){ Serial.begin(9600); Serial.println(bb_layer_dims[0]); }\nvoid loop(){}\n`;
      const comp = await (await fetch('/compile', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc, boardInstanceId: boardId, language: 'cpp', framework: 'arduino' }) })).json();
      return { onnxBytes: onnx.length, onnxMagic: Array.from(onnx.slice(0, 4)), headerLen: header.length, compileOk: !!comp.success, compileErr: comp.error ?? comp.diagnostics?.[0]?.message ?? null };
    }, jobId);
    expect(artifacts.onnxBytes).toBeGreaterThan(500);
    expect(artifacts.headerLen).toBeGreaterThan(500);
    expect(artifacts.compileOk).toBe(true);

    // Load trained ONNX policy into the client 3D sandbox and run live physics steps.
    await page2.locator('.rl-job-actions button', { hasText: /Load Checkpoint in 3D Sim/i }).click();
    await expect(page2.locator('.sim-toolbar')).toBeVisible({ timeout: 15_000 });
    await expect(page2.locator('.sim-controller-chip')).toContainText(/Policy:/i, { timeout: 30_000 });
    await page2.waitForTimeout(1800);
    const simText = await page2.locator('.sim-layer').innerText();
    expect(simText).not.toContain('NaN');
    expect(simText).not.toContain('Infinity');
    await expect(page2.getByTestId('error-boundary')).toHaveCount(0);
    await page2.screenshot({ path: resolve(OUT, '24-rl-policy-in-sandbox.png') });
    expect(errors).toEqual([]);
    await ctx2.close();
  });
});
