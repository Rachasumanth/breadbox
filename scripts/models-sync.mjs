#!/usr/bin/env node
/**
 * Copy accepted Wave-1 3D models from assets/models3d/<part-id>/model.glb into
 * apps/web/public/models/<part-id>.glb so Vite serves them with the web app.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_IDS = [
  'arduino-uno-r3',
  'esp32-devkit-v1',
  'hc-sr04',
  'sg90-servo',
  'l298n-module',
  'tt-gear-motor',
  'ssd1306-oled-i2c',
  'lcd-16x2-i2c',
  'dht11',
  'relay-module-5v',
];

const srcDir = path.join(ROOT, 'assets/models3d');
const dstDir = path.join(ROOT, 'apps/web/public/models');
fs.mkdirSync(dstDir, { recursive: true });

let ok = 0;
let bytes = 0;
for (const id of MODEL_IDS) {
  const src = path.join(srcDir, id, 'model.glb');
  const statsPath = path.join(srcDir, id, 'stats.json');
  const qaPath = path.join(srcDir, id, 'qa.md');
  if (!fs.existsSync(src)) {
    console.error(`MISSING ${id}: ${path.relative(ROOT, src)}`);
    continue;
  }
  if (!fs.existsSync(statsPath) || !fs.existsSync(qaPath)) {
    console.error(`INCOMPLETE ${id}: stats.json / qa.md missing`);
    continue;
  }
  const stats = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
  if (stats.triangles > 60000) {
    console.error(`OVER BUDGET ${id}: ${stats.triangles} triangles`);
    continue;
  }
  const dst = path.join(dstDir, `${id}.glb`);
  fs.copyFileSync(src, dst);
  bytes += fs.statSync(dst).size;
  ok += 1;
  console.log(
    `synced ${id.padEnd(22)} ${String(stats.triangles).padStart(6)} tris  ${(stats.glbBytes / 1024).toFixed(0).padStart(4)} KB  bbox ${stats.sizeMm.join(' x ')} mm`,
  );
}
console.log(`\n${ok}/${MODEL_IDS.length} models synced to apps/web/public/models (${(bytes / 1024).toFixed(0)} KB total)`);
if (ok !== MODEL_IDS.length) process.exit(1);
