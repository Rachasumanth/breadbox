# Breadbox — Milestone Status (M0 → M3)

**Updated:** 18 December 2026
**Directive:** complete all milestones one after the other, using the Fireworks API project `fw_<redacted>` as the AI backend.

## Verification summary (all run locally on 18 Dec 2026)

| Check | Command | Result |
|---|---|---|
| Catalog validation | `npm run catalog:validate` | **29 parts**, version 0.1.0 |
| TypeScript (core + web) | `npm run typecheck && npm run typecheck:web` | clean |
| Unit/integration tests | `npx vitest run` | **17 files, 65 tests passed** |
| Planted-fault bench | `npm run bench` | **53 cases (41 faults / 12 controls): 41/41 caught (100%), 0/12 false positives — GATE PASS** |
| Bench export | `npm run bench:export` | `.data/bench-export/{cases,predictions}.jsonl`, `summary.json` |
| Pilot/hardware validation | `npm run pilot:validate` | 7/7 projects PASS; report at `docs/pilot/hardware-validation-report.md` |
| Pilot scoring | `npm run pilot:score` | sample pilot2 scorecard → **VERDICT: GO** |
| HIL replay | `npm run hil:replay -- --file docs/pilot/sample-hil-log.txt --expect '{"D2":1,"D3":1,"D13":1}'` | 3 frames, pins match |
| Web build | `npm run build:web` | vite build ok (~2 s) |
| API + UI | `npm run start:api` | `http://localhost:4311`, 29 parts, 7 templates, runtimes `{avr:true, rp2040:true, esp32Qemu:false}`, Fireworks configured |
| Live Fireworks agent | `smoke --scenario led-button`, `from-scratch`, `fix-9v`, HTTP `/agent` | all completed, proposals accepted with 0 errors/0 warnings |

---

## M0 — Foundations ✅

| Plan item | Status | Evidence |
|---|---|---|
| Schema (`ProjectDoc`, `ComponentPackage`, `Diagnostic`) + referential validation | Done | `packages/schema` |
| Catalog v0 | Done (exceeded: **29 parts**) | boards (Uno, Nano, **ESP32 DevKit V1**, **Raspberry Pi Pico RP2040**), sensors, actuators, drivers, displays, power, passives, mechanical; `catalog:validate` ok |
| Netlist + T0 ERC | Done (20+ rules) | AVR + ESP32 rules: strapping pins, input-only pins, flash bus, ADC2+Wi-Fi conflict, 5 V on 3.3 V pin, GPIO overload, missing ground, I2C/PWM/ADC/UART/VIN/voltage/collisions |
| Planted-fault bench | Done (53 cases) | `npm run bench` → 100% catch, 0% FP; exportable public format |
| Repo/CI/deploy skeleton | Done | npm workspaces, vitest, `.github/workflows/ci.yml`, `Dockerfile`, `infra/docker-compose.yml` |

## M1 — Golden path ✅

| Plan item | Status | Evidence |
|---|---|---|
| 3D workbench (Three.js) | Done | orbit/zoom, click-select, labels, wire tubes, **3D pin picking for wiring**, **3D STL preview** |
| Catalog drawer, inspector, pin wiring/disconnect, undo-free move/edit | Done | `apps/web/src/App.tsx`, `Scene3D.tsx`, `wiring.ts` |
| Cloud compile (arduino-cli) | Done | AVR (HEX) + **ESP32 (BIN)**; structured diagnostics; cached; ~0.5–1.5 s AVR, ~4.5–14 s ESP32 |
| T1 simulation (avr8js + device models) | Done | LED, button, buzzer, SSD1306 OLED framebuffer (I2C), 16×2 I2C LCD, HC-SR04, servo, TT motor via L298N/TB6612, relay/pump, ADC analog, serial |
| Diagnostics + one-click fixes | Done | deterministic fixes: 9V→2S 18650, L298N→TB6612FNG full pin remap + STBY, 470 µF cap insertion |
| Agent harness v1 (Fireworks) | Done | 15 typed tools, staged proposals, diff + patch, verifier report, anchor locks, budgets, usage/cost; 4 live runs succeeded |
| Ghost-diff 3D preview | Done | proposal preview renders staged doc in translucent green in 3D with Accept/Reject |
| BOM + guide artifacts | Done | BOM (INR vendor offers), wiring table CSV, build guide Markdown, assembly steps, API `/artifacts/guide` |
| AVR WebSerial flashing | Done (protocol-tested) | `packages/flash` STK500/optiboot implementation + `MockOptibootTransport` tests (700-byte image, 6 pages, non-zero base address); browser WebSerial transport + Flash via USB / HEX download in UI |
| Pilot pack | Done | `docs/pilot/{teacher-guide,student-handout,survey,pilot-script}.md` |

