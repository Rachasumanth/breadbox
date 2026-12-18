#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Maps the dynamic feature/control inventory against all automated test suites.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const invPath = join(ROOT, 'test-results/qa-inventory.json');
if (!existsSync(invPath)) {
  console.error('Run scripts/qa-inventory.mjs first');
  process.exit(1);
}
const inv = JSON.parse(readFileSync(invPath, 'utf8'));
const testFiles = [];
for (const dir of ['tests/e2e', 'packages/breadbox-agent-sdk/__tests__']) {
  const full = join(ROOT, dir);
  if (!existsSync(full)) continue;
  for (const f of readdirSync(full)) if (/\.(spec|test)\.ts$/.test(f)) testFiles.push(join(full, f));
}
let rawTestText = testFiles.map((f) => readFileSync(f, 'utf8')).join('\n');
const sweepPath = join(ROOT, 'test-results/qa-screenshots/qa-control-sweep.json');
if (existsSync(sweepPath)) {
  try {
    const sweep = JSON.parse(readFileSync(sweepPath, 'utf8'));
    rawTestText += '\n' + (sweep.clicked ?? []).map((c) => String(c.label ?? '')).join('\n');
  } catch {
    /* ignore */
  }
}

function normalize(s) {
  return String(s ?? '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
}
const testText = normalize(rawTestText);

const controls = inv.controls.map((c) => {
  const candidates = [];
  if (c.testid) candidates.push(c.testid.toLowerCase());
  const label = normalize(c.label);
  if (label && label !== 'icon button' && label.length >= 3) candidates.push(label);
  const tested = candidates.some((tok) => tok && testText.includes(tok));
  const category = /TopBar/.test(c.file)
    ? 'TopBar & global'
    : /design|Inspector|PartsPanel|Scene3D|CanvasOverlays|ExportKit/.test(c.file)
      ? 'DESIGN'
      : /wire2d/.test(c.file)
        ? 'WIRE'
        : /ide\//.test(c.file)
          ? 'CODE'
          : /sim|SimulateLayer|RLStudio|Telemetry/.test(c.file)
            ? 'SIMULATE / RL'
            : /Agent|AIPanel/.test(c.file)
              ? 'AI Agent'
              : /Auth|Share|TeamChat|Join/.test(c.file)
                ? 'Auth / Multiplayer / Chat'
                : /Mobile/.test(c.file)
                  ? 'Mobile'
                  : 'Other';
  return { ...c, category, tested };
});

const byCategory = {};
for (const c of controls) {
  const b = (byCategory[c.category] ??= { total: 0, tested: 0 });
  b.total++;
  if (c.tested) b.tested++;
}
const tested = controls.filter((c) => c.tested).length;
const out = {
  generatedAt: new Date().toISOString(),
  testFiles: testFiles.map((f) => f.replace(ROOT + '/', '')),
  controls: { total: controls.length, tested, coveragePct: Number(((tested / Math.max(1, controls.length)) * 100).toFixed(1)) },
  byCategory,
  untested: controls.filter((c) => !c.tested).slice(0, 400).map((c) => ({ kind: c.kind, label: c.label, file: c.file, category: c.category })),
};
writeFileSync(join(ROOT, 'test-results/qa-coverage.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ total: out.controls.total, tested: out.controls.tested, coveragePct: out.controls.coveragePct, byCategory }, null, 2));
