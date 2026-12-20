import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(process.cwd(), 'test-results/qa-screenshots');
mkdirSync(OUT, { recursive: true });
const clicked: Array<{ mode: string; label: string }> = [];

async function recordClick(page: Page, mode: string, locator: any, label: string, opts: { timeout?: number } = {}) {
  if (!(await locator.count().catch(() => 0))) return false;
  try {
    await locator.first().click({ timeout: opts.timeout ?? 1500 });
    clicked.push({ mode, label });
    await page.waitForTimeout(90);
    return true;
  } catch {
    return false;
  }
}

async function openTemplate(page: Page, name: string) {
  await page.goto('/');
  await page.locator('.starter-card').first().waitFor({ timeout: 20_000 });
  await page.locator('.starter-card', { hasText: name }).first().click();
  await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
  await page.waitForTimeout(1100);
}

test.describe('QA — control sweep across every mode', () => {
  test('DESIGN + WIRE + CODE + SIMULATE safe control sweep with zero errors', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', async (d) => {
      errors.push(`unexpected dialog: ${d.message()}`);
      await d.dismiss();
    });
    await openTemplate(page, 'IoT Smart Plant Waterer');
    // ── Top bar & global controls ──
    await recordClick(page, 'topbar', page.locator('.topbar button[title*="Back to Dashboard"]'), 'Back to Dashboard');
    await page.waitForTimeout(500);
    await page.locator('.wr-recent-row, .recent-row, .mw-recent-row').first().click();
    await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
    await page.waitForTimeout(800);
    await recordClick(page, 'topbar', page.locator('.topbar button[aria-label="Open project menu"]'), 'Project menu');
    for (const item of ['Preferences', 'Keyboard Shortcuts', 'Units: Metric (mm)', 'Classroom', 'New Project']) {
      const menuItem = page.locator('.file-menu button', { hasText: item }).first();
      if (await menuItem.count()) {
        await recordClick(page, 'topbar', menuItem, item);
        await page.waitForTimeout(300);
        // Close any modal opened by the menu item
        const close = page.locator('.modal-head .mini-icon, .modal-close, .auth-close').first();
        if (await close.count()) await close.click({ timeout: 1000 }).catch(() => {});
        await page.keyboard.press('Escape');
        await page.waitForTimeout(200);
        if (!(await page.locator('.topbar').count())) {
          await page.goto('/');
          await page.locator('.starter-card').first().waitFor({ timeout: 20_000 });
          await page.locator('.starter-card', { hasText: 'IoT Smart Plant Waterer' }).first().click();
          await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
          await page.waitForTimeout(900);
        }
        await recordClick(page, 'topbar', page.locator('.topbar button[aria-label="Open project menu"]'), 'Project menu');
      }
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    // Ensure we are in workspace on the template
    if (!(await page.locator('.ws-stage, .ide-shell').count())) {
      await page.goto('/');
      await page.locator('.starter-card').first().waitFor({ timeout: 20_000 });
      await page.locator('.starter-card', { hasText: 'IoT Smart Plant Waterer' }).first().click();
      await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
      await page.waitForTimeout(900);
    }
    await recordClick(page, 'topbar', page.locator('.topbar .fault-pill, .topbar button[title*="Fault"]'), 'Faults badge');
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');

    // ── DESIGN controls ──
    await page.getByRole('tab', { name: /DESIGN/i }).click();
    await page.waitForTimeout(700);
    for (const v of ['Top', 'Front', 'Right', 'Back', 'Left', 'Iso']) {
      await recordClick(page, 'design', page.locator('.viewcube-btns button', { hasText: new RegExp(`^${v}$`) }), `ViewCube ${v}`);
      await page.waitForTimeout(180);
    }
    for (const layer of ['X-Ray Chassis', 'Pin Labels', 'Sensor Cones']) {
      await recordClick(page, 'design', page.locator('.layers-card label, .layers-card div', { hasText: layer }), `Layer ${layer}`);
      await recordClick(page, 'design', page.locator('.layers-card label, .layers-card div', { hasText: layer }), `Layer ${layer} (off)`);
    }
    // Select a component via outliner for inspector controls
    await recordClick(page, 'design', page.locator('.card-tab', { hasText: /Outliner/i }), 'Outliner tab');
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await page.waitForTimeout(250);
    for (const label of ['X position in millimetres', 'Y position in millimetres', 'Z position in millimetres']) {
      const input = page.locator(`input[aria-label="${label}"]`);
      if (await input.count()) {
        await input.fill(label.startsWith('Z') ? '5' : '12');
        await input.press('Tab');
        clicked.push({ mode: 'design', label });
        await page.waitForTimeout(120);
      }
    }
    for (const tool of ['Select', 'Move', 'Rotate', 'Wire', 'Measure', 'Delete']) {
      if (tool === 'Delete') continue; // destructive on selected component
      await recordClick(page, 'design', page.locator('.tool-btn', { hasText: new RegExp(tool, 'i') }), `Tool ${tool}`);
      await page.waitForTimeout(120);
    }
    await recordClick(page, 'design', page.locator('.tool-btn', { hasText: /Select/i }), 'Tool Select');
    for (const tb of ['Drop to Floor', 'Frame', 'Mirror', 'Duplicate', 'Reset Rot', 'Rotate 90°', 'Baseplate', 'Enclosure']) {
      const btn = page.locator('.design-toolbar button', { hasText: new RegExp(tb.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') });
      if (await btn.count()) {
        await btn.first().click({ timeout: 1500 }).catch(() => {});
        clicked.push({ mode: 'design', label: `Toolbar ${tb}` });
        await page.waitForTimeout(tb === 'Baseplate' || tb === 'Enclosure' ? 900 : 180);
      }
    }
    await recordClick(page, 'design', page.locator('.tool-btn', { hasText: /Select/i }), 'Tool Select');
    await recordClick(page, 'design', page.locator('.outliner-row button[title="Rename"]'), 'Outliner rename');
    await page.keyboard.press('Escape');
    await recordClick(page, 'design', page.locator('.outliner-row button[title="Hide"]'), 'Outliner hide');
    await recordClick(page, 'design', page.locator('.outliner-row button[title="Show"]'), 'Outliner show');
    await recordClick(page, 'design', page.locator('.outliner-row button[title="Lock position"]'), 'Outliner lock');
    await recordClick(page, 'design', page.locator('.outliner-row button[title="Unlock"]'), 'Outliner unlock');
    await recordClick(page, 'design', page.locator('.topbar button[title*="Undo"]'), 'Undo');
    await recordClick(page, 'design', page.locator('.topbar button[title*="Redo"]'), 'Redo');
    // Export Kit tabs
    await recordClick(page, 'design', page.locator('.topbar button', { hasText: /Export Kit/i }), 'Export Kit');
    await page.waitForTimeout(600);
    for (const tab of ['BOM', 'STLs', 'Wiring', 'Flash', 'Policy']) {
      const t = page.locator('.export-tab', { hasText: new RegExp(tab, 'i') }).first();
      if (await t.count()) {
        await t.click({ timeout: 1500 }).catch(() => {});
        clicked.push({ mode: 'design', label: `Export tab ${tab}` });
        await page.waitForTimeout(250);
      }
    }
    const exportClose = page.locator('.export-close').first();
    if (await exportClose.count()) await exportClose.click({ timeout: 2000, force: true }).catch(() => {});
    await page.waitForTimeout(300);
    if (await page.locator('.export-backdrop').count()) await page.locator('.export-backdrop').click({ position: { x: 8, y: 8 }, timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(350);

    // ── WIRE controls ──
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(800);
    await recordClick(page, 'wire', page.locator('.wire-mode-chip button', { hasText: /Auto-Arrange/i }), 'Auto-Arrange 2D');
    await page.waitForTimeout(500);
    const swatches = page.locator('.wire-bar .wire-swatch');
    const swatchCount = Math.min(4, await swatches.count());
    for (let i = 0; i < swatchCount; i++) {
      await swatches.nth(i).click({ timeout: 1200 }).catch(() => {});
      clicked.push({ mode: 'wire', label: `Wire color ${i + 1}` });
    }
    for (const label of ['Snap to Pins', 'Wire Style|Orthogonal', 'Auto-Route']) {
      const btn = page.locator('.wire-bar label', { hasText: new RegExp(label, 'i') }).first();
      if (await btn.count()) {
        await btn.click({ timeout: 1200 }).catch(() => {});
        clicked.push({ mode: 'wire', label: `Wire toggle ${label}` });
        await btn.click({ timeout: 1200 }).catch(() => {});
        await page.waitForTimeout(120);
      }
    }
    const filterInput = page.locator('input[placeholder*="Filter pins"], input[aria-label*="Filter pins"]').first();
    if (await filterInput.count()) {
      await filterInput.fill('D7');
      clicked.push({ mode: 'wire', label: 'Netlist filter' });
      await filterInput.fill('');
    }
    await recordClick(page, 'wire', page.locator('.card-tab', { hasText: /AI Assistant/i }), 'Wire AI Assistant tab');
    await recordClick(page, 'wire', page.locator('.card-tab', { hasText: /Inspector/i }), 'Wire Inspector tab');

    // ── CODE controls ──
    await page.getByRole('tab', { name: /CODE/i }).click();
    await page.locator('.ide-shell').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(900);
    for (const tab of ['Explorer', 'Libraries', 'Boards']) {
      await recordClick(page, 'code', page.locator('.ide-side-tab', { hasText: tab }), `Left tab ${tab}`);
      await page.waitForTimeout(250);
    }
    await recordClick(page, 'code', page.locator('.ide-side-tab', { hasText: 'Explorer' }), 'Left tab Explorer');
    for (const rightTab of ['AI Agent', 'Live 3D Pin Ref', 'Hardware USB', 'AI Agent']) {
      await recordClick(page, 'code', page.locator('.ide-side-tab', { hasText: rightTab }), `Right tab ${rightTab}`);
      await page.waitForTimeout(400);
    }
    for (const wb of ['Problems', 'Serial Monitor', 'Serial Plotter', 'Logic Analyzer', 'Debugger', 'Build & Output']) {
      await recordClick(page, 'code', page.locator('.wb-tab', { hasText: wb }), `Workbench tab ${wb}`);
      await page.waitForTimeout(150);
    }
    await recordClick(page, 'code', page.locator('.ide-file-tabs button', { hasText: 'breadbox_pins.h' }), 'Open breadbox_pins.h');
    await recordClick(page, 'code', page.locator('.ide-file-tabs button', { hasText: 'main.cpp' }), 'Open main.cpp');
    await recordClick(page, 'code', page.locator('.ide-file-tabs button', { hasText: /Split/ }), 'Toggle Split/Diff');
    await recordClick(page, 'code', page.locator('.ide-file-tabs button', { hasText: /Split/ }), 'Toggle Split/Diff off');
    await recordClick(page, 'code', page.locator('.ide-actions button', { hasText: /Format/i }), 'Format code');
    const boardSel = page.locator('select[aria-label="Target board switcher"]');
    if (await boardSel.count()) {
      const vals = await boardSel.locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
      if (vals.length > 1) {
        await boardSel.selectOption(vals[1]);
        clicked.push({ mode: 'code', label: 'Board switcher' });
        await page.waitForTimeout(500);
        await boardSel.selectOption(vals[0]);
        await page.waitForTimeout(400);
      }
    }
    const fwSel = page.locator('select[aria-label="Framework and language selector"]');
    if (await fwSel.count()) {
      const vals = await fwSel.locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
      if (vals.length > 1) {
        await fwSel.selectOption(vals[1]);
        clicked.push({ mode: 'code', label: 'Framework switcher' });
        await page.waitForTimeout(500);
        await fwSel.selectOption(vals[0]);
        await page.waitForTimeout(300);
      }
    }
    await page.locator('.ide-shell').screenshot({ path: resolve(OUT, '25-code-control-sweep.png') });

    // ── SIMULATE controls ──
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await page.waitForTimeout(1600);
    await recordClick(page, 'simulate', page.getByTestId('sim-tab-scenarios'), 'Scenarios subtab');
    await page.waitForTimeout(350);
    await recordClick(page, 'simulate', page.locator('.sim-subswitch button', { hasText: 'Bench Test' }), 'Bench Test subtab');
    await page.waitForTimeout(450);
    const arenaAccordion = page.locator('.sim-accordion-head', { hasText: /Arena Sandbox/i });
    if (await arenaAccordion.count()) {
      await recordClick(page, 'simulate', arenaAccordion, 'Expand Arena Sandbox accordion');
      await page.waitForTimeout(250);
    }
    const arenaTab = page.locator('.sim-left-tabs [role="tab"]', { hasText: /Arena & Pose/i });
    if (await arenaTab.count()) await recordClick(page, 'simulate', arenaTab, 'Arena & Pose tab');
    for (const tool of ['Select', 'Poke', 'Wall', 'Box', 'Cylinder', 'Ramp', 'Carpet', 'Gravel', 'Line', 'Delete', 'Select']) {
      await recordClick(page, 'simulate', page.locator('.arena-tool', { hasText: new RegExp(`^${tool}$`) }), `Arena tool ${tool}`);
      await page.waitForTimeout(80);
    }
    await recordClick(page, 'simulate', page.locator('.arena-panel button', { hasText: 'Default course' }), 'Arena default course');
    await recordClick(page, 'simulate', page.locator('.arena-panel button', { hasText: 'Clear arena' }), 'Arena clear');
    await recordClick(page, 'simulate', page.locator('.arena-panel button', { hasText: 'Default course' }), 'Arena default course restore');
    for (const cam of ['Orbit', 'Follow', 'Top-Down', 'Sensor POV', 'Orbit']) {
      await recordClick(page, 'simulate', page.locator('.sim-toolbar .sim-seg', { hasText: cam }), `Camera ${cam}`);
      await page.waitForTimeout(120);
    }
    for (const sp of ['0.25×', '1×', '2×', '4×', '1×']) {
      await recordClick(page, 'simulate', page.locator('.sim-toolbar .sim-seg', { hasText: sp }), `Speed ${sp}`);
    }
    await recordClick(page, 'simulate', page.locator('.sim-toolbar .sim-toggle', { hasText: 'Domain Rand' }), 'Domain Rand');
    await recordClick(page, 'simulate', page.locator('.sim-toolbar .sim-toggle', { hasText: 'Domain Rand' }), 'Domain Rand off');
    await recordClick(page, 'simulate', page.getByTestId('sim-low-power-btn'), 'Low-Power');
    await recordClick(page, 'simulate', page.getByTestId('sim-low-power-btn'), 'Low-Power off');
    const pauseBtn = page.locator('.sim-toolbar .sim-play-btn');
    if (await pauseBtn.count()) {
      await pauseBtn.click({ timeout: 1200 }).catch(() => {});
      clicked.push({ mode: 'simulate', label: 'Play/Pause' });
      await page.waitForTimeout(250);
      await recordClick(page, 'simulate', page.locator('.sim-toolbar button', { hasText: /^Step$/ }), 'Step');
      await recordClick(page, 'simulate', page.locator('.sim-toolbar button', { hasText: /Reset/ }), 'Reset sim');
      await recordClick(page, 'simulate', page.locator('.sim-toolbar .sim-play-btn'), 'Play');
    }
    const soc = page.locator('input[aria-label="Battery starting state of charge"]');
    if (await soc.count()) {
      await soc.fill('50');
      clicked.push({ mode: 'simulate', label: 'Battery SoC slider' });
    }
    for (const teleTab of ['Pins & Logic', 'Serial / UART', 'Power & Rails']) {
      await recordClick(page, 'simulate', page.getByTestId('sim-telemetry-panel').locator('[role="tab"]', { hasText: teleTab }), `Telemetry tab ${teleTab}`);
    }
    await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    await page.waitForTimeout(350);
    await page.screenshot({ path: resolve(OUT, '26-simulate-control-sweep.png') });

    writeFileSync(resolve(OUT, 'qa-control-sweep.json'), JSON.stringify({ clickedCount: clicked.length, clicked, errors }, null, 2));
    expect(clicked.length).toBeGreaterThan(45);
    expect(errors).toEqual([]);
  });
});
