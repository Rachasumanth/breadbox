# Breadbox

**Verification-gated compiler and collaborative workspace for student IoT robots.**
Drag Arduino modules onto a 3D workbench, wire pins, catch electrical/power/mechanical faults deterministically, compile and run real firmware in an AVR emulator, and let a Fireworks-powered AI agent build or fix parts as staged, verifier-checked proposals.

> Design rationale: [`docs/design-argument.md`](docs/design-argument.md) · Implementation plan: [`docs/implementation-plan.md`](docs/implementation-plan.md) · Current status: [`docs/STATUS.md`](docs/STATUS.md)

---

## Quick start

Requirements: Node 24+; `arduino-cli` with the `arduino:avr` core and libraries (`Servo`, `Adafruit GFX Library`, `Adafruit SSD1306`, `DHT sensor library`, `LiquidCrystal I2C`); `esp32:esp32` core for ESP32 builds; `rp2040:rp2040` (arduino-pico) for Pico builds. Default CAD uses the in-process `manifold-3d` WASM kernel (STL + 3MF); Python 3 with `build123d`, `trimesh`, `numpy` is only needed for optional B-rep/STEP exports (`services/cad/generate.py`). Optional co-sim and ESP32 emulation require `mujoco`, `ngspice` (`BREADBOX_NGSPICE_BIN` or `~/.local/opt/ngspice/bin/ngspice` or PATH), and Espressif QEMU `qemu-system-xtensa` (`BREADBOX_QEMU_BIN` or `~/.local/opt/esp-qemu/qemu/bin/qemu-system-xtensa` or PATH).

```bash
cp .env.example .env        # then set AUTH_SECRET (prod) and provider keys (e.g. FIREWORKS_API_KEY)
npm install
npm run build:web           # builds apps/web/dist (served by the API; syncs mujoco.wasm via scripts/sync-sim-assets.mjs)
npm run start:api           # http://localhost:4311  (API + web UI)

# Optional: detached RL training engine (FastAPI + MuJoCo + Stable-Baselines3) on :8000
cd backend/rl_engine && python3 -m venv --system-site-packages .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m uvicorn rl_engine.main:app --host 127.0.0.1 --port 8000   # or: npm run rl:dev
```

For containerized deployment (root `docker-compose.yml`, non-root `10001:10001`, localhost-bound by default; optional internal-only `--profile rl` network):

```bash
cp .env.example .env        # fill in AUTH_SECRET, RL_INTERNAL_TOKEN (if using RL), and provider keys
docker compose up -d --build
# optional detached RL engine (build RL image first):
docker compose --profile rl up -d
```

For safe atomic backups of `.data/` (`store.json`, `breadbox.sqlite` with integrity check, `offers-snapshot.json`; excludes `auth-secret` unless `--include-auth-secret`, writes SHA-256 checksums, rotates old archives):

```bash
scripts/backup-data.sh [--data-dir .data] [--out-dir .backups] [--keep 14] [--dry-run] [--include-auth-secret]
```

For frontend development with hot reload:

```bash
npm run dev:api             # API on :4311
npm run dev:web             # Vite on :5173 (proxies API routes to :4311)
```

### Environment (`.env`, gitignored — full template in [`.env.example`](.env.example))

