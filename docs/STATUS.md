# Breadbox — Milestone Status (M0 → M3)

**Updated:** 18 December 2026 (T3 co-sim, ESP32 QEMU, Tactile Hardware UI, 3D Wave 1, 100-component working 3D catalog)
**Directive:** complete all milestones one after the other, using the Fireworks API project `fw_<redacted>` as the AI backend.

## Verification summary (all run locally on 18 Dec 2026)

| Check | Command | Result |
|---|---|---|
| Catalog validation | `npm run catalog:validate` | **100 parts**, version 0.1.0 |
| TypeScript (core + web) | `npm run typecheck && npm run typecheck:web` | clean |
| Unit/integration tests | `npx vitest run` | **19 files, 76 tests passed** |
| Planted-fault bench | `npm run bench` | **54 cases (41 faults / 13 controls): 41/41 caught (100%), 0/13 false positives — GATE PASS** |
| Bench export | `npm run bench:export` | `.data/bench-export/{cases,predictions}.jsonl`, `summary.json` |
| Pilot/hardware validation | `npm run pilot:validate` | 8/8 projects PASS (incl. ESP32 QEMU boot); report at `docs/pilot/hardware-validation-report.md` |
| Pilot scoring | `npm run pilot:score` | sample pilot2 scorecard → **VERDICT: GO** |
| HIL replay | `npm run hil:replay -- --file docs/pilot/sample-hil-log.txt --expect '{"D2":1,"D3":1,"D13":1}'` | 3 frames, pins match |
| Web build | `npm run build:web` | vite build ok (~2 s) |
| API + UI | `npm run start:api` | `http://localhost:4311`, **100 parts**, 8 templates, 100 GLBs, runtimes `{avr:true, rp2040:true, esp32Qemu:true}`, Fireworks configured |
| Live Fireworks agent | `smoke --scenario led-button`, `from-scratch`, `fix-9v`, HTTP `/agent` | all completed, proposals accepted with 0 errors/0 warnings |

---

## Real-time WebGPU physics + RL engine — Milestone 3: Backend VM Detached RL Service ✅

New Python service **`backend/rl_engine/`** (FastAPI + SQLite WAL + detached OS-process workers + headless MuJoCo 4.2 + Gymnasium + Stable-Baselines3 PPO). Fastify proxies `/api/rl/*` (HTTP + WebSocket) to `RL_ENGINE_URL` (default `http://127.0.0.1:8000`) and reports `rlBackend` in `/health`.

| Deliverable | Evidence |
|---|---|
| API + queue | `rl_engine/main.py` (create/list/get/stop/resume jobs, artifacts download, rollout, reward-prompt, WebSocket stream, `/health` + `/api/rl/health`), `store.py` (SQLite WAL jobs/metrics/checkpoints/logs), `stream.py` (live metrics/logs/status/rollout, reconnect-safe) |
| Detached workers | `worker.py` + `subprocess.Popen(..., start_new_session=True)`; verified in pytest that a running job survives API process restart and finishes with artifacts; stop → graceful checkpoint (`paused`) → resume from checkpoint |
| Headless env | `env.py`: loads `manifest.mjcf` verbatim, 240 Hz physics / 20 Hz control, raycast ultrasonic cone + side rays + IMU + encoders, Python mirror of the electrical solver (`electrical.py`), brownout reset hold, domain randomization (mass ±10%, friction ±25%, torque ±15%, noise, SoC), 4 task presets + reward shaping (`tasks.py`) + Fireworks prompt-to-reward |
| Parity | `tests/test_parity.py` passes against shared TS fixtures (`packages/digital-twin/fixtures/parity`), including electrical solver, raycast, ultrasonic, IR and surfaces |
| Trainer + exports | `trainer.py` (SB3 PPO, SubprocVecEnv, metrics → SQLite, eval rollouts → `rollout.json`, checkpoints, stop flag), `export.py` (deterministic actor → `policy.onnx` dynamic batch, `policy.json`, int8 `policy_weights.h` + `breadbox_policy.h`, firmware `.ino`, `firmware_bundle.zip`), `firmware_template.py` (manifest pin map, HC-SR04 read, L298N drive, PWM cap for power-safe) |
| Verified | `pytest` → **17 tests passed** (`test_parity`, `test_env`, `test_train_export`, `test_detached_jobs`, `test_api_ws`); C inference matches ONNX within 1e-4; generated firmware compiles with `arduino-cli` for Uno (10,048 B flash / 730 B RAM) |

