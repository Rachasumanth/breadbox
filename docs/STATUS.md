# Breadbox — Milestone Status (M0 → M3)

**Updated:** 18 December 2026 (T3 ngspice + MuJoCo co-simulation, ESP32 QEMU runtime, Tactile Hardware UI overhaul, 3D Model Wave 1)
**Directive:** complete all milestones one after the other, using the Fireworks API project `fw_<redacted>` as the AI backend.

## Verification summary (all run locally on 18 Dec 2026)

| Check | Command | Result |
|---|---|---|
| Catalog validation | `npm run catalog:validate` | **29 parts**, version 0.1.0 |
| TypeScript (core + web) | `npm run typecheck && npm run typecheck:web` | clean |
| Unit/integration tests | `npx vitest run` | **19 files, 74 tests passed** |
| Planted-fault bench | `npm run bench` | **54 cases (41 faults / 13 controls): 41/41 caught (100%), 0/13 false positives — GATE PASS** |
| Bench export | `npm run bench:export` | `.data/bench-export/{cases,predictions}.jsonl`, `summary.json` |
| Pilot/hardware validation | `npm run pilot:validate` | 8/8 projects PASS (incl. ESP32 QEMU boot); report at `docs/pilot/hardware-validation-report.md` |
| Pilot scoring | `npm run pilot:score` | sample pilot2 scorecard → **VERDICT: GO** |
| HIL replay | `npm run hil:replay -- --file docs/pilot/sample-hil-log.txt --expect '{"D2":1,"D3":1,"D13":1}'` | 3 frames, pins match |
| Web build | `npm run build:web` | vite build ok (~2 s) |
| API + UI | `npm run start:api` | `http://localhost:4311`, 29 parts, 8 templates, runtimes `{avr:true, rp2040:true, esp32Qemu:true}`, Fireworks configured |
| Live Fireworks agent | `smoke --scenario led-button`, `from-scratch`, `fix-9v`, HTTP `/agent` | all completed, proposals accepted with 0 errors/0 warnings |

---

## 3D Model Wave 1 — ten market IoT components ✅

**Goal:** build real 3D models for the components students can buy in India, one model per sub-agent, with screenshot-driven iteration and manager cross-verification against real parts.

