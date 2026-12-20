#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copy runtime WASM assets for the client simulation engine into apps/web/public.
// Generated files are gitignored; run automatically before dev/build.
// NOTE: ONNX Runtime Web assets are served/copied from node_modules by
// ortAssetsPlugin() in apps/web/vite.config.ts under /ort-assets/ so Vite 7
// allows dynamic .mjs imports (avoiding a 42 MB duplicate copy in /public/ort).
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pub = resolve(root, 'apps/web/public');

function copy(src, dest) {
  if (!existsSync(src)) {
    console.warn(`[sim-assets] missing ${src}`);
    return false;
  }
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  return true;
}

// Clean up legacy duplicate ORT assets previously copied to public/ort/.
const legacyOrtDir = resolve(pub, 'ort');
if (existsSync(legacyOrtDir)) {
  rmSync(legacyOrtDir, { recursive: true, force: true });
  console.log('[sim-assets] removed legacy duplicate apps/web/public/ort');
}

let bytes = 0;
const copied = [];

// MuJoCo WASM (single-threaded build, no COOP/COEP required)
const mj = resolve(root, 'node_modules/@mujoco/mujoco/mujoco.wasm');
if (copy(mj, resolve(pub, 'wasm/mujoco.wasm'))) {
  bytes += statSync(mj).size;
  copied.push('wasm/mujoco.wasm');
}

console.log(`[sim-assets] synced ${copied.length} files (${(bytes / 1024 / 1024).toFixed(1)} MB) → apps/web/public`);