## Real-time WebGPU physics + RL engine — Milestone 4: RL Studio UI & Closed-Loop Verification ✅

| Deliverable | Evidence |
|---|---|
| RL Studio UI | `apps/web/src/ui/sim/RLStudio.tsx` + `useRlStudio.ts` + `rlApi.ts`: task presets, prompt-to-reward, hyperparameters, launch, persisted active job (localStorage), live WS metrics charts (reward / success / brownout / collision / throughput), 3D rollout playback (`RolloutViewer.tsx`, qpos keyframes), checkpoints, artifact downloads, job history/reconnect |
| Hardware badges | Top bar + Sim sub-bar: `Client: WebGL2 Fallback` (or `Client: WebGPU`), `RL Backend: Connected (VM)` / `Offline`, `Training: X% (Detached)` while a detached job runs |
| Checkpoint in 3D | `Load Checkpoint in 3D Sim` fetches `policy.onnx` + `policy.json`, lazy-loads ONNX Runtime Web in the worker (WebGPU → WASM fallback), resets the arena and runs the policy; verified robot drives under the trained policy (duties 0.71/0.47 → 0.76/0.79, speed ~0.95 m/s) |
| Browser-close persistence | Playwright: submit 30k-step job (8 envs), close the tab while `Training: 7% (Detached)`, reopen → same job reconnected live (`live stream`), completed with charts/rollout/artifacts |
| Export Kit policy tab | `Export Kit → 5. RL Policy Firmware`: artifact list, `Verify & Compile Policy Firmware` (arduino-cli → 10,048 B `.hex`), `Download firmware_bundle.zip`, and “Download Complete Kit” ZIP now includes `rl-policy/*` (onnx, json, headers, sketch, bundle, compiled hex, README) alongside BOM/wiring/STLs/STEP |
| Verification | Playwright E2E: submit → live charts → close/reopen reconnect → completion → load checkpoint in 3D sandbox → compile policy firmware → download kit, **0 console errors**; TS `npx vitest run` 20 files / 101 tests; `pytest` 17 tests; typechecks clean; `npm run bench` PASS |

Screenshots: `docs/sim/screenshots/rl-studio-job.png`, `rl-studio-rollout.png`, `rl-policy-sandbox.png`, `rl-export-policy.png`, `rl-training-live.png`.

**Honest notes:** short UI demo runs (30k steps ≈ 1–2 min on 8 CPU envs) learn partial behaviour (obstacle-avoidance policy avoids collisions but may leave the arena bounds; success rate still low) — convergence needs 100k+ steps. The generated firmware uses a single forward HC-SR04 reading and assumes 8 V battery / 5 V rail without IMU/encoders, so waypoint/maze policies rely on features not present on the minimal sketch. WebGPU EP for ONNX/browser cannot be exercised in this GPU-less headless Chrome (WASM fallback used and reported in the UI).

## Real-time WebGPU physics + RL engine — Milestone 2: Client WebGPU Arena & Coupled Physics Engine ✅

The `SIMULATE` tab is now a live 3D physics sandbox (Three.js `WebGPURenderer` with automatic WebGL2 fallback) backed by a dedicated Web Worker running **MuJoCo WASM** at 240 Hz physics substeps / 60 Hz frames, coupled to AVR firmware and the electromechanical solver from Milestone 1.

