# Breadbox — Implementation Status

**Updated:** 18 December 2026
**Goal this session:** start project implementation with the user's Fireworks API (project `fw_<redacted>`) as the AI backend.

## Milestone progress against `docs/implementation-plan.md`

| Plan item | Status | Notes / evidence |
|---|---|---|
| Monorepo + workspaces + TS + Vitest | Done | npm workspaces (pnpm/docker unavailable in this environment) |
| `packages/schema` v0 | Done | ProjectDoc, ComponentPackage, Diagnostic Zod schemas + `validateProjectDoc` referential checks |
| Catalog v0 | Done (27 parts) | Covers 5 canonical projects; `npm run catalog:validate` passes |
| Netlist + T0 ERC | Done | 15+ rules; see `packages/verifiers/src/erc.ts` |
| T2 power-rail solver + one-click fixes | Done | `packages/verifiers/src/power.ts`; fixes include 9V PP3 → 2S 18650, L298N → TB6612FNG remap, 470 µF cap insertion |
| Planted-fault bench v0 | Done | 45 cases (35 faults / 10 controls): **35/35 caught, 0/10 false positives**; CI gate via vitest |
| 5 canonical projects + firmware | Done | `packages/projects`; all compile with `arduino-cli` and simulate |
| Compile service | Done (AVR) | `packages/sim/src/compile.ts`; structured diagnostics; in-memory cache |
| T1 avr8js runtime + device models | Done (v0) | LED, button, buzzer, SSD1306 OLED, LCD1602 I2C, HC-SR04, servo, DC motor via L298N/TB6612, relay+pump, analog sensor; serial; ADC |
| Tool registry | Done (15 tools) | `packages/tool-registry`; OpenAI tool schemas + handlers |
| Fireworks agent orchestrator | Done | `cloud/agent-service`; staged proposals, diff + patch, verifier report, locks, budgets, usage/cost tracking |
| API server | Done (local JSON store) | Fastify; serves built web UI; all endpoints tested |
| Web editor MVP | Done | 3D workbench, catalog, inspector/wiring, checks/fixes, firmware/compile, sim, BOM, AI proposal panel |
| Smoke tests (live Fireworks) | Done | `led-button` (10 turns, $0.007), `from-scratch` line follower (19 turns, $0.008), `/agent` HTTP run |
| M2: ESP32 QEMU, build123d CAD/DFM, vendor catalog sync, WebSerial flash | Not started | Next milestone |
| Postgres/Redis/Modal infra | Not started | Local JSON store + in-process compile/sim used instead (no Docker in env) |
| Git history | Initial commit made | `.env` gitignored; key not committed |

## How to verify

```bash
cd /home/sumanth/breadbox
npm run catalog:validate     # catalog ok: 27 parts
npm test                     # 18 tests pass (verifiers, power fixes, compile+sim, bench gate)
npm run bench                # 45 cases: 35/35 faults caught, 0/10 controls flagged
npm run typecheck            # clean
npm run typecheck:web        # clean
npm run build:web            # vite build ok
npm run start:api            # http://localhost:4311 (API + UI)
npm run smoke -- --scenario led-button --accept
npm run smoke:from-scratch
```

## Deliberate deviations from the plan (to revisit)

1. **npm workspaces instead of pnpm** — pnpm not installed in the environment.
2. **Vite + React instead of Next.js** — lighter/faster to build for the MVP; UI still consumes the same API. Can migrate to Next.js when SSR/classroom pages are needed.
3. **JSON file store instead of Postgres/Redis/Modal** — no Docker in this environment; storage is isolated behind `apps/api/src/server.ts` and can be swapped.
4. **No GLB assets yet** — parts render as dimension-accurate colored primitives with labels; schema already supports `mechanical.model`.
5. **Wiring via Inspector pin buttons** — 3D pin dots are shown but pin picking in the 3D canvas is not wired to the connect flow yet.
6. **Agent API is synchronous JSON** (no SSE streaming yet); the smoke CLI streams turn/tool events to the console.
