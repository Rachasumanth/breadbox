import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const API = process.env.BREADBOX_API ?? 'http://localhost:4311';
const RL_API = process.env.BREADBOX_RL_API ?? 'http://localhost:8000';
const apiPaths = ['/health', '/catalog', '/templates', '/projects', '/verify', '/power', '/compile', '/simulate', '/bom', '/fix', '/agent', '/proposals', '/artifacts', '/share', '/classroom', '/comments', '/cad', '/sourcing', '/collab', '/cosim'];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      'monaco-editor/esm/vs/editor/editor.api.js': fileURLToPath(new URL('../../node_modules/monaco-editor/esm/vs/editor/editor.api.js', import.meta.url)),
    },
  },
  // The simulation worker lazy-loads ONNX Runtime Web (dynamic import → code splitting),
  // which requires ES module workers in the production build.
  worker: { format: 'es' },
  server: {
    port: 5173,
    proxy: {
      ...Object.fromEntries(apiPaths.map((p) => [p, { target: API, changeOrigin: true }])),
      '/api/rl': { target: API, changeOrigin: true, ws: true },
      '/collab': { target: API, changeOrigin: true, ws: true },
      '/api': { target: API, changeOrigin: true },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
});
