import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function resolveChromeExecutable(): string | undefined {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = ['/usr/bin/google-chrome', join(homedir(), '.local/bin/google-chrome')];
  return candidates.find((p) => existsSync(p));
}

const executablePath = resolveChromeExecutable();

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: 'test-results/playwright-artifacts',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.BREADBOX_URL ?? 'http://localhost:5173',
    viewport: { width: 1440, height: 900 },
    headless: true,
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
    },
  },
});