| Variable | Purpose |
|---|---|
| `NODE_ENV` / `API_PORT` / `LOG_LEVEL` | Runtime mode (`production` enables Secure cookies and disables OTP logs), API port (`4311`), Fastify log level (`info`) |
| `PUBLIC_ORIGIN` / `AUTH_SECRET` / `COOKIE_SECURE` / `AUTH_DEV_LOG_OTP` | Auth magic-link origin, HMAC session secret (required in production; auto-generated `.data/auth-secret` in dev), cookie flag, dev OTP logging |
| `AUTH_EMAIL_FROM` / `RESEND_API_KEY` / `SMTP_*` | Optional email delivery for magic links and OTP codes (Resend preferred, SMTP fallback) |
| `FIREWORKS_API_KEY` / `FIREWORKS_PROJECT_ID` / `FIREWORKS_BASE_URL` / `FIREWORKS_MODEL` / `FIREWORKS_MODEL_FRONTIER` / `FIREWORKS_AUDIO_MODEL` | Primary Fireworks OpenAI-compatible inference, routing, and optional audio transcription |
| `ARENA_API_KEYS` / `ARENA_API_KEY..5` / `ARENA_BASE_URL` / `ARENA_MODEL*` / `AGENT_PROVIDER` | Optional Arena AI fallback chain (`auto` tries Fireworks → Arena → deterministic local fallback) |
| `AGENT_MAX_*` / `AGENT_GUEST_MAX_*` / `AGENT_ALLOW_EXTERNAL_TOOLS` / `ALLOW_LOCAL_SKILL_URLS` | Server-enforced agent concurrency/budget ceilings and security toggles (keep external tools & local skill URLs `false` in production) |
| `TAVILY_API_KEY` / `BRAVE_API_KEY` / `SERPER_API_KEY` | Optional web-search API keys for `research_web` (fallback: public search scraping) |
| `TRANSCRIBE_API_URL` / `TRANSCRIBE_API_KEY` / `TRANSCRIBE_MODEL` / `TRANSCRIBE_WHISPER_MODEL` / `TRANSCRIBE_DISABLE_LOCAL` | Optional voice transcription endpoint and local Whisper fallback controls |
| `RL_ENGINE_URL` / `RL_INTERNAL_TOKEN` / `RL_CORS_ORIGINS` / `RL_MAX_WORKERS` / `BREADBOX_RL_DATA` | Detached RL engine proxy URL (`http://127.0.0.1:8000`; `http://rl-engine:8000` in Compose), shared internal token, CORS allowlist, worker limits |
| `BREADBOX_PYTHON` / `BREADBOX_ARDUINO_CLI` / `BREADBOX_NGSPICE_BIN` / `BREADBOX_QEMU_BIN` / `SOURCING_DELAY_MS` | Optional local binary overrides and sourcing request delay |

See `.env.example` for every variable, comment, and default, and `packages/breadbox-agent-sdk/src/providers.ts` (plus legacy `cloud/agent-service/src/fireworks.ts`) for provider wiring.

---

## What works today (verified)

