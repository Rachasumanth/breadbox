import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(process.cwd(), 'test-results/code-e2e');
mkdirSync(OUT, { recursive: true });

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

async function openCode(page: Page) {
  await page.getByRole('tab', { name: /CODE/i }).click();
  await page.locator('.ide-shell').waitFor({ timeout: 20_000 });
  await page.locator('.monaco-editor').waitFor({ timeout: 20_000 });
  await page.waitForTimeout(1600);
}

async function compile(page: Page) {
  await page.locator('.ide-actions button', { hasText: /Verify & Compile/i }).click();
  await page.waitForFunction(
    () => {
      const summary = document.querySelector('.wb-build-summary')?.textContent ?? '';
      const problems = document.querySelector('.wb-problems')?.textContent ?? '';
      return /BUILD PASS|BUILD FAIL/.test(summary) || /errors/.test(problems);
    },
    null,
    { timeout: 45_000 },
  );
  await page.waitForTimeout(400);
}

test.describe('CODE mode — Embedded IDE, Debug & Vibecoding', () => {
  test('01 IDE VFS and multi-board workspace', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'ESP32');
    await addPart(page, 'Raspberry Pi Pico');
    await openCode(page);
    const boardOptions = await page.locator('select[aria-label="Target board switcher"] option').allInnerTexts();
    expect(boardOptions.length).toBe(3);
    expect(boardOptions.join(' ')).toContain('Uno');
    expect(boardOptions.join(' ')).toContain('ESP32');
    expect(boardOptions.join(' ')).toContain('Pico');
    // VFS folder tree includes multi-board folders, include header, src and project file
    const treeText = await page.locator('.vfs-tree').innerText();
    expect(treeText).toContain('firmware');
    expect(treeText).toContain('include');
    expect(treeText).toContain('breadbox_pins.h');
    expect(treeText).toContain('src');
    expect(treeText).toContain('main.cpp');
    expect(treeText).toContain('breadbox.project.json');
    // Multi-tab Monaco strip
    expect(await page.locator('.ide-file-tab').count()).toBeGreaterThanOrEqual(2);
    expect(await page.locator('.monaco-editor').count()).toBe(1);
    // Exactly one unified Verify & Compile action; no duplicate Export Kit inside the editor toolbar
    expect(await page.locator('.ide-actions button', { hasText: /Verify & Compile/i }).count()).toBe(1);
    expect(await page.locator('.ide-actions button', { hasText: /Export Kit/i }).count()).toBe(0);
    await page.screenshot({ path: resolve(OUT, '01-ide-vfs-and-multiboard.png') });
    expect(errors).toEqual([]);
  });

  test('02 library manager and toolchains (Uno C++ → Pico MicroPython)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'Raspberry Pi Pico');
    await openCode(page);
    await page.locator('.ide-side-tab', { hasText: 'Libraries' }).click();
    await page.waitForTimeout(300);
    const row = page.locator('.lib-row', { hasText: /NewPing/i }).first();
    await row.locator('button', { hasText: /Install/i }).click();
    await page.waitForTimeout(500);
    await expect(row.locator('button', { hasText: /Remove/i })).toBeVisible();
    await page.locator('.ide-side-tab', { hasText: 'Explorer' }).click();
    await page.waitForTimeout(300);
    expect(await page.locator('.vfs-tree').innerText()).toContain('NewPing');
    // Switch to Pico + MicroPython
    const picoVal = await page.locator('select[aria-label="Target board switcher"] option', { hasText: /Pico/i }).getAttribute('value');
    await page.locator('select[aria-label="Target board switcher"]').selectOption(picoVal!);
    await page.waitForTimeout(700);
    const pyVal = await page.locator('select[aria-label="Framework and language selector"] option', { hasText: /MicroPython/i }).getAttribute('value');
    await page.locator('select[aria-label="Framework and language selector"]').selectOption(pyVal!);
    await page.waitForTimeout(800);
    expect((await page.locator('.ide-file-tab.is-active').innerText()).split('\n')[0]).toBe('main.py');
    await page.locator('.monaco-editor').click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: resolve(OUT, '02-library-manager-and-toolchains.png') });
    await compile(page);
    expect(await page.locator('.wb-build-summary').innerText()).toContain('BUILD PASS');
    expect(await page.locator('.wb-build-summary').innerText()).toContain('python');
    expect(errors).toEqual([]);
  });

  test('03 real compile, clickable problems and binary download', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await openCode(page);
    // Deliberate syntax error
    await page.locator('.monaco-editor').click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('void setup() { this is broken }\nvoid loop() {}\n');
    await page.waitForTimeout(400);
    await compile(page);
    await page.locator('.wb-tab', { hasText: 'Problems' }).click();
    await page.waitForTimeout(500);
    await expect(page.locator('.problem-row').first()).toBeVisible();
    await expect(page.locator('.problem-row').first()).toContainText('FW_COMPILE_ERROR');
    expect(await page.locator('.squiggly-error, .squiggly-warning').count()).toBeGreaterThan(0);
    await page.screenshot({ path: resolve(OUT, '03-real-compile-and-problems.png') });
    // Clicking the problem row jumps to the file/line (editor stays open, cursor updates)
    await page.locator('.problem-row .problem-main').first().click();
    await page.waitForTimeout(300);
    // Fix the firmware and compile for real
    await page.locator('.monaco-editor').click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('#include <Arduino.h>\nvoid setup() { Serial.begin(9600); Serial.println("IDE ready"); }\nvoid loop() { delay(100); }\n');
    await page.waitForTimeout(400);
    await compile(page);
    await expect(page.locator('.wb-build-summary')).toContainText('BUILD PASS');
    await expect(page.locator('.wb-build-summary')).toContainText('Flash');
    await expect(page.locator('.wb-build-summary')).toContainText('SRAM');
    await expect(page.locator('.ide-actions button', { hasText: /Download Binary/i })).toBeEnabled();
    await page.screenshot({ path: resolve(OUT, '03b-build-success.png') });
    expect(errors).toEqual([]);
  });

  test('04 WIRE → CODE pins sync, 3D pin trace and bidirectional drift fix', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await addPart(page, 'HC-SR04');
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(900);
    const ids = await page.locator('.w2d-comp').evaluateAll((els) => els.map((e) => e.getAttribute('data-component-id')!));
    const uno = ids.find((i) => i.startsWith('arduino'))!;
    const sonar = ids.find((i) => i.startsWith('hc'))!;
    const clickPin = async (cid: string, pin: string) => {
      await page.locator(`.w2d-comp[data-component-id="${cid}"] .w2d-pin-hit[data-pin-id="${pin}"]`).dispatchEvent('pointerdown', { button: 0, bubbles: true });
      await page.waitForTimeout(200);
    };
    await clickPin(sonar, 'TRIG');
    await clickPin(uno, 'D7');
    await page.waitForTimeout(400);
    await openCode(page);
    await page.locator('.ide-file-tab', { hasText: 'breadbox_pins.h' }).click();
    await page.waitForTimeout(500);
    const headerText = (await page.locator('.view-lines').innerText()).replace(/\u00a0/g, ' ');
    expect(headerText).toContain('PIN_HC_SR04_TRIG 7');
    // Click the #define line → exact pin & wire highlighted in Live 3D Pin Ref
    await page.locator('.view-line', { hasText: 'PIN_HC_SR04_TRIG' }).first().click();
    await page.waitForTimeout(400);
    await page.locator('.ide-side-tab', { hasText: 'Live 3D Pin Ref' }).click();
    await page.waitForTimeout(1000);
    await expect(page.locator('.pin-callout')).toContainText('HC-SR04');
    await expect(page.locator('.pin-callout')).toContainText('D7');
    await page.screenshot({ path: resolve(OUT, '04-wire-code-design-sync.png') });
    // Edit pin number in code → drift diagnostic + one-click Update Wire
    await page.locator('.ide-file-tab', { hasText: 'breadbox_pins.h' }).click();
    await page.waitForTimeout(300);
    await page.locator('.monaco-editor').click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('#pragma once\n#define PIN_LED_BUILTIN LED_BUILTIN\n#define PIN_HC_SR04_TRIG 10\n');
    await page.waitForTimeout(600);
    await page.locator('.wb-tab', { hasText: 'Problems' }).click();
    await page.waitForTimeout(500);
    await expect(page.locator('.drift-row')).toContainText('Code uses D10 (10), Wiring connects D7 (7)');
    await page.screenshot({ path: resolve(OUT, '04b-drift-sync.png') });
    await page.locator('.drift-row button', { hasText: /Update Wire to D10/ }).click();
    await page.waitForTimeout(800);
    await expect(page.locator('.drift-row')).toHaveCount(0);
    // WIRE netlist now reflects D10
    await page.getByRole('tab', { name: /WIRE/i }).click();
    await page.waitForTimeout(800);
    expect(await page.locator('.netlist').innerText()).toContain('D10');
    expect(errors).toEqual([]);
  });

  test('05 debug workbench tools against live SIMULATE', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await openCode(page);
    await page.locator('textarea[aria-label="AI Vibecoder prompt"]').fill('Vibecode a PID obstacle-avoiding rover with smooth PWM ramping and Serial Plotter telemetry');
    await page.locator('.ide-ai-actions button').first().click();
    await page.waitForTimeout(600);
    await page.locator('.staged-actions button', { hasText: /Accept All/i }).click();
    await page.waitForTimeout(600);
    await compile(page);
    await page.locator('.ide-actions button', { hasText: /Run & Debug in Sim/i }).click();
    await page.waitForTimeout(9000);
    expect(await page.locator('.mode-btn.is-active').innerText()).toContain('SIMULATE');
    await openCode(page);
    // Debugger
    await page.locator('.wb-tab', { hasText: 'Debugger' }).click();
    await page.waitForTimeout(900);
    await expect(page.locator('.wb-debugger')).toContainText('Breakpoints');
    await expect(page.locator('.wb-debugger')).toContainText('Watch');
    await expect(page.locator('.wb-debugger')).toContainText('GPIO Pin Matrix');
    await expect(page.locator('.wb-debugger')).toContainText('Memory Map');
    expect(await page.locator('.wb-pin-matrix tbody tr').count()).toBeGreaterThan(3);
    await page.screenshot({ path: resolve(OUT, '05d-debugger-watch.png') });
    // Serial Monitor
    await page.locator('.wb-tab', { hasText: 'Serial Monitor' }).click();
    await page.waitForTimeout(600);
    await expect(page.locator('.wb-serial-body')).toContainText('dist_cm');
    await page.screenshot({ path: resolve(OUT, '05b-serial-monitor.png') });
    // Serial Plotter
    await page.locator('.wb-tab', { hasText: 'Serial Plotter' }).click();
    await page.waitForTimeout(700);
    await expect(page.locator('.wb-chart-meta')).toContainText('dist_cm');
    expect(await page.locator('.wb-chart polyline').count()).toBeGreaterThan(0);
    await page.screenshot({ path: resolve(OUT, '05c-serial-plotter.png') });
    // Logic Analyzer with real GPIO traces
    await page.locator('.wb-tab', { hasText: 'Logic Analyzer' }).click();
    await page.waitForTimeout(700);
    await expect(page.locator('.wb-logic')).toContainText('Logic Analyzer');
    expect(await page.locator('.wb-chart polyline').count()).toBeGreaterThan(0);
    await page.screenshot({ path: resolve(OUT, '05-debug-workbench-tools.png') });
    // Debug transport controls respond
    await page.locator('.wb-tab', { hasText: 'Debugger' }).click();
    await page.locator('.wb-debugger button', { hasText: 'Step Over' }).click();
    await page.locator('.wb-debugger button', { hasText: 'Pause' }).click();
    await page.waitForTimeout(300);
    expect(errors).toEqual([]);
  });

  test('06 USB hardware panel and fallbacks', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await openCode(page);
    await page.locator('.ide-actions button', { hasText: /Flash via USB/i }).click();
    await page.waitForTimeout(500);
    await expect(page.locator('.usb-panel')).toBeVisible();
    await expect(page.locator('.usb-status-card')).toContainText('Arduino Uno R3');
    await expect(page.locator('.usb-status-card')).toContainText('ATmega328P');
    expect(await page.locator('.usb-fallback-row').count()).toBe(4);
    await expect(page.locator('.usb-fallbacks')).toContainText('Download Ready Binary');
    await expect(page.locator('.usb-fallbacks')).toContainText('One-Click CLI Flash Command');
    await expect(page.locator('.usb-fallbacks')).toContainText('OTA / Wi-Fi Upload Pack');
    await expect(page.locator('.usb-fallbacks')).toContainText('Desktop Handoff Link');
    expect(await page.locator('.usb-status-card select option').count()).toBeGreaterThanOrEqual(8);
    await page.screenshot({ path: resolve(OUT, '06-usb-hardware-panel.png') });
    expect(errors).toEqual([]);
  });

  test('07 AI vibecoding multi-file diff, accept and compile', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openBlank(page);
    await addPart(page, 'Arduino Uno');
    await openCode(page);
    await page.locator('textarea[aria-label="AI Vibecoder prompt"]').fill('Vibecode a PID obstacle-avoiding rover using my wired L298N and HC-SR04 with smooth PWM ramping and Serial Plotter telemetry');
    await page.locator('.ide-ai-actions button').first().click();
    await page.waitForTimeout(700);
    await expect(page.getByTestId('staged-diff')).toBeVisible();
    expect(await page.locator('.staged-file').count()).toBeGreaterThanOrEqual(6);
    await expect(page.getByTestId('staged-diff')).toContainText('motor_control');
    await expect(page.getByTestId('staged-diff')).toContainText('pid');
    await page.screenshot({ path: resolve(OUT, '07-ai-vibecoding-diff.png') });
    await page.locator('.staged-actions button', { hasText: /Accept All/i }).click();
    await page.waitForTimeout(700);
    await page.locator('.ide-side-tab', { hasText: 'Explorer' }).click();
    await page.waitForTimeout(300);
    const tree = await page.locator('.vfs-tree').innerText();
    for (const f of ['main.cpp', 'motor_control.cpp', 'motor_control.h', 'ultrasonic.cpp', 'ultrasonic.h', 'pid.cpp', 'pid.h']) {
      expect(tree).toContain(f);
    }
    await compile(page);
    await expect(page.locator('.wb-build-summary')).toContainText('BUILD PASS');
    await page.screenshot({ path: resolve(OUT, '07b-vibecoded-compiled.png') });
    expect(errors).toEqual([]);
  });
});
