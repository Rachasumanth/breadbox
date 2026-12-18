import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(process.cwd(), 'test-results/design-e2e');
mkdirSync(OUT, { recursive: true });

async function openBlank(page: Page) {
  await page.goto('/');
  await page.waitForSelector?.('.starter-card');
  await page.locator('.starter-card.is-blank').waitFor({ timeout: 20_000 });
  await page.locator('.starter-card.is-blank').click();
  await page.locator('.scene canvas').waitFor({ timeout: 20_000 });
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

async function openOutliner(page: Page) {
  await page.locator('.card-tab', { hasText: /Outliner/i }).first().click();
  await page.waitForTimeout(200);
}

async function selectOutliner(page: Page, text: RegExp) {
  await openOutliner(page);
  await page.locator('.outliner-row', { hasText: text }).first().click();
  await page.waitForTimeout(250);
}

function validateStl(file: string) {
  const buf = readFileSync(file);
  expect(buf.length).toBeGreaterThan(84);
  const tris = buf.readUInt32LE(80);
  expect(tris).toBeGreaterThan(0);
  expect(buf.length).toBe(84 + tris * 50);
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

test.describe('DESIGN mode — 3D Hardware & Printable CAD Studio', () => {
  test('01 market scale comparison', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    for (const name of ['Arduino Uno', 'Raspberry Pi Pico', 'ESP32', 'SG90', 'TT Yellow Gear']) await addPart(page, name);
    // Deselect and frame everything
    await page.mouse.click(1040, 760);
    await page.waitForTimeout(200);
    await page.locator('.design-toolbar button', { hasText: /Frame/i }).click();
    await page.waitForTimeout(800);
    await selectOutliner(page, /Arduino Uno/i);
    const unoDims = await page.locator('.inspector').innerText();
    expect(unoDims).toContain('68.6 × 53.4 × 15.0 mm');
    await selectOutliner(page, /Raspberry Pi Pico/i);
    const picoDims = await page.locator('.inspector').innerText();
    expect(picoDims).toContain('51.0 × 21.0 × 12.5 mm');
    expect(unoDims).toContain('4 × Ø3.2 mm');
    // Deselect so the full lineup is visible
    await page.mouse.click(1040, 760);
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(OUT, '01-market-scale-comparison.png') });
    expect(errors).toEqual([]);
  });

  test('02 beginner gizmo, mm HUD and drop-to-floor', async ({ page }) => {
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await openOutliner(page);
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await page.locator('.tool-btn', { hasText: /Move/i }).click();
    await page.waitForTimeout(400);
    const xIn = page.locator('input[aria-label="X position in millimetres"]');
    const zIn = page.locator('input[aria-label="Z position in millimetres"]');
    const beforeX = Number(await xIn.inputValue());
    const canvas = page.locator('.scene canvas');
    const box = (await canvas.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 80, cy + 35, { steps: 8 });
    await page.waitForTimeout(200);
    const hud = await page.locator('.scene-hud').first().innerText();
    expect(hud).toMatch(/X: .* mm \| Y: .* mm \| Z: .* mm/);
    await page.mouse.up();
    await page.waitForTimeout(400);
    const afterX = Number(await xIn.inputValue());
    expect(Math.abs(afterX - beforeX)).toBeGreaterThan(5);
    // Elevate and Drop to Floor (D)
    await zIn.fill('30');
    await zIn.press('Tab');
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await page.waitForTimeout(200);
    await page.keyboard.press('d');
    await page.waitForTimeout(350);
    expect(await zIn.inputValue()).toBe('0');
    // Rotate gizmo + live degree HUD
    await page.locator('.tool-btn', { hasText: /Rotate/i }).click();
    await page.waitForTimeout(300);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 45, cy, { steps: 5 });
    await page.waitForTimeout(200);
    const degHud = await page.locator('.scene-hud').first().innerText();
    expect(degHud).toContain('°');
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect(Number(await page.locator('input[aria-label="RY rotation in degrees"]').inputValue())).not.toBe(0);
    await page.screenshot({ path: resolve(OUT, '02-beginner-gizmo-and-snap.png') });
  });

  test('03 wire sync 2D → 3D', async ({ page }) => {
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'L298N');
    await addPart(page, 'TT Yellow Gear');
    await openOutliner(page);
    const ids = await page.evaluate(() => Array.from(document.querySelectorAll('.outliner-row')).map((e) => e.textContent ?? ''));
    expect(ids.length).toBeGreaterThanOrEqual(3);
    // Wire in 2D WIRE mode
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(900);
    const compIds = await page.locator('.w2d-comp').evaluateAll((els) => els.map((e) => e.getAttribute('data-component-id')!));
    const motor = compIds.find((i) => i.startsWith('tt'))!;
    const driver = compIds.find((i) => i.startsWith('l298n'))!;
    const clickPin = async (cid: string, pin: string) => {
      await page.locator(`.w2d-comp[data-component-id="${cid}"] .w2d-pin-hit[data-pin-id="${pin}"]`).dispatchEvent('pointerdown', { button: 0, bubbles: true });
      await page.waitForTimeout(200);
    };
    await clickPin(motor, 'M+');
    await clickPin(driver, 'OUT1');
    await clickPin(motor, 'M-');
    await clickPin(driver, 'OUT2');
    await page.waitForTimeout(400);
    await expect(page.locator('.w2d-wire')).toHaveCount(2);
    // Back to DESIGN: canonical wires render as 3D jumper cables
    await page.getByRole('tab', { name: /DESIGN/i }).click();
    await page.waitForTimeout(1200);
    await expect(page.locator('.scene')).toHaveAttribute('data-scene-wires', '2');
    // Moving a component recomputes wires live
    await openOutliner(page);
    await page.locator('.outliner-row', { hasText: /L298N/i }).first().click();
    await page.waitForTimeout(200);
    const xIn = page.locator('input[aria-label="X position in millimetres"]');
    await xIn.fill('35');
    await xIn.press('Tab');
    await page.waitForTimeout(600);
    await expect(page.locator('.scene')).toHaveAttribute('data-scene-wires', '2');
    await page.screenshot({ path: resolve(OUT, '03-wire-sync-2d-to-3d.png') });
  });

  test('04 viewport toggles and ViewCube', async ({ page }) => {
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'HC-SR04');
    await page.locator('.design-toolbar button', { hasText: /Baseplate/i }).click();
    await page.waitForTimeout(1800);
    // Toggle layers on
    await page.locator('.layers-card').getByText('X-Ray Chassis').click();
    await page.locator('.layers-card').getByText('Sensor Cones').click();
    await page.locator('.layers-card').getByText('Pin Labels').click();
    await page.locator('.layers-card').getByText('Pin Labels').click();
    await page.waitForTimeout(400);
    await page.locator('.viewcube-btns button, .viewcube-btns button', { hasText: /^Top$/ }).first().click();
    await page.waitForTimeout(700);
    await page.locator('.viewcube-btns button', { hasText: /^Iso$/ }).click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: resolve(OUT, '04-viewport-toggles.png') });
  });

  test('05 measure and outliner', async ({ page }) => {
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'SG90');
    await page.locator('.tool-btn', { hasText: /Measure/i }).click();
    const box = (await page.locator('.scene canvas').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.55);
    await page.waitForTimeout(200);
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.6);
    await page.waitForTimeout(400);
    await expect(page.getByTestId('measure-readout')).toContainText('mm');
    const readout = await page.getByTestId('measure-readout').innerText();
    expect(readout).toMatch(/mm · ΔX .* ΔY .* ΔZ/);
    // Outliner: rename, visibility, lock, delete, undo/redo
    await openOutliner(page);
    const row = page.locator('.outliner-row', { hasText: /SG90/i }).first();
    await row.locator('button[title="Rename"]').click();
    const renameInput = page.locator('.outliner-rename-input');
    await renameInput.fill('Arm Servo');
    await renameInput.press('Enter');
    await page.waitForTimeout(250);
    await expect(page.locator('.outliner')).toContainText('Arm Servo');
    const renamedRow = page.locator('.outliner-row', { hasText: /Arm Servo/i }).first();
    await renamedRow.locator('button[title="Hide"]').click();
    await page.waitForTimeout(200);
    await renamedRow.locator('button[title="Show"]').click();
    await page.waitForTimeout(200);
    await page.locator('.outliner-row', { hasText: /Arduino Uno/i }).first().click();
    await page.waitForTimeout(200);
    await page.locator('.tool-btn', { hasText: /Delete/i }).click();
    await page.waitForTimeout(400);
    await expect(page.locator('.outliner')).not.toContainText('Arduino Uno R3');
    const undoBtn = page.locator('.topbar button[title*="Undo"], .topbar button[aria-label*="Undo"]').first();
    await undoBtn.click();
    await page.waitForTimeout(400);
    await expect(page.locator('.outliner')).toContainText('Arduino Uno');
    const redoBtn = page.locator('.topbar button[title*="Redo"], .topbar button[aria-label*="Redo"]').first();
    await redoBtn.click();
    await page.waitForTimeout(300);
    await undoBtn.click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(OUT, '05-measure-and-outliner.png') });
  });

  test('06 printable CAD generator and X-Ray', async ({ page }) => {
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'HC-SR04');
    await addPart(page, 'TT Yellow Gear');
    await page.locator('.design-toolbar button', { hasText: /Baseplate/i }).click();
    await page.waitForTimeout(2000);
    await page.locator('.design-toolbar button', { hasText: /Enclosure/i }).click();
    await page.waitForTimeout(2000);
    // Add PCB standoffs from the Chassis & Print quick-add group
    await page.getByRole('button', { name: 'Parts', exact: true }).first().click();
    await page.waitForTimeout(250);
    await page.locator('.cad-quick-btn', { hasText: /PCB Standoffs/i }).click();
    await page.waitForTimeout(2000);
    // Select the baseplate and verify printability report
    await openOutliner(page);
    await page.locator('.cad-outliner-row', { hasText: /Rover Baseplate|Baseplate/i }).first().click();
    await page.waitForTimeout(400);
    const insp = await page.locator('.inspector').innerText();
    expect(insp).toContain('Printability Report');
    expect(insp).toContain('PASS');
    expect(insp).toContain('manifold-3d');
    await page.locator('.viewcube-btns button', { hasText: /^Iso$/ }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: resolve(OUT, '06b-ai-printable-cad-solid.png') });
    await page.locator('.layers-card').getByText('X-Ray Chassis').click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: resolve(OUT, '06-ai-printable-cad-and-xray.png') });
  });

  test('07 export STL and validate watertight mesh', async ({ page }) => {
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'L298N');
    await addPart(page, 'TT Yellow Gear');
    await page.locator('.topbar button', { hasText: /Export Kit/i }).click();
    await page.waitForTimeout(1200);
    await page.locator('.export-tab', { hasText: /STL/i }).click();
    await page.waitForTimeout(2500);
    const downloadBtn = page.locator('.stl-card button', { hasText: /Download STL/i }).first();
    await expect(downloadBtn).toBeEnabled({ timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent('download'), downloadBtn.click()]);
    const stlPath = resolve(OUT, 'exported.stl');
    await download.saveAs(stlPath);
    const check = validateStl(stlPath);
    expect(check.tris).toBeGreaterThan(100);
    expect(check.finite).toBe(true);
    expect(check.boundary).toBe(0);
    expect(check.nonManifold).toBe(0);
    expect(check.watertight).toBe(true);
    // 3MF download is a valid ZIP container
    await page.waitForTimeout(300);
    const mfBtn = page.locator('.stl-card button', { hasText: /3MF/ }).first();
    const [mfDownload] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), mfBtn.click()]);
    const mfPath = resolve(OUT, 'exported.3mf');
    await mfDownload.saveAs(mfPath);
    const mfBuf = readFileSync(mfPath);
    expect(mfBuf.subarray(0, 2).toString()).toBe('PK');
    expect(mfBuf.includes(Buffer.from('3dmodel.model'))).toBe(true);
    writeFileSync(resolve(OUT, 'stl-validation.json'), JSON.stringify({ stl: check, stlBytes: readFileSync(stlPath).length, threeMfBytes: mfBuf.length }, null, 2));
    await page.screenshot({ path: resolve(OUT, '07-export-stl-verification.png') });
  });
});