| Area | Status | Evidence |
|---|---|---|
| Component catalog ("digital DNA") | **100 parts** (29 curated base + 71 global top-100 additions), including Uno, Nano, ESP32 DevKit V1, and Raspberry Pi Pico (RP2040) | `npm run catalog:validate` → `catalog ok: 100 parts, version 0.1.0` |
| Deterministic verifiers (T0 ERC + mechanical + T2 power) | **20+ ERC rules** (AVR + ESP32 strapping/input-only/flash/ADC2+Wi-Fi/5V-on-3.3V, UART/PWM/ADC/I2C/GPIO overload/missing ground/voltage/VIN/collisions) + algebraic DC power-rail solver (5 V and 3.3 V boards) + deterministic one-click fixes | `npm run bench` → **54 cases, 41/41 faults caught (100%), 0/13 controls flagged** |
| Real firmware compile | `arduino-cli` with `arduino:avr` core; structured compile diagnostics | `compile: true 18184 bytes` in ~1.5 s (cached in memory) |
| Instruction-accurate simulation (T1) | `avr8js` CPU + timers + USART + GPIO + TWI + ADC; device models for LED, button, buzzer, SSD1306 OLED (I2C framebuffer), 16×2 LCD (PCF8574 I2C), HC-SR04, servo, TT motor via L298N/TB6612, relay/pump, analog sensors | `packages/sim/src/sim.test.ts` — 6 tests, all 5 AVR projects compile & simulate |
| RP2040 in-browser emulation (M2 fallback) | `rp2040js` + vendored open-source bootrom; arduino-pico compile → `.bin`/`.uf2`; USB CDC + UART0 serial, GPIO/PWM/LED/buzzer/button/motor models, UF2 download | `packages/sim/src/rp2040.test.ts` — 5 tests: LED blink, button → `pressed` + buzzer, generic input injection; API `/simulate` returns `runtime: "rp2040"` |
| T3 co-simulation (ngspice + MuJoCo) | ngspice 47 SPICE transient (battery Rint, driver drop, motor R/L/back-EMF, bulk cap, base load) coupled to a MuJoCo articulated 2-wheel rover (torque = kt·I(t)); API `POST /cosim` | `packages/physics` tests (4): 2S pack 0.70→1.72 A / 8.30→8.14 V, rover 0.78 m; 9V PP3 deeper sag; blocked wheels stop; matches analytic solver within 2% |
| T3 coupled power physics (AVR in-browser) | Motor current from real PWM duty/stall → battery Rint sag → regulator dropout → bulk-cap RC smoothing → **brownout reset restarts firmware** | `packages/sim/src/t3.test.ts` — 3 tests (2S pack stable, 9V PP3 sags, weak pack browns out) |
| ESP32 (M2) | ESP32 DevKit V1 catalog part + board rules, ESP32-specific ERC, 3.3 V power rail (`wifi_burst`), real `esp32:esp32` compile → `.bin`, **working QEMU runtime** (`qemu-system-xtensa`, flash image merge, UART0 serial) + `esp32-blink-button` template | `packages/sim/src/esp32.test.ts` (4) + `esp32-qemu.test.ts` (4): boots real firmware, captures `ESP32 ready` + loop output; Wi-Fi radio not emulated |
| Parametric CAD + DFM (M2) | Default in-process **`manifold-3d` WASM** kernel (watertight STL + 3MF; mounting plates, enclosures, custom boolean solids); optional Python `build123d` + `trimesh` worker (`services/cad/generate.py`) adds exact B-rep STEP when configured | `packages/cad` tests; `ExportKit` honestly reports `STEP_UNAVAILABLE` when no real STEP payload is produced |
| Regional sourcing (M2) | Robocraze (Shopify) + Zbotic (WooCommerce) adapters, token matching, snapshot overlay, graceful 429/403 fallback; BOM shows pricing source + sync button | `packages/sourcing` tests (6); live endpoints rate-limited/blocked from this network |
| Sharing, classroom & comments (M2) | Read-only `/share/<token>` workbench, share modal, teacher classroom overview (assignments + checks + comments), comments API/UI | API + UI tested via HTTP; read-only route |
| Yjs multiplayer (M3) | Granular Yjs document mapping, WebSocket hub `/collab/:projectId` with presence + persistence, browser client with online pill + selection presence | `packages/collab` tests (3) + `apps/api/src/collab.test.ts` (two-client WS sync) |
| Pilot & hardware validation scripts (M3) | `pilot:validate` (full bench report for all 8 templates incl. RP2040 and ESP32 QEMU), `pilot:score` (go/no-go scorecard from results JSON), `hil:replay` (parse recorded `@B:` serial logs + compare pins) | `npm run pilot:validate` → 8/8 projects PASS; `npm run pilot:score` → GO; `npm run hil:replay` → matches |
| Catalog contribution workflow | `CONTRIBUTING.md`, `docs/catalog-contribution.md`, PR template, draft JSON validation in `catalog:validate`, catalog invariant tests | `CONTRIBUTING.md`, `docs/catalog-contribution.md`, `packages/catalog/src/catalog.test.ts` |
| HIL telemetry (M3) | `@B:{json}` serial protocol, firmware instrumentation (`breadbox_telemetry.h`, 115200 baud), parser + compare, UI HIL bench connect | `packages/sim/src/hil.test.ts` instruments + compiles + simulates telemetry frames from emulated UART |
| MCP adapter (M3) | stdio JSON-RPC MCP server exposing Breadbox tools to external agents | `cloud/mcp-server` tests |
| Bench export + CI/Docker | `bench:export` → cases.jsonl/predictions.jsonl/summary.json; GitHub Actions; `Dockerfile` + root `docker-compose.yml` + `scripts/backup-data.sh` | `npm run bench:export`; `.github/workflows`, `Dockerfile`, `docker-compose.yml` |
| 100-part IoT catalog + working 3D | 29 curated parts + 71 global top-100 additions (boards, sensors, actuators, drivers, displays, connectivity, power, passives, mechanical); **100 GLB models**, 90 built in Wave 2 with simulation-bound `ANIM_*` nodes; 1,034,823 triangles, 36.7 MB | `npm run catalog:validate` → 100 parts; `npm run models:sync` → 100/100; `docs/3d-models/QA-REPORT-WAVE2.md`; `assets/models3d/_qa/all-100-contact-sheet.png` |
| 8 starter project templates | Line follower, obstacle rover, weather station, smart plant waterer, smart dustbin, ESP32 weather station, Pico blink+button, ESP32 blink+button | `packages/projects` |
| AI agent runtime & SDK | Production runs use `packages/breadbox-agent-sdk` + `backend/agent-runtime` (SSE streaming, session auth, verifier gate, staged proposals). Shared API/MCP tool registry (`packages/tool-registry`) exposes **21 tools**; legacy `cloud/agent-service` remains for `npm run smoke` | `packages/breadbox-agent-sdk`, `backend/agent-runtime`, `packages/tool-registry` |
| Web app ("Tactile Hardware UI") | Light workbench chrome, Inter + JetBrains Mono, signal-orange actions: Welcome, Design, Wire, Code, Simulate (WebGPU/WebGL2 + MuJoCo WASM), Export Kit (BOM / STL / 3MF / honest STEP status / wiring steps / flash; client-side ZIP). `apps/web/dist` is ~80 MB (`models/` 37 MB, `ort-assets/` 28 MB, `assets/` 6.6 MB, `wasm/` 5.9 MB, `parts/` 3.3 MB, `fonts/` 84 KB); `ort-assets/` is served/copied from `node_modules` by `ortAssetsPlugin()` in `apps/web/vite.config.ts` rather than duplicated in `public/` | `apps/web/dist` served at `http://localhost:4311/` |
| API server & auth | Fastify modular monolith with cookie/Bearer sessions (`apps/api/src/auth.ts`: guest session, email OTP, magic link) + SQLite (`breadbox.sqlite` via `sql.js`) alongside JSON (`store.json`). Session required for agent, transcribe, fix, sourcing sync, classroom, and opening projects; verified email required for cloud project writes and backend VM RL jobs | `GET /health`, `/api/auth/*`, `/api/rl/*`, etc. |

