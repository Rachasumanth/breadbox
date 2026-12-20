#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Copy accepted 3D models from assets/models3d/<part-id>/model.glb into
 * apps/web/public/models/<part-id>.glb so Vite serves them with the web app.
 *
 * Discovers every model directory dynamically (wave-1 standalone models,
 * wave-2 batches 01-15, wave-3 batches 16-20) and enforces the QA budgets:
 *   - stats.json + qa.md exist
 *   - triangles <= 60000
 *   - GLB <= 900 KB
 *   - bboxWithinTolerance !== false
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const checkOnly = process.argv.includes('--check');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(ROOT, 'assets/models3d');
const dstDir = path.join(ROOT, 'apps/web/public/models');
if (!checkOnly) fs.mkdirSync(dstDir, { recursive: true });

const MODEL_IDS = fs
  .readdirSync(srcDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => d.name)
  .filter((id) => fs.existsSync(path.join(srcDir, id, 'model.glb')))
  .sort();

let ok = 0;
let bytes = 0;
for (const id of MODEL_IDS) {
  const src = path.join(srcDir, id, 'model.glb');
  const statsPath = path.join(srcDir, id, 'stats.json');
  const qaPath = path.join(srcDir, id, 'qa.md');
  if (!fs.existsSync(statsPath) || !fs.existsSync(qaPath)) {
    console.error(`INCOMPLETE ${id}: stats.json / qa.md missing`);
    continue;
  }
  const stats = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
  if (stats.triangles > 60000) {
    console.error(`OVER BUDGET ${id}: ${stats.triangles} triangles`);
    continue;
  }
  if (stats.glbBytes > 900 * 1024) {
    console.error(`OVER BUDGET ${id}: ${(stats.glbBytes / 1024).toFixed(0)} KB GLB`);
    continue;
  }
  if (stats.bboxWithinTolerance === false) {
    console.error(`BBOX FAIL ${id}: ${stats.sizeMm?.join(' x ')} vs ${stats.expectedBboxMm?.join(' x ')}`);
    continue;
  }
  const dst = path.join(dstDir, `${id}.glb`);
  if (checkOnly) {
    if (!fs.existsSync(dst)) {
      console.error(`MISSING PUBLIC ${id}: ${path.relative(ROOT, dst)}`);
      continue;
    }
    const srcSize = fs.statSync(src).size;
    const dstSize = fs.statSync(dst).size;
    if (srcSize !== dstSize || !fs.readFileSync(src).equals(fs.readFileSync(dst))) {
      console.error(`OUT OF SYNC ${id}: src=${srcSize}B dst=${dstSize}B`);
      continue;
    }
    bytes += dstSize;
  } else {
    fs.copyFileSync(src, dst);
    bytes += fs.statSync(dst).size;
  }
  ok += 1;
}
if (checkOnly) {
  const expectedSet = new Set(MODEL_IDS.map((id) => `${id}.glb`));
  const publicGlbs = fs.existsSync(dstDir)
    ? fs.readdirSync(dstDir).filter((f) => f.endsWith('.glb'))
    : [];
  const orphans = publicGlbs.filter((f) => !expectedSet.has(f));
  for (const f of orphans) {
    console.error(`ORPHAN PUBLIC ${f}`);
  }
  console.log(`\n${ok}/${MODEL_IDS.length} models verified in sync with apps/web/public/models (${(bytes / 1024).toFixed(0)} KB total, ${orphans.length} orphans)`);
  if (ok !== MODEL_IDS.length || orphans.length > 0) process.exit(1);
} else {
  console.log(`\n${ok}/${MODEL_IDS.length} models synced to apps/web/public/models (${(bytes / 1024).toFixed(0)} KB total)`);
  if (ok !== MODEL_IDS.length) process.exit(1);
}
