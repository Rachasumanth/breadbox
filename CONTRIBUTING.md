# Contributing to Breadbox

Thanks for helping students build robots that actually work. Breadbox is **open-core**:
the core (`packages/*`, `apps/api`, `apps/web`, `services/cad`, `bench`) is **AGPL-3.0-only**,
catalog data and docs are **CC-BY-4.0**, and `cloud/*` services are proprietary.
By contributing to the open core you agree to license your contribution under AGPL-3.0-only
and to the project's Contributor License Agreement (CLA) so the maintainers can keep the
open-core boundary consistent.

## Quick start

```bash
npm install
npm run catalog:validate     # catalog + draft JSON validation
npm run typecheck && npm run typecheck:web
npm test                     # Vitest suite (verifiers, sim, CAD, collab, MCP, API, runtime, bench)
npm run bench                # planted-fault gate: catch >= 85%, false positives <= 5%
npm run build:web
npm run start:api            # http://localhost:4311
```

Requirements: Node 24+, `arduino-cli` with `arduino:avr` (required), `esp32:esp32` and
`rp2040:rp2040` (for those board tests). Default CAD uses the in-process `manifold-3d` WASM
kernel (STL + 3MF); Python 3 with `build123d`, `trimesh`, `numpy` is only needed for optional
B-rep/STEP exports (`services/cad/generate.py`). `ngspice` + `mujoco` (co-sim) and
`qemu-system-xtensa` (ESP32 simulation) are optional. See `README.md` for details,
`.env.example` for configuration (never commit `.env`), root `docker-compose.yml` for containerized
deployment, and `scripts/backup-data.sh` for atomic `.data/` backups.

## What to contribute

### 1. A catalog part (most wanted)

Every part is a small "digital DNA" package spanning mechanical, electrical, behavioral and
sourcing layers. **Step-by-step guide: [`docs/catalog-contribution.md`](docs/catalog-contribution.md).**

Short version:

```bash
npm run catalog:new -- my-sensor "My Sensor" sensor
# edit packages/catalog/parts/my-sensor.json (pins, bbox, frames, behavior, datasheet, INR offers)
npm run catalog:validate
# then port the part into packages/catalog/src/parts.ts (or parts-extra.ts; runtime source of truth)
# and add an ERC/power bench case if the part introduces a new failure mode
```

A part PR must include:

- [ ] `component.json` (or TS entry in `packages/catalog/src/parts.ts`) with **real pin ids** matching the datasheet
- [ ] Mechanical `bbox` in mm (and `frames` for mounting holes/shafts used by the CAD generator)
- [ ] Electrical pin roles, directions, voltage domains, current limits and `reservedReason` where relevant
- [ ] Behavioral params sourced from the datasheet (motor R/stall current, sensor address, battery Voc/Rint, …)
- [ ] Datasheet URL + at least one INR vendor offer (Robocraze/Zbotic) with a working URL
- [ ] `education.summary` written for students (what it does + how to wire it)
- [ ] `npm run catalog:validate` passes

### 2. A verifier rule or deterministic fix

- Add the rule to `packages/verifiers/src/erc.ts` (or `power.ts`), returning structured `Diagnostic`s with `code`, `severity`, `message`, `why` and 3D `anchors`.
- Add at least one **planted-fault case** to `bench/cases.ts` (with `expect: ['YOUR_CODE']`) and, if needed, a clean control case.
- Add a unit test in `packages/verifiers` and run `npm run bench` (the gate must stay ≥ 85% catch / ≤ 5% false positives).

### 3. A simulation device model or board

- AVR device models live in `packages/sim/src/runtime.ts` + `packages/sim/src/devices/`; RP2040 in `packages/sim/src/rp2040-runtime.ts`.
- Add a golden simulation test (`packages/sim/src/*.test.ts`) that compiles a real sketch and asserts serial/actuator/display output.
- New boards need a catalog part with `electrical.boardRules`, a `BOARD_FQBN` entry in `packages/sim/src/compile.ts`, and a template project if it is a student-facing board.

### 4. Agent tools, UI, docs, pilot feedback

- Tool definitions live in `packages/tool-registry/src/tools.ts` (shared API/MCP tool registry) and `packages/breadbox-agent-sdk/src/tools.ts` (agent SDK runtime tools), with the MCP stdio adapter in `cloud/mcp-server/`. Keep overlapping tool schemas aligned and add a test when changing tool contracts.
- UI work lives in `apps/web/src` (React + Vite + Three.js). Keep the dark theme tokens in `styles.css`.
- Run the app with `npm run dev:api` + `npm run dev:web` and include a screenshot in UI PRs when possible.

## Pull request checklist

- [ ] Focused change with a clear description ("what" and "why")
- [ ] Tests added/updated and `npm test` passes
- [ ] `npm run typecheck && npm run typecheck:web` clean
- [ ] `npm run bench` gate passes (if verifiers/catalog changed)
- [ ] `npm run catalog:validate` passes (if catalog changed)
- [ ] No secrets, API keys, `.env` files or student data committed
- [ ] SPDX/license headers respected (`// SPDX-License-Identifier: AGPL-3.0-only` or `# SPDX-License-Identifier: AGPL-3.0-only`); no AGPL/GPL code copied into `cloud/` (proprietary) packages
- [ ] Docs updated (`README.md`, `docs/STATUS.md`, ADRs for architectural changes)

Use the PR template in `.github/PULL_REQUEST_TEMPLATE.md`.

## Architectural decisions

Record significant design changes as a short ADR in `docs/adr/NNNN-title.md` (status, date, decision, consequences). Existing ADRs 0001–0011 cover the compiler pipeline, catalog-first design, tiered simulation, hybrid boundary, modular monolith, bounded agent tools, Fireworks backend, open-core boundary, CRDT-ready schema, WebGL2 baseline, and the WebGPU physics/RL engine.

## Reporting bugs / safety issues

- Bugs: open an issue with the project JSON (or template name), expected vs actual, and the diagnostics/serial output.
- Safety: if a diagnostic fails to flag a dangerous wiring (e.g., direct GPIO→motor, wrong battery polarity), mark the issue **safety** — those are prioritized.
- Never include real API keys or personal student data in issues.