### Frontend — Tactile Hardware UI

The web client (`apps/web`) uses a tactile hardware chrome (desktop ≥1024px floating cards; mobile <768px bottom sheet + 4-tab nav):

- **Design tokens** — `apps/web/src/styles.css`: `#F4F4F2` dot-grid canvas, white/putty floating cards with 1px `#D8D8D2` hairlines, `#FF5500` signal orange, `#00B86B` emerald, `#F59E0B` amber, `#E02424` crimson, `#EAEAE5` LCD readout wells; self-hosted Inter + JetBrains Mono (`apps/web/public/fonts`) with tabular numerals; 1.5px monoline icons (`src/ui/icons.tsx`).
- **Screens** — Welcome dashboard & onboarding (starter templates, AI prompt, recent projects, parts rail, AI welcome panel) · Design (Parts/Outliner, 2-col isometric part tiles with drag ghost, 3D overlays, Inspector with Transform / Electrical Specs / Pinout + Auto-wire, AI Agent panel with Guide/Co-Build/Auto-Pilot dial, tool dock + layers card) · Wire (grouped Netlist & Pins with Connected/Active Route/Floating badges, wire colour swatches + snap/orthogonal/auto-route toggles, net inspector with length/resistance/current) · Code (file tabs, syntax-highlighted editor with transparent textarea overlay, gutter pin tracing → live 3D pin callout, output terminal, AI Code Assistant) · Simulate (3D fault callouts pinned to anchored components, virtual-environment sliders, power budget + LCD-style scopes + serial monitor, telemetry drawer, AI fix proposal) · Export Kit (BOM with checkable rows, STL cards from real build123d output, step-by-step wiring with active-step wire tags in 3D, WebSerial flash checklist; client-side ZIP writer in `src/zip.ts`).
- **Built-in demo** — `rover_v1` (Obstacle-Avoiding Rover starter) loads with the *Broken Robot* wiring (L298N motor power moved onto the 5V logic rail). Simulate shows `CRITICAL: 5V RAIL OVERLOAD` + motor stall warning, a 393% power-budget overload, and a 4-step Auto-Fix card. **Auto-Fix via AI** runs the real Fireworks agent, previews the staged diff in 3D, and `Accept & Apply` resolves to 0 faults (verified live: 28.2 s, 11 turns, 0 errors/0 warnings). The `Broken robot` switch in the env strip toggles the fault state back and forth.
- **Shortcuts** — `V` Select, `G` Move (arrow keys nudge 5 mm), `R` Rotate, `W` Wire, `M` Measure, `X/Del` Delete, `F` camera hint, `Space` Play/Pause sim, `/` part/netlist search, `Ctrl/⌘+K` AI command, `Ctrl/⌘+Z` / `Shift+Z` Undo/Redo, `Tab` toggle sidebars, `Esc` cancel/close.
- **3D models** — the UI pass only changed canvas colours; a separate 3D-model wave (below) then added detailed GLB models while keeping wire/pin logic unchanged.

### 3D models — Wave 1 (Blender GLBs)

Ten real, market-available IoT components were modelled as self-contained GLB files by ten sub-agents (one component each, concurrency capped at 5), then cross-verified by the manager against real-component references.