## M2 — ESP32 + power + CAD/DFM + sourcing + sharing ✅

| Plan item | Status | Evidence |
|---|---|---|
| ESP32 board support | Done | `esp32-devkit-v1` part (3.3 V, brownout 2.43 V, strapping/input-only/flash/ADC2 rule data), ESP32 weather-station template |
| ESP32 compile | Done | `esp32:esp32:esp32` FQBN → `.bin` artifact (`artifactFormat: 'bin'`); test compiles real sketch (~14 s) |
| ESP32 ERC rules | Done | `ERC_STRAPPING_PIN`, `ERC_INPUT_ONLY_PIN`, `ERC_FLASH_PIN`, `ERC_ADC2_WIFI_CONFLICT`, `ERC_5V_ON_3V3_PIN`; bench faults all caught |
| ESP32 power (`wifi_burst`) | Done | power solver generalized to 3.3 V main rail; ESP32 weather station = 422 mA burst / 600 mA limit, rail 3.09 V; overload fault caught |
| ESP32 QEMU worker | **Adapter ready; QEMU binary absent in env** | `packages/sim/src/qemu.ts`: `detectQemu`, `buildEsp32QemuArgs`, `Esp32QemuRuntime`, typed `Esp32QemuUnavailableError`; `/simulate` returns structured "compiled but QEMU unavailable" result. No `qemu-system-xtensa` installed in this environment (documented limitation). |
| **M2 fallback: RP2040 in-browser emulation** | **Done — working runtime + simulation test** | `raspberry-pi-pico` catalog part + board rules; `rp2040:rp2040:rpipico` compile → `.bin` + `.uf2`; `Rp2040Simulator` (rp2040js + vendored open-source bootrom, USB CDC + UART0 serial, GPIO/PWM/device models); `pico-blink-button` template; `packages/sim/src/rp2040.test.ts` — **5 tests pass** (LED blink 250 ms on/off, button press prints `pressed` over USB CDC + turns LED/buzzer on, release turns buzzer off, generic pin injection); API `/simulate` returns `runtime: "rp2040"`; UI downloads `.uf2` |
| T2 power solver + fixes | Done (earlier) | extended for 3.3 V boards; 9V PP3, USB overload, pump rail faults in bench |
| Parametric CAD + DFM (build123d) | Done | `services/cad/generate.py` + `packages/cad`: mounting plate (holes from mount frames + corners) and enclosure + lid (screw bosses, USB cutout); exact B-rep STEP + binary STL; DFM via trimesh: watertight/volume, overhang %, wall thickness, clearance, interference; tests pass (~3 s per part) |
| CAD in UI + API | Done | `POST /cad/generate`; CAD tab with Generate, DFM badges/diagnostics, STL/STEP download, 3D STL preview |
| Regional sourcing sync | Done (fixtures; live endpoints blocked in env) | `packages/sourcing`: Robocraze (Shopify suggest.json) + Zbotic (WooCommerce Store API) adapters, token matching, snapshot overlay, graceful 429/403 handling; 6 tests; API `/sourcing/status`, `/sourcing/sync`, BOM pricing source note, UI "Sync vendor prices" button; CLI `npm run sourcing:sync`. Live calls from this network returned HTTP 429/403 (rate-limit/Cloudflare) — handled gracefully. |
| Read-only share links | Done | `POST /projects/:id/share`, `GET /share/:token`; UI share modal + copy link; `/share/<token>` loads read-only workbench (no catalog/AI/editing) with teacher comments |
| Classroom / teacher view + comments | Done | `GET /classroom/overview` (3 seeded assignments + per-project checks/comments/share), comments API; UI Classroom modal with assignments, project table, comments |
| Pilot #2 kit prep | Done (docs/scripts; physical pilot not run here) | pilot pack + BOM CSV + build guide + `pilot:validate` bench report (`docs/pilot/hardware-validation-report.md`) |

## M3 — Depth, collaboration, HIL, ecosystem ✅

