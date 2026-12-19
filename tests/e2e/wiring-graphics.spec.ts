import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(process.cwd(), 'test-results/wiring-e2e');
mkdirSync(OUT, { recursive: true });

async function openBlank(page: Page) {
  await page.goto('/');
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

test.describe('WIRE mode — top/bottom component graphics and port-aligned connections', () => {
  test('switches top/bottom graphics, loads every asset, and keeps pin wiring functional', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await openBlank(page);
    for (const name of ['Arduino Uno', 'L298N', 'TT Yellow Gear', 'HC-SR04']) await addPart(page, name);
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(1400);

    const compIds = await page.locator('.w2d-comp').evaluateAll((els) => els.map((e) => e.getAttribute('data-component-id')!));
    const motor = compIds.find((i) => i.startsWith('tt'))!;
    const driver = compIds.find((i) => i.startsWith('l298n'))!;
    expect(motor).toBeTruthy();
    expect(driver).toBeTruthy();

    const snapshot = async () =>
      page.evaluate(async () => {
        const imgs = [...document.querySelectorAll<SVGImageElement>('.w2d-part-img')];
        const hrefs = imgs.map((i) => i.getAttribute('href') ?? '');
        const loads = await Promise.all(
          hrefs.map(
            (href) =>
              new Promise<boolean>((resolve) => {
                const probe = new Image();
                probe.onload = () => resolve(probe.naturalWidth > 0);
                probe.onerror = () => resolve(false);
                probe.src = href;
              }),
          ),
        );
        return {
          comps: document.querySelectorAll('.w2d-comp').length,
          imgs: imgs.length,
          hrefs,
          sides: [...new Set(imgs.map((i) => i.getAttribute('data-graphic-side')))],
          loads,
          wires: document.querySelectorAll('.w2d-wire').length,
          pins: document.querySelectorAll('.w2d-pin-hit').length,
          sideLabel: document.querySelector('[data-testid="wiring-side-label"]')?.textContent,
          stored: localStorage.getItem('breadbox-wiring-view-side'),
        };
      });

    const top = await snapshot();
    expect(top.comps).toBe(4);
    expect(top.imgs).toBe(4);
    expect(top.sides).toEqual(['top']);
    expect(top.hrefs.every((h) => /^\/parts\/top\/.+\.webp$/.test(h))).toBe(true);
    expect(top.loads.every(Boolean)).toBe(true);
    expect(top.pins).toBeGreaterThan(20);
    expect(top.sideLabel).toBe('TOP VIEW');
    await expect(page.locator('[data-testid="wiring-view-top"]')).toHaveAttribute('aria-pressed', 'true');

    // Toggle to the underside graphics.
    await page.locator('[data-testid="wiring-view-bottom"]').click();
    await page.waitForTimeout(1000);
    const bottom = await snapshot();
    expect(bottom.imgs).toBe(4);
    expect(bottom.sides).toEqual(['bottom']);
    expect(bottom.hrefs.every((h) => /^\/parts\/bottom\/.+\.webp$/.test(h))).toBe(true);
    expect(bottom.loads.every(Boolean)).toBe(true);
    expect(bottom.sideLabel).toBe('BOTTOM VIEW');
    expect(bottom.stored).toBe('bottom');
    expect(bottom.wires).toBe(top.wires);
    expect(bottom.pins).toBe(top.pins);

    // Ports still connect while viewing the underside.
    const clickPin = async (cid: string, pin: string) => {
      await page.locator(`.w2d-comp[data-component-id="${cid}"] .w2d-pin-hit[data-pin-id="${pin}"]`).dispatchEvent('pointerdown', { button: 0, bubbles: true });
      await page.waitForTimeout(220);
    };
    await clickPin(motor, 'M+');
    await clickPin(driver, 'OUT1');
    await clickPin(motor, 'M-');
    await clickPin(driver, 'OUT2');
    await page.waitForTimeout(500);
    await expect(page.locator('.w2d-wire')).toHaveCount(2);
    const pathLens = await page.locator('.w2d-wire path').evaluateAll((els) => els.map((e) => (e.getAttribute('d') ?? '').length));
    expect(pathLens.filter((n) => n > 0).length).toBeGreaterThanOrEqual(2);
    await page.screenshot({ path: resolve(OUT, '01-wire-bottom-connected.png') });

    // Keyboard B flips back to top and preserves the wires.
    await page.locator('.w2d-svg').click({ position: { x: 520, y: 420 } });
    await page.keyboard.press('b');
    await page.waitForTimeout(600);
    const backTop = await snapshot();
    expect(backTop.sides).toEqual(['top']);
    expect(backTop.sideLabel).toBe('TOP VIEW');
    expect(backTop.wires).toBe(2);
    expect(errors).toEqual([]);
  });
});