| Model | Tris | GLB | Size (mm) | Highlights |
|---|---|---|---|---|
| Arduino Uno R3 | 17,606 | 664 KB | 69.87 × 53.43 × 15 | USB-B, barrel jack, DIP ATmega328P, crystal, reset, CH340, headers, silkscreen |
| ESP32 DevKit V1 | 16,198 | 507 KB | 55.98 × 28 × 13 | WROOM-32 shield + copper antenna, micro-USB, CP2102, EN/BOOT, 2×15 gold headers |
| HC-SR04 | 21,592 | 612 KB | 45 × 20 × 15 | Two Ø16 mm cans with mesh grille caps, crystal, trim pot, labelled header |
| SG90 servo | 17,192 | 538 KB | 32.5 × 13.34 × 29.85 | Blue case + tabs, gear boss, white 4-arm horn, 3-wire lead + connector |
| L298N module | 27,048 | 715 KB | 43 × 43 × 27 | 7-fin heatsink, blue screw terminals, 6-pin header, 78M05, diodes |
| TT gear motor + wheel | 19,090 | 493 KB | 70 × 36 × 65 | Right-angle yellow gearbox, silver motor can, Ø65 mm white/black wheel, 2-pin header |
| 0.96″ OLED I2C | 12,167 | 452 KB | 27 × 28.05 × 5.75 | Glowing 128×64 pixel canvas, blue PCB, FPC ribbon, 4-pin header |
| 16×2 LCD + I2C backpack | 11,414 | 508 KB | 80 × 36 × 12 | Blue backlit 16×2 dot-matrix text, black bezel, PCF8574 backpack, headers |
| DHT11 | 6,026 | 204 KB | 16.25 × 13.09 × 5.72 | 4×5 vent grille, blue two-tone housing, “DHT11” marking, 4 gold pins |
| 5 V relay module | 11,880 | 400 KB | 50 × 26 × 17.85 | Songle relay with label, blue 3-pin terminal, optocoupler, LEDs |

- **Source + QA renders:** `assets/models3d/<part-id>/` (`generate.py`, `model.glb`, `stats.json`, `qa.md`, `shots/{iso,front,top,back}.png`). Shared Blender kit: `assets/models3d/_lib/blender_kit.py`. Manager contact sheet: `assets/models3d/_qa/contact-sheet.png`.
- **In the app:** `Scene3D.tsx` loads `/models/<part-id>.glb` via `GLTFLoader` with per-instance cloned materials, primitive fallback, selection/ghost highlights, click-to-select, wires and pin dots. Catalog entries set `mechanical.model`.
- **Sync / rebuild:** `npm run models:sync` → `npm run build:web`. Full QA evidence and limitations: [`docs/3d-models/QA-REPORT.md`](docs/3d-models/QA-REPORT.md); market list: [`docs/3d-models/iot-components-market.md`](docs/3d-models/iot-components-market.md).

### Parts library — real component images

The Parts showcase and Welcome starter list now display real component photos/diagrams instead of vector glyphs: 100 WebP thumbnails in `apps/web/public/parts/` (666 KB total), rendered by `PartThumb` (`apps/web/src/ui/glyphs.tsx`) with SVG fallback. 90 were generated with the local `agy` CLI image generator (single photos + 3×3/4×4 product-photo grids split into cells), 10 simple passives/mechanical parts use the project's GLB iso renders. Prompt manifest, contact sheet and rebuild script: `assets/parts-images/` + `scripts/parts-images-build.py`. Screenshot: [`docs/3d-models/screenshots/app-parts-real-images.png`](docs/3d-models/screenshots/app-parts-real-images.png).

### 3D models — Wave 2: 100 working IoT components

Breadbox now carries a **100-part global top-100 IoT catalog** with **100 working GLB models**. 90 new models (71 new parts + the 19 existing primitive-only parts) were built by 15 sub-agents in 3 waves of 5 (6 models per batch).

- **Working, not static:** models carry `ANIM_*` nodes bound to live simulator state (`relays`, `sensors`, `activity`, `leds`, `buzzers`, `servos`, `motors`, `displays`). Wheels/gears/impellers spin, servo horns turn, LEDs/RGB LEDs light, buzzers vibrate, relay/solenoid armatures click, buttons depress, sensors pulse, HC-SR04 emits pulse rings, and OLED/LCD/TM1637/MAX7219/ILI9341 render live canvas screens. See [`docs/3d-models/WORKING-MODELS.md`](docs/3d-models/WORKING-MODELS.md).
- **Research:** 5 parallel research agents produced [`docs/3d-models/research/`](docs/3d-models/research/) and the canonical ranked list [`05-global-popularity-synthesis.md`](docs/3d-models/research/05-global-popularity-synthesis.md).
- **Catalog:** `packages/catalog/src/parts-extra.ts` (71 new parts, generated by `scripts/gen-parts-extra.py`), new `connectivity` category and 8 new device kinds. `npm run catalog:validate` → `catalog ok: 100 parts`.
- **Build/QA:** `assets/models3d/_batches/batch-01…15/` (configs + `generate_batch.py` + per-batch `tweaks.py`), per-part `qa.md`/renders under `assets/models3d/<part-id>/`, batch sheets in `assets/models3d/_qa/batches/`, 100-model sheet `assets/models3d/_qa/all-100-contact-sheet.png`.
- **App:** `apps/web/src/modelAnim.ts` + `Scene3D.tsx`; `App.tsx`/`Mobile.tsx` pass `simState`, `simInputs`, `simRunning`; `npm run models:sync` copies all 100 GLBs into `apps/web/public/models`.
- **Evidence:** [`docs/3d-models/QA-REPORT-WAVE2.md`](docs/3d-models/QA-REPORT-WAVE2.md) · in-app working showcase screenshot [`docs/3d-models/screenshots/app-working-showcase-sim.png`](docs/3d-models/screenshots/app-working-showcase-sim.png).