| Deliverable | Evidence |
|---|---|
| Worker engine (`apps/web/src/sim/`) | `SimWorker.ts` + `engine/` (`mujocoRuntime`, `mcuBridge`, `policyRuntime`, `domainRandomizer`), strict in-order message queue, `SimEngineClient` store, `useSimEngine` hook (main thread never steps physics) |
| Closed loop | Sensors raycast real arena geometry from MuJoCo site poses (9-ray ultrasonic cone with 30 ms latency + noise, IR line patches, IMU, encoders) → `avr8js` firmware runs in lockstep → solver computes battery sag/back-EMF/stall current/regulator foldback → torque + servo targets applied to MuJoCo |
| Real failure physics | Broken-rover wiring genuinely collapses the 5V rail (`BROWNOUT: rail-5v 4.29 V < 4.30 V — MCU reset`), MCU resets and restarts firmware in a reset loop; healthy rover drives to the wall (x≈0.82 m), stops, pans the SG90 45°↔135° with stable 4.96–4.98 V rail, battery sags 8.1→8.0 V and SoC drains; AI `Auto-Fix via AI` → `Accept & Apply` recompiles the twin + firmware, preserves the arena and re-runs it with **0 brownouts** |
| 3D arena (`render/`) | `SimArena.tsx` + `SimRenderer.ts`: WebGPURenderer (WebGL2 fallback badge), shadows, physical ground plane, GLB robot assembly on a visual chassis deck (wheel spin from physics joints, panning servo horn + ultrasonic, live orange raycast cone, velocity/torque arrows, stall/brownout/collision overlays), 4 camera modes (Orbit / Follow / Top-Down / Sensor POV) |
| GPU raycast compute | `raycastCompute.ts`: TSL compute batched raycast (`instancedArray`, `Fn`, `Loop`) for WebGPU; clean CPU fallback when WebGPU is unavailable (this sandbox's headless Chrome has no GPU adapter, so automated runs exercise the WebGL2 fallback) |
| Sandbox controls | Arena builder (wall / box / cylinder / ramp / carpet / gravel / line patches, select/drag/scale/rotate/delete), poke tool (drag robot → impulse), battery starting SoC slider, Domain Randomization Preview (mass ±10%, friction ±25%, torque ±15%, noise), time controls Play/Pause/Step/Reset/0.25×–4× |
| Real telemetry | `TelemetryPanel.tsx` passive monitor: live rail/battery scopes from worker ring buffers (no synthetic waveforms), fault chips, real MCU UART serial, physics step-rate, speed/RPM/ultrasonic readouts |
| UI | `SimSubBar` (`Sandbox Test | RL Studio` + `Client: WebGL2 Fallback` / `RL Backend` / training badges in top bar), `SandboxToolbar`, `ArenaPanel`, mobile sandbox view; Tactile Hardware theme preserved |
| Platform fixes | Hardware PWM duty read from ATmega328P timer registers in `AvrSimulator` (Timer1 OC1A/OC1B), obstacle-rover template moved ENB→D11 (Timer2) and ECHO→D12 so the Servo library's Timer1 does not disable motor B; SG90 pan servo tuned (armature/kp/kv) for stable 0.15 s sweeps |
| Verification | `npx vitest run` → **20 files / 101 tests**; `npm run typecheck && typecheck:web` clean; `npm run bench` gate PASS (41/41, 0/13 FP); Playwright: healthy rover, broken rover brownout reset loop, AI fix accept→re-run (0 brownouts), arena add/select/delete/drag/scale, poke, camera modes, pause/step/4×, SoC 30% → 7.18 V, randomization toggle, mobile 390×844 — **0 console errors** |

Screenshots: `docs/sim/screenshots/` (`sandbox-rover-closeup.png`, `sandbox-follow-camera.png`, `sandbox-top-down.png`, `sandbox-sensor-pov.png`, `sandbox-broken-brownout.png`, `sandbox-after-ai-fix.png`, `sandbox-arena-edit.png`, `sandbox-mobile.png`).

## Real-time WebGPU physics + RL engine — Milestone 1: Digital Twin Compiler ✅

New workspace package **`@breadbox/digital-twin`** (`packages/digital-twin/`): one canonical `DigitalTwinManifest` (`breadbox.digital-twin/0.1`) compiled from `ProjectDoc + catalog`, embedding canonical **MJCF** + **URDF** strings plus structured mechanical / sensor / electrical / arena data.

| Deliverable | Evidence |
|---|---|
| Mechanical graph | `mechanical.ts`: freejoint chassis + composite mass/CoM/inertia, 2 hinge wheel joints, low-friction caster, pan-servo hinge with HC-SR04 on its rotating child body, collision geoms, render placements for all 100 catalog GLBs |
| Sensor mounts | `sensors.ts`: HC-SR04 cone on the scan servo child joint (TRIG D10 / ECHO D11), underside IR line sensors (D2/D3), IMU, wheel encoders |
| Electrical netlist | `electrical.ts`: 2S 18650 OCV curve, Uno 5V linear regulator (500 mA, foldback), L298N 2 V drop, loads, 470 µF cap, pin map; broken-rover wiring detected as `MOTOR_POWER_ON_LOGIC_RAIL` |
| Real-time solver | `electrical-solver.ts`: battery SoC/Rint sag, back-EMF, stall current, driver drop, regulator foldback, cap smoothing; healthy rover 5V rail stable, broken rover browns out at 4.27 V (< 4.3 V) |
| Raycast | `raycast.ts`: OBB / cylinder / ramp / ground-patch raycasts, 9-ray ultrasonic cone, IR line reflectance; mirrored in Python for backend parity |
| Exporters | `mjcf.ts` (`buildMjcf(robot, arena)`, hot-swap on arena edits via `recompileArena`) + `urdf.ts` |
| Tests | `packages/digital-twin/src/compiler.test.ts`: **25 tests** incl. Python MuJoCo compile + mass check for all 8 templates, URDF XML validation, parity fixtures (`fixtures/parity/`, regenerate with `npm run twin:parity`) |

## Parts showcase — real component images ✅

Replaced the vector part glyphs in the Parts library and Welcome starter list with 100 real component images (`apps/web/public/parts/*.webp`, 666 KB total). 90 were generated with the local `agy` CLI image generator (single photos + 3×3/4×4 product-photo grids split into cells); the 10 simplest passives/mechanical parts use the project's own GLB iso renders. `PartThumb` renders the WebP with automatic SVG glyph fallback. Prompts/manifest/contact sheet in `assets/parts-images/`; rebuild script `scripts/parts-images-build.py`; screenshot `docs/3d-models/screenshots/app-parts-real-images.png`. Playwright: 100/100 thumbnails HTTP 200, zero fallback glyphs, zero console errors.

## 3D Model Wave 2 — 100 working IoT components ✅

**Goal:** grow Breadbox from 29 to **100** IoT components ranked from global usage research, and make the 3D models **working** (simulation-bound digital twins) instead of static props — built by **5 sub-agents in parallel at a time**.

| Deliverable | Status | Evidence |
|---|---|---|
| Global top-100 research | Done | 5 parallel research agents → `docs/3d-models/research/01…05-*.md` (distributor best-sellers, kits, surveys, market reports across US/EU/India/China/Japan); canonical ranked list in `05-global-popularity-synthesis.md` |
| 100-part catalog | Done | 29 curated base + 71 new parts in `packages/catalog/src/parts-extra.ts` (generated by `scripts/gen-parts-extra.py`); new `connectivity` category + 8 new device kinds; `npm run catalog:validate` → **100 parts** |
| 90 new working GLBs | Done | 15 batches × 6 models in `assets/models3d/_batches/batch-01…15`, built by 15 sub-agents in 3 waves of 5; all 90 folders have `model.glb`, `stats.json`, `generate.py`, `qa.md`, 3 re-imported-GLB QA renders; contact sheet `assets/models3d/_qa/all-100-contact-sheet.png` |
| Working/simulation binding | Done | `SimState` now emits `relays`, `sensors`, `activity`; `apps/web/src/modelAnim.ts` + `Scene3D.tsx` bind `ANIM_*`/legacy nodes to live state: spin, servo horns, LEDs/RGB, buzzer vibration, relay/solenoid armatures, button press, sensor pulses, HC-SR04 wave rings, live OLED framebuffer / LCD text / 7-seg clock / matrix scroll / TFT dashboard canvases; `App.tsx` + `Mobile.tsx` pass sim state into 3D |
| Sync + in-app integration | Done | `npm run models:sync` → **100/100 models** in `apps/web/public/models` (37 MB); `npm run build:web` → `apps/web/dist/models` = 100 GLBs; Playwright: 21 GLBs across templates + 12 GLBs in a custom working showcase, all HTTP 200, zero console errors; showcase sim screenshot shows live TFT/matrix/7-seg/servo working |
| Reconciliation + tests | Done | `scripts/reconcile-models.py` sets catalog bboxes to measured GLB sizes, regenerates `parts-extra.ts`; plant-waterer PSU moved to avoid Uno overlap; sourcing fixture count updated 6→8; **19 files / 76 tests passed**; typecheck clean; bench gate passes |
| Full report | Done | `docs/3d-models/QA-REPORT-WAVE2.md`; working-model contract in `docs/3d-models/WORKING-MODELS.md` |

**Honest notes:** 12 pure passive/mechanical models are static by nature (plus HC-SR04 uses Scene3D auto pulse rings); 87/100 GLBs carry `ANIM_*`/legacy nodes. Simulator firmware execution still covers existing AVR (Uno/Nano), RP2040 and ESP32 boards — new boards are catalogued with boardRules and working status LEDs/buttons/screens but not compiled/simulated yet. TM1637/MAX7219/ILI9341/WS2812B/RGB use generic clock/activity-driven canvases, not bit-accurate protocol emulation; 27 sensors map to `analog_sensor` for 3D/activity behavior. `assets/models3d` is ~180 MB including QA renders.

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
4. **Docker / GitHub Actions** — `Dockerfile`, root `docker-compose.yml` (production-ready stack with optional `--profile rl`), legacy `infra/docker-compose.yml`, and `.github/workflows/ci.yml` are provided; Docker is not installed in this environment and Actions cannot be run locally.

### Runtime / product limitations
5. **ESP32 emulation (QEMU)** — runs real firmware over UART0, but the emulated ESP32 has no Wi-Fi/BT radio (Wi-Fi sketches crash under QEMU; compile/ERC/power still work) and external GPIO peripherals are not bridged to virtual Breadbox devices yet. RP2040 (Pico) emulation is fully in-browser; AVR is instruction-accurate with full device models.
6. Persistence uses `.data/store.json` (projects/proposals/comments/shares) plus SQLite `.data/breadbox.sqlite` via `sql.js` (auth, users, memberships, invites, commits, chat). Atomic backups are handled by `scripts/backup-data.sh`.
7. All 100 catalog parts use bundled GLBs (`apps/web/public/models`). Remaining 3D limitations are listed in `docs/3d-models/QA-REPORT.md` and `docs/3d-models/QA-REPORT-WAVE2.md`.
8. Default CAD runs in-process via `manifold-3d` WASM (watertight STL + 3MF); exact B-rep STEP export is unavailable on that path (`STEP_UNAVAILABLE` diagnostic) unless the optional Python `build123d` worker (`services/cad/generate.py`) is used.
9. ngspice and MuJoCo are host-installed tools (`~/.local/opt/ngspice/bin/ngspice`, `pip install mujoco`); the co-simulation tests skip cleanly if either is missing.

## Commit history

- `872f9cd` — M0/M1 MVP: schema, catalog, verifiers, AVR compile+sim, Fireworks agent, API and 3D web editor
- `3acf0d8` — M1 completion, M2 (ESP32, CAD/DFM, sourcing, sharing/classroom), M3 (T3, Yjs multiplayer, HIL telemetry, MCP, bench export, CI/Docker, pilot pack)
- (this commit) — RP2040 in-browser emulation (M2 fallback) + Pico template/tests, catalog contribution workflow, pilot/hardware validation scripts (pilot:validate, pilot:score, hil:replay)
