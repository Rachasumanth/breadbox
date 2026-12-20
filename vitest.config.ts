import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  resolve: {
    alias: {
      '@breadbox/schema': r('./packages/schema/src/index.ts'),
      '@breadbox/catalog': r('./packages/catalog/src/index.ts'),
      '@breadbox/verifiers': r('./packages/verifiers/src/index.ts'),
      '@breadbox/sim/runtime': r('./packages/sim/src/runtime.ts'),
      '@breadbox/sim/hex': r('./packages/sim/src/hex.ts'),
      '@breadbox/sim': r('./packages/sim/src/index.ts'),
      '@breadbox/tool-registry': r('./packages/tool-registry/src/index.ts'),
      '@breadbox/projects': r('./packages/projects/src/index.ts'),
      '@breadbox/artifacts': r('./packages/artifacts/src/index.ts'),
      '@breadbox/flash': r('./packages/flash/src/index.ts'),
      '@breadbox/cad': r('./packages/cad/src/index.ts'),
      '@breadbox/sourcing': r('./packages/sourcing/src/index.ts'),
      '@breadbox/collab': r('./packages/collab/src/index.ts'),
      '@breadbox/telemetry': r('./packages/telemetry/src/index.ts'),
      '@breadbox/physics/environment': r('./packages/physics/src/environment.ts'),
      '@breadbox/physics/sun': r('./packages/physics/src/sun.ts'),
      '@breadbox/physics': r('./packages/physics/src/index.ts'),
      '@breadbox/digital-twin': r('./packages/digital-twin/src/index.ts'),
      '@breadbox/agent-service': r('./cloud/agent-service/src/index.ts'),
      '@breadbox/agent-sdk': r('./packages/breadbox-agent-sdk/src/index.ts'),
      '@breadbox/agent-runtime': r('./backend/agent-runtime/src/index.ts'),
    },
  },
  test: { include: ['packages/**/*.test.ts', 'bench/**/*.test.ts', 'cloud/**/*.test.ts', 'apps/api/**/*.test.ts', 'apps/web/src/**/*.test.ts', 'backend/**/*.test.ts'] },
});