### Real-time WebGPU physics sandbox + RL engine (M1–M4)

`SIMULATE` is a live 3D physics sandbox, not a slider-driven signal viewer:

- **Unified Digital Twin Compiler** (`packages/digital-twin`): `ProjectDoc + catalog → DigitalTwinManifest` embedding canonical **MJCF + URDF** strings, mechanical graph (bodies, inertia, wheel/servo joints), sensor mounts (HC-SR04 cone on the scan-servo child joint, IR line sensors, IMU, encoders), electrical netlist (2S 18650 OCV curve, regulator foldback, L298N drop, wiring faults), arena spec, real-time electrical solver and analytic raycast. TS ↔ Python parity is locked by fixtures.
- **Client WebGPU sandbox** (`apps/web/src/sim/`): Three.js `WebGPURenderer` (automatic WebGL2 fallback) + Web Worker running **MuJoCo WASM** at 240 Hz substeps / 60 Hz frames, closed-loop with AVR firmware (`avr8js`), ONNX Runtime Web policies (WebGPU → WASM), real electromechanical coupling (battery sag, back-EMF, stall current, 5V rail foldback → real MCU brownout reset), 9-ray ultrasonic raycast, TSL compute batched raycast (WebGPU) with CPU fallback, arena builder (walls/boxes/cylinders/ramps/friction patches, drag/scale/rotate/delete), poke tool, battery SoC, domain randomization preview, 4 camera modes, passive real telemetry.
- **Detached RL engine** (`backend/rl_engine/`): FastAPI + SQLite (WAL) + detached OS-process workers, Gymnasium env built from the same manifest/MJCF, Stable-Baselines3 PPO with domain randomization, 4 task presets + Fireworks prompt-to-reward, WebSocket stream of real metrics + eval rollout keyframes, artifacts `policy.onnx`, `policy.json`, int8 `policy_weights.h` + zero-dependency `breadbox_policy.h`, policy-driven `.ino` + `firmware_bundle.zip`. Jobs keep training if the browser closes or the API restarts; the browser reconnects and can load the checkpoint into the 3D arena.
- **Sim-to-real export**: `Export Kit → RL Policy` compiles the generated policy sketch with `arduino-cli`, exposes the `.hex`, and “Download Complete Kit” bundles BOM, wiring guide, STLs/3MF (plus STEP only when produced by the optional `build123d` worker), and policy ONNX/headers/sketch/zip under `rl-policy/`.

### Live agent runs (Fireworks, project key `fw_…`)

1. **`led-button`** — on the weather station: agent resolved a D2 conflict by moving DHT22 to D4, placed LED + 220Ω resistor + push button, wired them, rewrote firmware, ran ERC (0/0), compile (18,486 bytes), power (0 diagnostics) and simulation (`pressed` printed on injected presses). **10 turns, 75,154 tokens, $0.0070, 30 s.**
2. **`from-scratch`** — on a bare Uno: agent placed 8 components (L298N, 2S 18650, 2 motors, 2 IR sensors, 470 µF cap, caster), created 15 nets, wrote line-follower firmware, verified ERC/power/compile/sim (both sensors HIGH → both motors forward). **19 turns, 161,882 tokens, $0.0080, 42 s.** Accepted project re-simulates to `FORWARD` with both motors at 0.593 duty.
3. **HTTP `/agent`** — added startup beep behavior to the weather station (agent discovered the buzzer was already wired and only changed firmware), accepted through `/proposals/:id/accept`.

---

## Repository map

