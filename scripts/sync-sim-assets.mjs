#!/usr/bin/env node
// Copy runtime WASM assets for the client simulation engine into apps/web/public.
// Generated files are gitignored; run automatically before dev/build.
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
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

let bytes = 0;
const copied = [];

// MuJoCo WASM (single-threaded build, no COOP/COEP required)
const mj = resolve(root, 'node_modules/@mujoco/mujoco/mujoco.wasm');
if (copy(mj, resolve(pub, 'wasm/mujoco.wasm'))) {
  bytes += statSync(mj).size;
  copied.push('wasm/mujoco.wasm');
}

// ONNX Runtime Web (lazy-loaded only when a trained policy is loaded)
const ortDir = resolve(root, 'node_modules/onnxruntime-web/dist');
for (const f of [
  'ort-wasm-simd-threaded.asyncify.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.mjs',
]) {
  const src = resolve(ortDir, f);
  if (copy(src, resolve(pub, 'ort', f))) {
    bytes += statSync(src).size;
    copied.push(`ort/${f}`);
  }
}

console.log(`[sim-assets] synced ${copied.length} files (${(bytes / 1024 / 1024).toFixed(1)} MB) → apps/web/public`);
