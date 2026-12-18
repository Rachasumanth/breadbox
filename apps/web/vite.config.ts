import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API = process.env.BREADBOX_API ?? 'http://localhost:4311';
const apiPaths = ['/health', '/catalog', '/templates', '/projects', '/verify', '/power', '/compile', '/simulate', '/bom', '/fix', '/agent', '/proposals', '/artifacts', '/share', '/classroom', '/comments', '/cad', '/sourcing', '/collab', '/cosim'];

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: Object.fromEntries(apiPaths.map((p) => [p, { target: API, changeOrigin: true }])),
  },
  build: { outDir: 'dist', sourcemap: false },
});