```
breadbox/
  apps/
    web/                  React + Vite + Three.js editor (built to apps/web/dist)
    api/                  Fastify API + static serving of the web build
    worker/               (reserved for cloud jobs: compile/CAD/QEMU)
  backend/
    agent-runtime/        Production agent HTTP/SSE runtime (session-authenticated)
    compiler/             Compiler backend helper package
    rl_engine/            FastAPI + MuJoCo + Stable-Baselines3 detached RL training engine
  cloud/
    agent-service/        PROPRIETARY: legacy Fireworks smoke CLI & orchestrator
    mcp-server/           MCP stdio server exposing Breadbox tools to external agents
  packages/
    schema/               Zod schemas: ProjectDoc, ComponentPackage, Diagnostic
    catalog/              100 parts (29 base + 71 top-100 additions) + validation scripts
    projects/             8 starter project templates + Arduino/ESP32/RP2040 sketches
    verifiers/            netlist, ERC rules, power-rail solver, deterministic fix patches
    sim/                  arduino-cli compile service, Intel HEX parser, avr8js/rp2040/ESP32-QEMU runtimes
    tool-registry/        21 typed tools shared by API and MCP server
    breadbox-agent-sdk/   Production agent SDK (tools, guards, context, providers, skills)
    digital-twin/         Unified Digital Twin compiler (MJCF + URDF + electrical solver + parity fixtures)
    firmware-templates/   Board firmware templates
    physics/              Co-simulation client wrapper (calls services/physics)
    artifacts/            BOM CSV, wiring CSV, markdown build guide + assembly steps
    flash/                STK500/optiboot AVR flashing + mock bootloader for tests
    cad/                  manifold-3d WASM CAD engine + optional build123d runner
    sourcing/             Robocraze/Zbotic adapters, matching, offers snapshot overlay
    collab/               Yjs ProjectDoc ↔ Y.Doc mapping + granular diff
    telemetry/            HIL @B:{json} protocol parser + firmware instrumentation + log summary
    ui/                   Shared UI helpers
  services/
    cad/generate.py       Optional Python build123d + trimesh CAD/DFM worker (adds B-rep STEP)
    physics/co_sim.py     ngspice + MuJoCo transient co-simulation worker
  scripts/                Validation, sync, image/model helpers, and backup-data.sh
  assets/models3d/        100 model sources/GLBs/QA renders, 15 batch folders, contact sheets
  bench/                  Planted-fault benchmark (cases, runner, export, vitest gate)
  docs/                   design-argument.md, implementation-plan.md, STATUS.md, 3d-models/, adr/, pilot/
  .github/workflows/      CI pipeline
  Dockerfile, docker-compose.yml, .env.example, infra/  Container build, production Compose stack, env template, legacy compose
```

### Scripts

| Command | What it does |
|---|---|
| `npm test` | Vitest: verifiers, power fixes, compile+simulation golden tests, bench gate (18 tests) |
| `npm run bench` | Planted-fault benchmark with pass/fail gate (catch ≥ 85%, false positives ≤ 5%) |
| `npm run typecheck` | TypeScript check for packages, API, agent, bench |
| `npm run typecheck:web` | TypeScript check for the web app |
| `npm run models:sync` | Copy all 100 accepted GLBs into `apps/web/public/models` |
| `npm run build:web` | Build the web UI |
| `npm run start:api` | Run API (+ built web UI) on `:4311` |
| `npm run dev:api` / `dev:web` | Dev servers |
| `npm run catalog:validate` | Validate the component catalog |
| `npm run catalog:new -- <slug> "<Name>" <category>` | Scaffold a catalog part |
| `npm run smoke -- --scenario led-button --accept` | Live Fireworks agent run on the weather station |
| `npm run smoke:from-scratch` | Live Fireworks agent builds a line follower from a bare Uno |
| `npm run smoke:fix-9v` | Live Fireworks agent diagnoses and fixes a 9V battery power fault |
| `npm run bench:export` | Export bench cases/predictions/summary to `.data/bench-export/` |
| `npm run sourcing:sync` | Fetch live vendor offers (Robocraze/Zbotic) into `.data/offers-snapshot.json` |
| `npm run mcp` | Run the Breadbox MCP server on stdio (`--template`/`--project`/`--save`) |
| `npm run pilot:validate` | Run all projects through checks/compile/sim and write `docs/pilot/hardware-validation-report.md` |
| `npm run pilot:score -- <results.json>` | Score pilot observations and print the go/no-go decision |
| `npm run hil:replay -- --file <log> [--expect ...]` | Replay a recorded HIL serial log and check telemetry pins |
| `npm run twin:parity` | Regenerate shared TS ↔ Python parity fixtures from the Digital Twin compiler |
| `npm run rl:dev` | Run the detached RL engine API on `:8000` |
| `npm run rl:test` | Run the RL engine pytest suite |

### API endpoints & auth

Public / open endpoints: `GET /health` · `GET /catalog` · `GET /templates` · `GET /sourcing/status` · `GET /share/:token` · `POST /verify` · `POST /power` · `POST /compile` · `POST /simulate` · `POST /bom` · `POST /artifacts/guide` · `POST /cad/generate` · `POST /cosim` · `/api/auth/*` (guest session, OTP, magic link, logout)