| Deliverable | Status | Evidence |
|---|---|---|
| Market component list | Done | `docs/3d-models/iot-components-market.md` — 10 chosen parts with Indian vendor prices/sources + 10 next-wave parts |
| Manager plan + shared Blender kit | Done | `docs/3d-models/MANAGER-PLAN.md`, `assets/models3d/_lib/blender_kit.py` (mm helpers, materials, holes, text, GLB export, re-import QA renders) |
| 10 sub-agents, one model each, ≤5 concurrent | Done | Wave 1 A01–A05, Wave 2 A06–A10 after user-requested concurrency cap; all agents confined to their own `assets/models3d/<part-id>/` folder |
| Models built + iterated from screenshots | Done | `arduino-uno-r3`, `esp32-devkit-v1`, `hc-sr04`, `sg90-servo`, `l298n-module`, `tt-gear-motor`, `ssd1306-oled-i2c`, `lcd-16x2-i2c`, `dht11`, `relay-module-5v` — 160,213 tris, 5,092 KB total, 40 re-imported-GLB QA renders, 10/10 `qa.md` PASS |
| Manager cross-verification | Done | Contact sheet `assets/models3d/_qa/contact-sheet.png` + per-part views inspected; 3 follow-up fixes: SG90 mirrored top marking, L298N reversed terminal order, TT motor wheel orientation + catalog bbox `[70, 36, 65]` |
| In-app integration | Done | `Scene3D.tsx` GLTFLoader cache + per-instance cloned materials + primitive fallback; ten catalog `mechanical.model` entries; `npm run models:sync` → 10/10 GLBs in `apps/web/public/models`; verified in headless Chrome across rover, plant waterer, weather, ESP32, line follower, DHT11 blank canvas and mobile 390×844 — all 10 GLBs HTTP 200, zero console errors |
| Regression | Done | `npm run catalog:validate` ok (29 parts); `npm run typecheck` + `typecheck:web` clean; `npx vitest run` 19 files / 74 tests passed; `npm run build:web` ok |
| Supporting fix | Done | `packages/verifiers/src/erc.ts` guards board-specific checks when no controller board exists (blank canvas + DHT11 previously 500'd) |
| Full report | Done | `docs/3d-models/QA-REPORT.md` (per-part real-component comparison, stats, limitations) |

**Honest notes:** models use geometry + Principled materials (no image textures); some header pitches follow Breadbox catalog pin dots instead of physical 2.54 mm; OLED/LCD content is fixed emissive geometry; TT motor visible body is shorter than 70 mm to fit the 65 mm wheel inside the corrected `[70, 36, 65]` envelope; 16×2 LCD backpack sits on the rear top strip for back-view visibility; 19 catalog parts still use primitive fallback.

---

## UI/UX overhaul — "Tactile Hardware" frontend ✅

Rebuilt `apps/web` to the mockups in `UI/` (all 12 images inspected; 7 desktop + 5 mobile) without touching 3D model geometry:

| Deliverable | Status | Evidence |
|---|---|---|
| Design tokens & typography | Done | `apps/web/src/styles.css` — `#F4F4F2` dot-grid canvas, white/putty cards, 1px `#D8D8D2` hairlines, `#FF5500` orange, `#00B86B` emerald, `#F59E0B` amber, `#E02424` crimson, `#EAEAE5` LCD wells; self-hosted Inter + JetBrains Mono variable fonts (`apps/web/public/fonts`); 1.5px monoline icon set (`src/ui/icons.tsx`) |
| Welcome dashboard & onboarding (desktop + mobile) | Done | `src/ui/Welcome.tsx`: onboarding card with orange prompt, 2×2 starter templates, parts rail, AI welcome panel with quick actions, recent projects with live fault counts; mobile landing with banner, AI prompt, 2×2 templates, recent projects, 4-tab nav |
| Design mode | Done | Parts/Outliner tabs, category pills, 2-col part tiles with isometric glyphs, pointer drag ghost, orientation gizmo, layers card, bottom tool dock, Inspector (Transform / Electrical Specs / Pinout / Auto-wire), AI panel with Guide · Co-Build · Auto-Pilot dial |
| Wire mode | Done | Grouped Netlist & Pins (`POWER RAIL`, `GROUND`, `MOTOR DRIVER LOGIC`, `SENSORS`, `ACTUATORS & IO`, `FLOATING PINS`) with Connected / Active Route / Floating badges, colour swatches + snap / orthogonal / auto-route toggles, net inspector (colour, length mm, signal type, resistance Ω, max current) |
| Code mode | Done | Split pane: file tabs, syntax-highlighted editor (transparent textarea over highlighted `<pre>`), gutter pin tracing → live 3D pin callout, Output Terminal (real `arduino-cli` output), Live 3D Pin Reference, AI Code Assistant card; mobile code sheet with compile bar + AI suggestion bar |
| Simulate mode | Done | 3D fault callout cards anchored to diagnostics (leader lines + pulsing anchors), virtual-environment sliders (Obstacle Distance / Battery Charge / Motor PWM) + Broken-robot toggle, telemetry drawer (Power Budget bar, Logic Vcc & Motor Current LCD scopes, Serial Monitor, HIL), AI Co-Pilot diagnostic feed + Auto-Fix card |
| Export Kit | Done | Modal with 4 tabs: BOM (checkable rows, vendor sync, CSV/print), STL cards (real build123d enclosure + plate, DFM badges, download STL/STEP), Step-by-Step Wiring (checklist + active-step wire tags on 3D + print sheet), Flash Firmware (checklist + WebSerial + downloads); client-side ZIP writer (`src/zip.ts`) produces a real `*_export_kit.zip` with README, BOM/wiring CSV, guide.md, firmware and STL/STEP |
| Built-in `rover_v1` Broken Robot demo | Done | Obstacle-Avoiding Rover starter loads with motors fed from the 5V rail: Simulate shows `CRITICAL: 5V RAIL OVERLOAD` (1.97 A / 0.50 A, 393%), motor-stall warning, red budget bar, sagging Vcc scope, and Auto-Fix card. **Live `Auto-Fix via AI` run:** proposal in 28.2 s (11 turns, 94,730 tokens, $0.0046), 0 errors / 0 warnings → Accept & Apply → **0 Faults**; `Broken robot` toggle restores/breaks wiring deterministically |
| Keyboard shortcuts & interaction | Done | V/G/R/W/M/X/Del, F, Space, `/` (part search in Design, netlist filter in Wire), Ctrl/⌘+K AI command, Ctrl/⌘+Z / Shift+Z undo/redo (60-step history), Tab toggle sidebars, Esc cancel/close; verified via headless Chrome |
| Responsive verification | Done | Headless Chrome (Playwright) screenshots at 1512×900, 1280×800, 1024×768, 390×844: Welcome, Design, Wire, Code, Simulate, Export Kit (BOM / STL / Wiring / Flash), mobile dashboard, design, code, simulate, telemetry, agent/inspector, menu, export wiring; **zero console errors**; interactions tested (add part, undo/redo, net select, pin trace, Explain Physics, broken toggle → 0 faults, ZIP + BOM downloads, shortcuts, classroom/preferences/file menu) |
| 3D models | Untouched | `Scene3D.tsx` geometry, wire tubes and pin-picking logic unchanged; only theme colours (transparent canvas, light labels/grid, orange selection/ghost highlights) |

**Honest notes:** 3D parts still render as dimension-accurate primitives (no GLB meshes — out of scope for this UI pass); the "Auto-Gen Code from Wiring" and "Apply Suggestion" buttons call the real Fireworks agent; voice buttons use the browser Web Speech API when available and show a toast otherwise; STL generation takes ~10–14 s (two build123d jobs) and shows in-card progress.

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
| ESP32 QEMU runtime | **Done — working runtime + simulation test** | Installed Espressif QEMU 9.2.2 (`qemu-system-xtensa`) at `~/.local/opt/esp-qemu/qemu/bin/`; `Esp32QemuRuntime` merges bootloader (0x1000) + partitions (0x8000) + boot_app0 (0xe000) + app (0x10000) into a 4 MB flash image, boots `-machine esp32`, streams UART0 serial; new **`esp32-blink-button`** template (no Wi-Fi) + `packages/sim/src/esp32-qemu.test.ts` — **4 tests pass** (flash merge, compile + QEMU boot, `ESP32 ready` banner + loop lines, no crash); API `/simulate` returns `runtime: "esp32-qemu"`; `/health` reports `esp32Qemu: true`. **Limitation:** the emulated ESP32 has no Wi-Fi/BT radio — the Wi-Fi `esp32-weather-station` firmware compiles/passes ERC+power but crashes in QEMU (handled with a clear error message); GPIO peripherals are not bridged to virtual devices (serial-level verification). |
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
| T3 co-simulation (ngspice transient + MuJoCo articulated rover) | **Done** | Built **ngspice 47** from source (`~/.local/opt/ngspice/bin/ngspice`, one-line patch for XSPICE-disabled builds) and installed **MuJoCo 4.2.0** (`pip install mujoco`); `services/physics/co_sim.py` + `packages/physics`: SPICE transient of battery Rint + driver drop + 2 motor R/L/back-EMF branches + bulk cap + base load (stall at t=0.5 s), parsed waveform drives MuJoCo torque `kt·I(t)` on an articulated 2-wheel rover (free chassis + hinge wheels + caster). `packages/physics/src/cosim.test.ts` — **4 tests pass**: 2S pack (ngspice 0.70 A → 1.72 A, battery 8.30 → 8.14 V, matches analytic solver within 2 %; rover travels 0.78 m, wheels 54 rad/s), 9V PP3 (deeper sag > 1.5 V + `NGSPICE_BATTERY_SAG` warning, shorter distance), blocked wheels stop the rover, request extraction. API `POST /cosim`. |
| T3 coupled electromechanical model (in-browser AVR) | Done | `AvrSimulator` dynamic power loop (1 ms): motor current from actual PWM duty / stall flags, battery internal resistance sag, regulator dropout, bulk-capacitor RC smoothing, **real brownout reset** (CPU + USART reset, firmware restarts). Tests: 2S pack stall (1.7 A, 8.14 V, no reset); 9V PP3 sag (6.4 V); weak supply → brownout events + banner printed twice. Tool `run_simulation` accepts `stalls`, API `/simulate` passes them; UI/agent see `power` state. |
| ngspice transient | **Done** | See the ngspice + MuJoCo co-simulation row above (built from source + coupled test). |
| Yjs multiplayer | Done | `packages/collab` (granular Y.Map document mapping + diff), API WebSocket hub `/collab/:projectId` (`apps/api/src/collab.ts`) with presence, relay, debounced persistence; browser `CollabClient` integrated in the editor (online pill, peers, selection presence); tests: 3 collab package tests + WS hub integration test with two clients |
| Share links + comments + teacher dashboard | Done | see M2 |
| HIL telemetry | Done (protocol tested in simulation; real board needs WebSerial hardware) | `packages/telemetry`: `@B:{json}` protocol parser, firmware instrumentation (`instrumentFirmware` adds `breadbox_telemetry.h`, switches to 115200), comparison helper; test instruments + compiles + simulates line-follower and parses real telemetry frames from the emulated UART; UI: "＋ HIL telemetry" button + HIL bench connect panel (`apps/web/src/hil.ts`) |
| MCP adapter | Done | `cloud/mcp-server`: stdio JSON-RPC MCP server (`initialize`, `tools/list`, `tools/call`, `ping`), exposes all 15 tools, optional `--project`/`--template`/`--save`; integration test spawns the server and exercises initialize/list/call/mutate |
| Bench export / omninvent compatibility | Done | `npm run bench:export` → cases.jsonl, predictions.jsonl, summary.json |
| Catalog contribution workflow | **Done** | `CONTRIBUTING.md` (PR checklist, license/CLA, dev setup), `docs/catalog-contribution.md` (4-layer part guide), `.github/PULL_REQUEST_TEMPLATE.md`, `catalog:validate` now validates draft JSON in `packages/catalog/parts/`, `packages/catalog/src/catalog.test.ts` invariants |
| Pilot/hardware validation scripts | **Done** | `scripts/hardware-validation.ts` (`npm run pilot:validate` → all 8 projects PASS incl. ESP32 QEMU boot + sim-vs-real recording sheet), `scripts/pilot-score.ts` (`npm run pilot:score` go/no-go scorecard, 5 tests), `scripts/hil-replay.ts` (`npm run hil:replay` telemetry log replay, 2 tests) |
| Infra (Docker/CI) | Files added, not executed here | `Dockerfile`, `infra/docker-compose.yml`, `.github/workflows/ci.yml` (docker unavailable in this environment) |

---

## Known limitations / notes

### Hardware / environment-blocked (not code gaps)
1. **Physical WebSerial flashing / HIL on real boards** — protocol-tested (STK500 mock bootloader, telemetry from emulated UART), but requires physical boards + Chromium desktop to execute end-to-end.
2. **Student pilot gates (5–10 and 10–20 students)** — pilot pack, bench report, scorecard and HIL replay are ready (`docs/pilot/`), but real students + kits are required to run the gates.
3. **Live vendor storefronts** — Robocraze returns HTTP 429 and Zbotic HTTP 403 from this network; adapters are fixture-tested and fall back to curated INR prices gracefully.
4. **Docker / GitHub Actions** — `Dockerfile`, `infra/docker-compose.yml`, `.github/workflows/ci.yml` are provided; Docker is not installed in this environment and Actions cannot be run locally.

### Runtime / product limitations
5. **ESP32 emulation (QEMU)** — runs real firmware over UART0, but the emulated ESP32 has no Wi-Fi/BT radio (Wi-Fi sketches crash under QEMU; compile/ERC/power still work) and external GPIO peripherals are not bridged to virtual Breadbox devices yet. RP2040 (Pico) emulation is fully in-browser; AVR is instruction-accurate with full device models.
6. Persistence remains a JSON file (`.data/store.json`); Postgres/Redis were not introduced.
7. Ten Wave-1 parts now use bundled GLB meshes (`apps/web/public/models`); the other 19 parts still render as dimension-accurate primitives. Remaining 3D limitations are listed in `docs/3d-models/QA-REPORT.md`.
8. ngspice and MuJoCo are host-installed tools (`~/.local/opt/ngspice/bin/ngspice`, `pip install mujoco`); the co-simulation tests skip cleanly if either is missing.

## Commit history

- `872f9cd` — M0/M1 MVP: schema, catalog, verifiers, AVR compile+sim, Fireworks agent, API and 3D web editor
- `3acf0d8` — M1 completion, M2 (ESP32, CAD/DFM, sourcing, sharing/classroom), M3 (T3, Yjs multiplayer, HIL telemetry, MCP, bench export, CI/Docker, pilot pack)
- (this commit) — RP2040 in-browser emulation (M2 fallback) + Pico template/tests, catalog contribution workflow, pilot/hardware validation scripts (pilot:validate, pilot:score, hil:replay)
