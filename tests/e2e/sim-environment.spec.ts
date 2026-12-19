import { test, expect, type Page } from '@playwright/test';

async function setRange(page: Page, selector: string, value: number) {
  await page.locator(selector).evaluate((el, v) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

test.describe('SIMULATE — physical environment emulation', () => {
  test('soil moisture slider drives the plant-waterer firmware pump (dry ON, wet OFF)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await page.locator('.starter-card').first().waitFor({ timeout: 20_000 });
    await page.locator('.starter-card', { hasText: 'IoT Smart Plant Waterer' }).first().click();
    await page.locator('.topbar').waitFor({ state: 'attached', timeout: 20_000 });
    await page.getByRole('tab', { name: /SIMULATE/i }).click();
    await expect(page.locator('[data-testid="sim-env-panel"]')).toBeVisible({ timeout: 20_000 });
    await page.waitForFunction(() => {
      const sim = (window as any).__breadboxSim;
      return sim?.state?.status === 'ready' && sim?.state?.firmware?.running === true;
    }, undefined, { timeout: 30_000 });

    // 10% = dry soil → resistive probe AO high → pump ON
    await setRange(page, '[data-testid="sim-env-slider-soil"]', 10);
    await page.waitForFunction(() => {
      const sim = (window as any).__breadboxSim;
      return sim?.latestFrame?.sensors?.soil?.value === 0.1 && (sim?.latestFrame?.mcu?.motors?.pump?.speed ?? 0) > 0.5;
    }, undefined, { timeout: 15_000 });

    // 90% = wet soil → AO low → pump OFF
    await setRange(page, '[data-testid="sim-env-slider-soil"]', 90);
    await page.waitForFunction(() => {
      const sim = (window as any).__breadboxSim;
      return sim?.latestFrame?.sensors?.soil?.value === 0.9 && (sim?.latestFrame?.mcu?.motors?.pump?.speed ?? 1) === 0;
    }, undefined, { timeout: 15_000 });
    expect(errors).toEqual([]);
  });
});