Session required (guest or verified email): `GET /projects/:id` · `POST /fix` · `POST /agent` (legacy; deprecated) · `POST /api/agent/run` · `POST /api/agent/transcribe` · `POST /sourcing/sync` · `GET /classroom/overview` · `GET /proposals/:id` · `POST /proposals/:id/accept|reject` · `WS /collab/:projectId`

Verified email required: `POST /projects` · `PUT /projects/:id` · `DELETE /projects/:id` · backend VM RL training & reward generation under `/api/rl/*`

Social & collaboration routes: `POST /projects/:id/share` · `GET/POST /projects/:id/comments` · `/api/invites/*` · `/api/projects/:id/{invites,members,chat,commits}` · `/api/commits/:id{/restore}`

---

## Architecture (implemented slice)

```
ProjectDoc (Zod) ──► Netlist ──► Verifiers (ERC, power, collision) ──► Diagnostics + fix patches
       │                  │
       │                  └──► AvrSimulator (avr8js + device models) ◄── arduino-cli compiled HEX
       │
       ├──► 3D editor (Three.js)          [student]
       ├──► Tool registry (21 tools) / SDK ◄─ Agent runtime (SSE, staged proposals)
       └──► Artifacts: BOM (INR offers), wiring table, firmware HEX, STL/3MF
```

- **One canonical document** (`ProjectDoc`) with referential-integrity validation.
- **Verifiers are pure functions** over `(doc, catalog)`; the same functions power the UI checks panel, the agent tools, and the planted-fault bench.
- **The agent edits a staged copy** through the same tools; the live document changes only when the student accepts the proposal. Locked components/nets are restored if the agent touches them.
- **Simulation** runs real compiled AVR firmware in `avr8js` with hand-written device models (I2C SSD1306 framebuffer, PCF8574 LCD, HC-SR04 echo timing, servo pulse measurement, PWM duty for motors/LEDs, relay-switched pump, ADC analog inputs, active-low buttons).
- **Open-core boundary:** `packages/*` and `apps/api` are AGPL-3.0-only; `cloud/agent-service` is proprietary and talks to core over the tool registry / API. Catalog data is CC-BY-4.0.

## Known limitations

- **ESP32 emulation** uses Espressif QEMU (`qemu-system-xtensa`) and runs real firmware over UART0 (Wi-Fi/BT radio is not emulated, so the Wi-Fi weather-station sketch compiles/passes checks but crashes in QEMU; use the no-Wi-Fi `esp32-blink-button` template for simulation; GPIO peripherals are not bridged). **RP2040 (Pico) emulation works fully in-browser** via rp2040js; AVR is instruction-accurate with full device models.
- **Live vendor price sync** is blocked/rate-limited from this network (Robocraze 429, Zbotic 403); adapters are fixture-tested and fall back to curated INR prices.
- **Physical hardware steps** (WebSerial flashing, HIL from a real board) are covered by protocol-level tests (STK500 mock bootloader, telemetry from emulated UART) but not on physical boards in this environment.
- **Student pilots** are prepared (`docs/pilot/`) but not executed here.
- Persistence uses `.data/store.json` (projects/proposals/comments/shares) plus SQLite `.data/breadbox.sqlite` via `sql.js` (auth, users, sessions, memberships, invites, commits, chat). Use `scripts/backup-data.sh` for atomic backups.
- **STEP export:** the default in-process `manifold-3d` WASM CAD kernel produces watertight **STL + 3MF** and does **not** emit STEP (`STEP_UNAVAILABLE` diagnostic). Exact B-rep STEP requires the optional Python `build123d` worker (`services/cad/generate.py`).
- 3D models: all 100 catalog parts use bundled GLBs (10 hand-built Wave-1 models + 90 batch-built Wave-2 working models). Passive/mechanical parts are static by nature; new boards beyond Uno/Nano/ESP32/Pico are catalogued with boardRules and working 3D status nodes but are not compiled/simulated yet; generic displays (TM1637/MAX7219/ILI9341/WS2812B/RGB) animate from clock/activity rather than protocol emulation. See `docs/3d-models/QA-REPORT-WAVE2.md` for details.
- **Co-simulation:** `POST /cosim` runs `services/physics/co_sim.py` (ngspice transient + MuJoCo) when both host binaries are installed; the in-browser AVR simulator uses the deterministic T3 coupled DC/RC power model.
- See `docs/STATUS.md` for the full milestone matrix and evidence.