| Plan item | Status | Evidence |
|---|---|---|
| T3 coupled electromechanical model | Done | `AvrSimulator` dynamic power loop (1 ms): motor current from actual PWM duty / stall flags, battery internal resistance sag, regulator dropout, bulk-capacitor RC smoothing, **real brownout reset** (CPU + USART reset, firmware restarts). Tests: 2S pack stall (1.7 A, 8.14 V, no reset); 9V PP3 sag (6.4 V); weak supply → brownout events + banner printed twice. Tool `run_simulation` accepts `stalls`, API `/simulate` passes them; UI/agent see `power` state. |
| ngspice transient | Not implemented (documented) | Replaced by deterministic dynamic DC/RC model above; `ngspice` binary is not installed in this environment. |
| Yjs multiplayer | Done | `packages/collab` (granular Y.Map document mapping + diff), API WebSocket hub `/collab/:projectId` (`apps/api/src/collab.ts`) with presence, relay, debounced persistence; browser `CollabClient` integrated in the editor (online pill, peers, selection presence); tests: 3 collab package tests + WS hub integration test with two clients |
| Share links + comments + teacher dashboard | Done | see M2 |
| HIL telemetry | Done (protocol tested in simulation; real board needs WebSerial hardware) | `packages/telemetry`: `@B:{json}` protocol parser, firmware instrumentation (`instrumentFirmware` adds `breadbox_telemetry.h`, switches to 115200), comparison helper; test instruments + compiles + simulates line-follower and parses real telemetry frames from the emulated UART; UI: "＋ HIL telemetry" button + HIL bench connect panel (`apps/web/src/hil.ts`) |
| MCP adapter | Done | `cloud/mcp-server`: stdio JSON-RPC MCP server (`initialize`, `tools/list`, `tools/call`, `ping`), exposes all 15 tools, optional `--project`/`--template`/`--save`; integration test spawns the server and exercises initialize/list/call/mutate |
| Bench export / omninvent compatibility | Done | `npm run bench:export` → cases.jsonl, predictions.jsonl, summary.json |
| Catalog contribution workflow | **Done** | `CONTRIBUTING.md` (PR checklist, license/CLA, dev setup), `docs/catalog-contribution.md` (4-layer part guide), `.github/PULL_REQUEST_TEMPLATE.md`, `catalog:validate` now validates draft JSON in `packages/catalog/parts/`, `packages/catalog/src/catalog.test.ts` invariants |
| Pilot/hardware validation scripts | **Done** | `scripts/hardware-validation.ts` (`npm run pilot:validate` → all 7 projects PASS + sim-vs-real recording sheet), `scripts/pilot-score.ts` (`npm run pilot:score` go/no-go scorecard, 5 tests), `scripts/hil-replay.ts` (`npm run hil:replay` telemetry log replay, 2 tests) |
| Infra (Docker/CI) | Files added, not executed here | `Dockerfile`, `infra/docker-compose.yml`, `.github/workflows/ci.yml` (docker unavailable in this environment) |

---

## Known limitations / notes

1. **ESP32 emulation** requires `qemu-system-xtensa`; compile, ERC and power checks work without it. The QEMU worker bridge is stubbed behind `Esp32QemuRuntime`. **RP2040 (Pico) emulation is fully working in-browser** via rp2040js (M2 fallback executed).
2. **Live vendor price sync** is blocked from this network (Robocraze 429, Zbotic 403); adapters are fixture-tested and fail gracefully, keeping curated INR prices.
3. **Physical hardware steps** (WebSerial flashing, HIL from a real board) are verified via protocol-level tests (STK500 mock bootloader, telemetry from simulated UART) but not on physical boards in this environment.
4. **Real-student pilots** are prepared (scripts, handouts, surveys, kit BOMs, `pilot:validate` bench sheet, `pilot:score` scorecard, `hil:replay` telemetry checker) but physical pilot sessions with students are not executable in this environment.
5. Persistence remains a JSON file (`.data/store.json`); Postgres/Redis were not introduced (no Docker in env).
6. GLB meshes are not bundled — parts render as dimension-accurate primitives; schema supports `mechanical.model`.
7. `ngspice` transient co-simulation is replaced by the deterministic T3 coupled model.

## Commit history

- `872f9cd` — M0/M1 MVP: schema, catalog, verifiers, AVR compile+sim, Fireworks agent, API and 3D web editor
- `3acf0d8` — M1 completion, M2 (ESP32, CAD/DFM, sourcing, sharing/classroom), M3 (T3, Yjs multiplayer, HIL telemetry, MCP, bench export, CI/Docker, pilot pack)
- (this commit) — RP2040 in-browser emulation (M2 fallback) + Pico template/tests, catalog contribution workflow (CONTRIBUTING + docs + draft validation), pilot/hardware validation scripts (pilot:validate, pilot:score, hil:replay)
