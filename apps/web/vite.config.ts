import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';


// Only copy the asyncify binaries actually loaded by onnxruntime-web/webgpu
// (ort.webgpu.bundle.min.mjs). The non-asyncify builds (15 MB) are unused.
const ORT_FILES = [
  'ort-wasm-simd-threaded.asyncify.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
];
const ORT_SRC_DIR = fileURLToPath(new URL('../../node_modules/onnxruntime-web/dist', import.meta.url));

/** Serve ONNX Runtime wasm/mjs assets outside /public so Vite dev does not reject dynamic imports. */
function ortAssetsPlugin() {
  return {
    name: 'breadbox-ort-assets',
    configureServer(server: any) {
      server.middlewares.use('/ort-assets', (req: any, res: any, next: any) => {
        const name = decodeURIComponent(String(req.url ?? '').split('?')[0]).replace(/^\/+/, '');
        if (!ORT_FILES.includes(name)) return next();
        const file = resolve(ORT_SRC_DIR, name);
        if (!existsSync(file)) return next();
        res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        res.setHeader('Cache-Control', 'no-cache');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      const outDir = fileURLToPath(new URL('./dist/ort-assets', import.meta.url));
      mkdirSync(outDir, { recursive: true });
      for (const f of ORT_FILES) {
        const src = resolve(ORT_SRC_DIR, f);
        if (existsSync(src)) copyFileSync(src, resolve(outDir, f));
      }
    },
  };
}

/**
 * Drop duplicate hashed WASM assets emitted by Vite's static analysis of
 * fallback `new URL('*.wasm', import.meta.url)` branches.
 * Runtime loads `/wasm/mujoco.wasm` (via `locateFile` in SimWorker) and
 * `/ort-assets/ort-wasm-simd-threaded.asyncify.wasm` (via `ort.env.wasm.wasmPaths`).
 */
function dedupeWasmAssetsPlugin() {
  const duplicatePattern = /^assets\/(mujoco|ort-wasm-simd-threaded(?:\.asyncify)?)-[^/]+\.wasm$/;
  return {
    name: 'breadbox-dedupe-wasm-assets',
    generateBundle(_options: unknown, bundle: Record<string, unknown>) {
      for (const key of Object.keys(bundle)) {
        if (duplicatePattern.test(key)) {
          delete bundle[key];
        }
      }
    },
  };
}

function manualChunks(id: string): string | undefined {
  if (!id.includes('node_modules')) return undefined;
  const norm = id.replace(/\\/g, '/');
  if (norm.includes('/node_modules/three/')) return 'vendor-three';
  if (norm.includes('/node_modules/monaco-editor/')) return 'vendor-monaco';
  if (
    norm.includes('/node_modules/yjs/') ||
    norm.includes('/node_modules/y-protocols/') ||
    norm.includes('/node_modules/lib0/')
  ) {
    return 'vendor-yjs';
  }
  if (
    norm.includes('/node_modules/react/') ||
    norm.includes('/node_modules/react-dom/') ||
    norm.includes('/node_modules/scheduler/')
  ) {
    return 'vendor-react';
  }
  if (norm.includes('/node_modules/zod/')) return 'vendor-zod';
  return undefined;
}

const API = process.env.BREADBOX_API ?? 'http://localhost:4311';
const RL_API = process.env.BREADBOX_RL_API ?? 'http://localhost:8000';
const apiPaths = ['/health', '/catalog', '/templates', '/projects', '/verify', '/power', '/compile', '/simulate', '/bom', '/fix', '/fmea', '/agent', '/proposals', '/artifacts', '/share', '/classroom', '/comments', '/cad', '/sourcing', '/collab', '/cosim'];

export default defineConfig({
  plugins: [react(), ortAssetsPlugin(), dedupeWasmAssetsPlugin()],
  resolve: {
    alias: {
      'monaco-editor/esm/vs/editor/editor.api.js': fileURLToPath(new URL('../../node_modules/monaco-editor/esm/vs/editor/editor.api.js', import.meta.url)),
    },
  },
  // The simulation worker lazy-loads ONNX Runtime Web (dynamic import → code splitting),
  // which requires ES module workers in the production build.
  worker: {
    format: 'es',
    plugins: () => [dedupeWasmAssetsPlugin()],
  },
  server: {
    port: 5173,
    proxy: {
      ...Object.fromEntries(apiPaths.map((p) => [p, { target: API, changeOrigin: true }])),
      '/api/rl': { target: API, changeOrigin: true, ws: true },
      '/collab': { target: API, changeOrigin: true, ws: true },
      '/api': { target: API, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: { manualChunks },
    },
  },
});
