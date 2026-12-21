# Breadbox

**Verification-gated compiler, 3D physics sandbox, and AI robotics workbench for students, makers, and hardware teams.**

> **One-line pitch (≤180 chars):** Students and robotics builders waste time and fry parts on wiring/CAD errors; Breadbox combines 3D CAD, ERC, real firmware sim, and a Fireworks-powered AI agent to verify before building.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](#license--open-core-boundary)
[![Fireworks Ultra-fast Buildathon](https://img.shields.io/badge/Fireworks-Ultra--fast%20Buildathon%202026-FF5500.svg)](https://ultra-fast-buildathon.fireworks.ai/)
[![Catalog](https://img.shields.io/badge/catalog-400%20parts-00B86B.svg)](#what-works-today-verified)
[![Bench](https://img.shields.io/badge/bench-124%2F124%20faults%20%7C%200%20FP-00B86B.svg)](#reproducible-evaluation-verified-outputs)

> **Built for the [Fireworks Ultra-fast Buildathon](https://ultra-fast-buildathon.fireworks.ai/) (Dec 14–20, 2026)** · Design rationale: [`docs/design-argument.md`](docs/design-argument.md) · Status: [`docs/STATUS.md`](docs/STATUS.md)

---

## Buildathon Submission Snapshot

| Field | Value |
|---|---|
| **Project** | Breadbox |
| **Event** | Fireworks Ultra-fast Buildathon (Dec 14–20, 2026 · Online) |
| **Track / Model category** | `<Indie or Startup>` · `<Open-weight only or Open + closed>` |
| **Team / Builder** | `<your name / team members>` |
| **Coding agent** | `<e.g. OpenCode / Cursor / Claude Code + Fireworks Nexus>` |
| **Repository** | `https://github.com/Rachasumanth/breadbox` |
| **Demo video (human voice)** | `<add 4–5 min video URL>` |
| **Live URL (optional)** | `<add URL or "Run locally — see Quick Start">` |
| **Nexus Account ID & proofs** | Submitted privately on the Buildathon dashboard (*Analytics → Usage* and *Savings* screenshots, keys/emails redacted) |

---

## Why Breadbox vs Local CLI Agents & Disconnected Tools

| Dimension | Local CLI Agent (Claude Code / Codex) | Disconnected Tools (Fritzing + CAD + Arduino IDE + PyTorch) | Breadbox |
|---|---|---|---|
| **Setup overhead** | Moderate–high: manual repo, toolchain, simulator & API wiring (assumes local CLI + Node/Python env) | High: 4+ separate installers, file exports, and manual version sync (assumes desktop OS + local GPUs for RL) | Low: `npm install && npm run build:web && npm run start:api` or Docker Compose; guest mode works out of the box (firmware compile/STEP/QEMU/RL remain optional) |
| **Pin & voltage verification** | Prompt-dependent; LLM may hallucinate pinouts or miss 5V-on-3.3V / strapping errors | Minimal or manual datasheet checks across separate schematic tools | Deterministic T0/T2 ERC + algebraic DC power-rail solver (**124/124 faults caught, 0/27 FP** on 151-case bench) |
| **3D clip detection** | Text/code only; no spatial awareness unless user builds custom checks | Visual inspection across separate CAD & breadboard apps | Built-in parametric CAD (`manifold-3d` WASM) + collision checks + Exploded Assembly & Cutaway View in Design |
| **Real firmware-in-physics** | Not integrated; typically unit tests or mocked stubs | Separate compile/flash workflow with no coupled electromechanical physics | Real `arduino-cli` builds running inside in-browser `avr8js` / `rp2040js` (+ ESP32 QEMU) coupled to **240 Hz MuJoCo WASM** with Scope & Logic Analyzer |
| **Brownout / FMEA / Monte Carlo reliability** | Requires ad-hoc scripts written per project | Rare or requires expensive external SPICE/reliability suites | Built-in 7-fault FMEA RPN matrix (`POST /fmea` + UI + `run_fmea` tool) and deterministic Monte Carlo **Survival Certificate** (browser-safe sweep + JSON/SVG export) |
| **RL-to-MCU loop** | Manual glue between Gymnasium, ONNX, and C headers | Separate Python training scripts, manual quantization, manual sketch wiring | Integrated detached FastAPI + SB3 PPO engine exporting `policy.onnx`, int8 `policy_weights.h`, and `.ino` bundle |
| **Chromebook readiness** | Requires Linux container (Crostini) & CLI workflow | Poor: native desktop CAD/PyTorch/IDE installers rarely fit low-spec Chromebooks | Browser-first workbench (WebGPU/WebGL2 + WASM sim/CAD + lazy-loaded UI chunks + guest mode); optional compile/RL run server-side |

---

## Problem & User Value

**Who this is for:** Robotics students, makers, educators, and early-stage hardware teams prototyping Arduino, ESP32, and Raspberry Pi Pico devices.

**Why existing workflows hurt:**
- A single reversed rail, 9V PP3 battery on motors, or missing current-limiting resistor destroys components or causes baffling brownout resets.
- Generic 3D CAD generators produce unprintable shells with thin walls, floating islands, or wheels clipping straight through chassis walls.
- Teams bounce between disconnected tools (Fritzing/KiCad, Fusion/Onshape, Arduino IDE, spreadsheets, chat) with no shared source of truth—paying weeks of rework and ruined parts before running one test.

**How Breadbox changes the workflow (quantified, with assumptions):**
- **Catch faults before buying parts:** Deterministic ERC, mechanical collision, and DC power-rail verifiers catch **124/124 planted faults with 0/27 false positives** (`npm run bench`, 151 cases).
- **Cut debug loops from hours to seconds:** Real compiled firmware runs in-browser (`avr8js`, `rp2040js`, plus Espressif QEMU for ESP32) coupled to a **240 Hz MuJoCo WASM** physics sandbox with battery sag, stall current, and MCU brownout resets.
- **Fast, low-cost AI fixes:** The Fireworks-powered agent works on an isolated shadow workspace, runs deterministic verifiers before proposing changes, and resolves real multi-domain faults for **fractions of a cent** (e.g., live verified Fireworks runs below: `$0.0070` in `30 s` and `$0.0080` in `42 s`; exact token cost depends on the configured model ID and prompt size).
- **Adoption note / assumptions:** Estimated hardware savings depend on avoiding blown MCUs/drivers and failed 3D prints (typical starter kit BOM shown in curated INR catalog prices is ~₹900–₹1,500). Physical flashing and HIL require a real board over WebSerial.

---

## How Breadbox Uses Fireworks Nexus & Models

Breadbox uses **Fireworks AI / Nexus** as its primary OpenAI-compatible inference engine for the in-app robotics agent (`packages/breadbox-agent-sdk` + `backend/agent-runtime`):

- **Tiered model routing** (`resolveAgentModels` in `backend/agent-runtime/src/index.ts`):
  - `FIREWORKS_MODEL` for fast inspection, edits, and iterative tool loops
  - `FIREWORKS_MODEL_FRONTIER` for complex architecture, CAD, power-budget, and root-cause reasoning (`chooseModelTier`)
  - `FIREWORKS_AUDIO_MODEL` (optional) for voice transcription
- **OpenAI-compatible endpoint:** Set `FIREWORKS_BASE_URL` (e.g. your Fireworks/Nexus endpoint), `FIREWORKS_API_KEY`, and model IDs in `.env`. Keys are never committed or sent to the browser.
- **Resilient provider fallback chain:** `auto` routes `Fireworks → Arena AI (optional) → deterministic local fallback` with SSE streaming, explicit timeout handling, and transparent UI notices if a remote model falls back.
- **Verified tool execution loop:** Every mutating tool (`build_cad_model`, `attach_component_to_cad`, `connect_pins`, `vfs_write`, `run_sim_test_script`, etc.) writes to an isolated **Shadow Workspace**. The live project never changes until the user accepts the proposal (Co-Build) or all mandatory deterministic verifiers pass (Auto-Pilot).
- **Safe server-enforced budgets:** Finite per-run turn/token/cost ceilings (`AGENT_MAX_*` / `AGENT_GUEST_MAX_*`), strict session auth, disabled-by-default host external tools (`AGENT_ALLOW_EXTERNAL_TOOLS=false`), and clean `update_plan` schema validation.

---

## Quick Start (Judges & Builders)

### Option 1: Local run (fastest)

**Prerequisites:** Node.js **24+**.
Optional toolchains (only needed for firmware compilation, B-rep STEP, SPICE co-sim, ESP32 emulation, or RL training):
- `arduino-cli` with `arduino:avr` (+ `Servo`, `Adafruit GFX Library`, `Adafruit SSD1306`, `DHT sensor library`, `LiquidCrystal I2C`), `esp32:esp32`, `rp2040:rp2040`
- Default CAD uses in-process `manifold-3d` WASM (**STL + 3MF**); Python 3 (`build123d`, `trimesh`, `numpy`) is only needed for optional exact B-rep **STEP** export (`services/cad/generate.py`)
- `ngspice` (`BREADBOX_NGSPICE_BIN`), `mujoco`, and Espressif QEMU `qemu-system-xtensa` (`BREADBOX_QEMU_BIN`)

```bash
git clone https://github.com/Rachasumanth/breadbox.git
cd breadbox
cp .env.example .env        # set FIREWORKS_API_KEY, FIREWORKS_BASE_URL, FIREWORKS_MODEL (+ FIREBASE_* for Google sign-in)
npm install
npm run build:web           # builds apps/web/dist (syncs mujoco.wasm via scripts/sync-sim-assets.mjs)
npm run start:api           # starts API + web UI at http://localhost:4311
```

For hot-reload development:

```bash
npm run dev:api             # API on :4311
npm run dev:web             # Vite dev server on :5173 (proxies API routes to :4311)
```

Optional detached RL training engine (FastAPI + MuJoCo + Stable-Baselines3 on `:8000`):

```bash
cd backend/rl_engine
python3 -m venv --system-site-packages .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m uvicorn rl_engine.main:app --host 127.0.0.1 --port 8000   # or: npm run rl:dev
```

### Option 2: Docker Compose

Multi-stage non-root image (`10001:10001`), localhost-bound by default, with optional internal-only `--profile rl` network:

```bash
cp .env.example .env        # fill in FIREBASE_* (Google sign-in), provider keys, and RL_INTERNAL_TOKEN (if using RL)
docker compose up -d --build
# optional detached RL engine:
docker compose --profile rl up -d
```

Atomic `.data/` backups (`store.json`, integrity-checked `breadbox.sqlite`, `offers-snapshot.json`, SHA-256 checksums, rotation):

```bash
scripts/backup-data.sh [--data-dir .data] [--out-dir .backups] [--keep 14] [--dry-run] [--include-auth-secret]
```

### Environment Configuration (`.env` — full template in [`.env.example`](.env.example))

| Variable | Purpose |
|---|---|
| `NODE_ENV` / `API_PORT` / `LOG_LEVEL` | Runtime mode (`production` enforces Secure cookies & disables OTP logs), API port (`4311`), Fastify log level |
| `PUBLIC_ORIGIN` / `COOKIE_SECURE` | App origin and session cookie Secure flag |
| `FIREBASE_PROJECT_ID` / `FIREBASE_API_KEY` / `FIREBASE_AUTH_DOMAIN` / `FIREBASE_APP_ID` | Google sign-in via Firebase Authentication (public web config + server-side ID-token verification) |
| `BREADBOX_S3_BUCKET` / `BREADBOX_S3_REGION` / `BREADBOX_S3_PREFIX` / `CLOUD_PERSISTENCE_BACKEND` | Durable cloud snapshots for multi-instance failover (AWS S3 preferred; Cloudflare D1 remains optional legacy fallback) |
| `FIREWORKS_API_KEY` / `FIREWORKS_PROJECT_ID` / `FIREWORKS_BASE_URL` / `FIREWORKS_MODEL` / `FIREWORKS_MODEL_FRONTIER` / `FIREWORKS_AUDIO_MODEL` | Primary Fireworks / Nexus OpenAI-compatible inference, model routing, and optional audio transcription |
| `ARENA_API_KEYS` / `ARENA_API_KEY..5` / `ARENA_BASE_URL` / `ARENA_MODEL*` / `AGENT_PROVIDER` | Optional Arena AI fallback chain (`auto`: Fireworks → Arena → deterministic local fallback) |
| `AGENT_MAX_*` / `AGENT_GUEST_MAX_*` / `AGENT_ALLOW_EXTERNAL_TOOLS` / `ALLOW_LOCAL_SKILL_URLS` | Server-enforced agent turn/token/cost ceilings and security toggles (keep external tools & local skill URLs `false` in prod) |
| `TAVILY_API_KEY` / `BRAVE_API_KEY` / `SERPER_API_KEY` | Optional web-search API keys for `research_web` |
| `TRANSCRIBE_API_URL` / `TRANSCRIBE_API_KEY` / `TRANSCRIBE_MODEL` / `TRANSCRIBE_WHISPER_MODEL` | Optional voice transcription endpoint and local Whisper fallback controls |
| `RL_ENGINE_URL` / `RL_INTERNAL_TOKEN` / `RL_CORS_ORIGINS` / `RL_MAX_WORKERS` / `BREADBOX_RL_DATA` | Detached RL engine proxy (`http://127.0.0.1:8000` local; `http://rl-engine:8000` in Compose), shared internal token, worker limits |
| `BREADBOX_PYTHON` / `BREADBOX_ARDUINO_CLI` / `BREADBOX_NGSPICE_BIN` / `BREADBOX_QEMU_BIN` | Optional local binary overrides |

---

## Try the 2-Minute Demo Walkthrough

1. Open `http://localhost:4311` (works immediately in **Local Guest Mode** — no login required for design, wiring, compile, local simulation, or AI Co-Build).
2. Click **Obstacle-Avoiding Rover** (`rover_v1`). It intentionally loads the **Broken Robot** demo wiring (L298N motor power routed onto the Arduino's 5V logic rail).
3. Switch to **SIMULATE** to see real **240 Hz MuJoCo WASM + avr8js** firmware simulation, live power-rail sag, and brownout reset telemetry (`2 BROWNOUT RESETS (RECOVERED)`).
4. Open the **Breadbox Agent** panel, pick **Co-Build** or **Auto-Pilot**, and click **Auto-Fix** (or prompt e.g. *"fix the brownout and verify in simulation"*). Inspect the staged diff across **DESIGN / WIRE / CODE / SIMULATE** and accept.
5. Open **Export Kit** for the checkable BOM, watertight STL/3MF print files, step-by-step wiring guide, WebSerial flasher checklist, and complete `.zip` download.

**Workspace shortcuts:** `V` Select · `G` Move (arrows nudge) · `R` Rotate · `W` Wire · `M` Measure · `X`/`Del` Delete · `D` Drop to floor · `F` Frame all · `Space` Play/Pause sim (disabled in Code mode) · `/` Search parts · `Ctrl/⌘+K` Command Palette (`"Ask AI Agent…"` pinned top) · `Ctrl/⌘+Shift+K` Direct AI prompt focus · `Ctrl/⌘+Z` / `Shift+Z` Undo/Redo · `Ctrl/⌘+\` Toggle sidebars · `Esc` Close topmost overlay/cancel.

---

## Reproducible Evaluation (Verified Outputs)

Run these commands locally to verify every reported claim. The catalog baseline is now **400 parts** (**30 boards**, **2,331 pins**) with **400/400** 3D GLBs and **400/400** `wire2d` port layouts; **150/400** 2D `.webp` graphics are shipped so far while the remaining **250** Wave-3 graphics are being generated separately (falling back cleanly to vector glyphs/footprints with failed-image caching):

| Command | Verified Output |
|---|---|
| `npm run catalog:validate` | `catalog ok: 400 parts, version 0.1.0` (**30 boards**, **2,331 pins**) |
| `npx tsx scripts/catalog-qa.ts --strict` | `400/400` valid parts, **30** boards, **2,331** pins, **400/400** GLBs (`128.89 MB`, 0 corrupt headers, 0 over budget), **150/150/150** WebPs, **0** orphans — blocked **strictly** on the 250 pending Wave-3 WebPs (`250` `THUMBNAIL_MISSING` errors + `500` `FOOTPRINT_MISSING` warnings; 0 other errors/warnings) |
| `npm run bench` | `124/124` faults caught (`100.0%`), `0/27` controls flagged (`0.0%`), `GATE: PASS` (151 cases) |
| `npx vitest run apps/web/src/wire2d/wire2d.test.ts` | `8/8` passed (`partGraphics.test.ts` remains blocked strictly on the 250 pending Wave-3 WebPs: `150` vs `400`) |
| `npx vitest run` (catalog / sourcing / projects / runtime / MCP) | `7/7` files, `68/68` tests passed |
| `npm run typecheck && npm run typecheck:web` | Exit 0 (0 TypeScript errors) |
| `npm run build:web` | Exit 0 (`10.54s`; lazy chunks emitted for `AssemblyPanel`, `CommandPalette`, `CostDashboard`) |
| `npx vitest run` | Full 81-file run: `74/81` passed in parallel (`5` timeout-sensitive suites passed `56/56` serially with `--maxWorkers=1`; `2` `run_fmea` parity failures fixed and re-verified with all Track 1 suites: **`9/9` files, `74/74` passed**) |
| API smoke (`127.0.0.1:4319` / `4323`) | `GET /health` `200` (`parts=400`, `catalogVersion=0.1.0`, `x-request-id`); `GET /catalog` 400 unique IDs; `GET /metrics` `200` loopback Prometheus; `POST /fmea` `200` (7 scenarios, `85.7%` coverage) & `400` invalid/missing; `POST /cad/dxf` `200` (`AC1009`, 16 entities); `POST /artifacts/harness` `200` (24 wires, 25 CSV lines, `qrUri`) |
| Playwright Track 1 (`1440×900` & `390×844`) | 0 console errors, 0 page errors, 0 bad responses, 0 horizontal overflow on desktop & mobile; all 10 screenshots visually verified (note: `verify_track1.mjs` `.isVisible({ timeout })` returned synchronously before async `/fmea` and 956 ms Monte Carlo sweep finished; both confirmed complete in captured screenshots) |
| `npx tsx bench/agent/run.ts --strict` | `10/10 (100.0%)`, mean `100.0%` across all 5 axes *(prior baseline run)* |
| `npm run pilot:score` | `VERDICT: GO` *(prior baseline run)* |
| `npm run rl:test` | `24 passed`, 0 ONNX TorchScript deprecation warnings *(prior baseline run)* |

> **Data honesty:** Curated INR pricing in the BOM is used whenever live vendor scraping (Robocraze/Zbotic) is rate-limited or blocked. All catalog pinouts, dimensions, ERC/power checks, firmware compiles, and simulation traces are computed deterministically—never mocked as passing.

### Live Agent Runs (Fireworks)

| Scenario | Turns | Tokens | Cost | Wall time | Verified outcome |
|---|---|---|---|---|---|
| `led-button` (weather station) | 10 | 75,154 | `$0.0070` | 30 s | Resolved D2 conflict → D4, added LED + 220Ω + button, wired, compiled (`18,486 B`), ERC `0/0`, sim prints `pressed` |
| `from-scratch` (bare Uno → line follower) | 19 | 161,882 | `$0.0080` | 42 s | Placed 8 parts, created 15 nets, wrote firmware, passed ERC/power/compile/sim (`FORWARD`, duty `0.593`) |
| `rover_v1` Auto-Fix (Broken Robot brownout) | 11 | — | — | 28.2 s | Moved motor supply off 5V rail, previewed diff in 3D, resolved to `0 errors / 0 warnings` |

---

## What Works Today (Verified)

| Area | Status | Notes |
|---|---|---|
| **Component catalog ("digital DNA")** | **LIVE · 400 parts** | **30 boards**, **2,331 pins** across sensors (`161`), displays (`43`), passives (`40`), actuators (`36`), boards (`30`), connectivity (`28`), power (`24`), drivers (`23`), and mechanical (`15`); `npm run catalog:validate` PASS and `npm run bench` `124/124` caught / `0/27` FP |
| **3D models & 2D graphics** | **LIVE · 400 GLBs · 150/400 WebPs** | **400/400** GLB models in `apps/web/public/models/` (`128.89 MB` total, 0 corrupt headers, 0 over budget) + **400/400** `wire2d` port layouts (`partPortLayouts.json`); **150/400** card/top/bottom `.webp` graphics shipped so far (remaining **250** Wave-3 graphics generated separately, falling back cleanly to vector glyphs/footprints with failed-image caching). See [`docs/3d-models/QA-REPORT-WAVE2.md`](docs/3d-models/QA-REPORT-WAVE2.md) |
| **Deterministic verifiers (T0 + T2 + mech)** | **LIVE · 151-case bench** | 20+ ERC rules (AVR + ESP32 strapping/input-only/flash/ADC2+Wi-Fi/5V-on-3.3V), algebraic DC power-rail solver, collision/CAD checks, deterministic one-click fixes |
| **FMEA RPN matrix** | **LIVE · UI + API + Tool** | 7-fault FMEA matrix UI (`FMEA (7)` tab in Simulate, `S×O×D = RPN` badges, coverage KPIs, Markdown download, Ask Agent hook), `POST /fmea`, and read-only `run_fmea` tool in registry/SDK/MCP |
| **Fast Monte Carlo Survival Certificate** | **LIVE · Simulate UI** | Deterministic `mulberry32` sweep (`10–500` trials) across battery SoC, `R_int` aging, friction, torque, mass, and ultrasonic noise; outputs brownout SoC threshold, rail voltage histogram, Pearson sensitivity drivers, sample failures, and JSON/SVG exports |
| **Virtual Oscilloscope & Logic Analyzer** | **LIVE · Simulate UI** | `Scope & Logic` tab in Simulate with cycle-timestamped AVR pin edges (`UART`/`I2C`/`SPI`/`PWM`, bounded ring buffers) + explicit derived motor-duty/telemetry PWM fallback chip |
| **Firmware compilation** | **LIVE · Real toolchains** | `arduino-cli` (`arduino:avr`, `esp32:esp32`, `rp2040:rp2040`) with structured compiler diagnostics and caching |
| **Simulation runtimes** | **LIVE · AVR · RP2040 · ESP32** | `avr8js` (LED, button, buzzer, SSD1306/SH1106, LCD1602, WS2812B, stepper, encoder, HC-SR04, servo, TT motor, relay/pump, analog sensors), `rp2040js` in-browser, Espressif QEMU (`qemu-system-xtensa`) for ESP32 |
| **WebGPU physics sandbox** | **LIVE · 240 Hz MuJoCo WASM** | Three.js `WebGPURenderer` (WebGL2 fallback), closed-loop with AVR firmware, electromechanical coupling (sag, stall, brownout reset), 9-ray ultrasonic raycast, dynamic arena scenarios, ONNX Runtime Web policy runner |
| **Exploded Assembly & Cutaway View** | **LIVE · Design UI** | Lazy-loaded `Assembly` panel in Design toolbar with non-destructive per-component explode offsets (wires, connectors, selection box & gizmo follow), step playback, and Breadbox-to-Three.js cutaway clipping planes |
| **Command Palette & Fireworks Cost Dashboard** | **LIVE · App Shell** | Lazy-loaded `Ctrl/⌘+K` Command Palette (`"Ask AI Agent…"` pinned top, mode switches, Export Kit/DXF, Assembly, Cost Dashboard, diagnostics, undo/redo) + `Ctrl/⌘+Shift+K` direct AI focus; live Fireworks Cost Dashboard modal backed by localStorage usage tracking (`breadbox.agent.usage.v1`, USD budget gauge) |
| **Parametric CAD & fabrication exports** | **LIVE · `manifold-3d` WASM + DXF R12** | Watertight STL + 3MF, **DXF R12 (`AC1009`)** mounting plate cut plan (`POST /cad/dxf`, Export Kit STLs tab), **Wire Harness CSV** with AWG & bench QR URI (`POST /artifacts/harness`, Export Kit Wiring tab), and complete `.zip` kit bundling `dxf/chassis_cutplan.dxf`, `harness_schedule.csv`, and `fmea_report.md`; optional Python `build123d` worker for exact B-rep STEP |
| **Detached RL engine** | **LIVE · FastAPI + SB3 PPO** | SQLite (WAL) + detached OS-process workers, Gymnasium env from shared Digital Twin MJCF, 4 task presets, prompt-to-reward, live WebSocket metrics/rollout, exports `policy.onnx` + int8 `policy_weights.h` + `.ino` bundle |
| **API observability & security** | **LIVE · Fastify hooks** | `x-request-id` correlation IDs across responses, secret/email-redacting error logging, Prometheus metrics at `GET /metrics` (guarded by loopback-only check or timing-safe `Authorization: Bearer $METRICS_TOKEN`) |
| **Collaboration, share & classroom overview** | **LIVE · Core stack** | Yjs multiplayer (`/collab/:projectId`), read-only `/share/<token>`, team chat/commits, `GET /classroom/overview`, client-side ZIP export, i18n |
| **AI agent SDK & MCP** | **LIVE · 22 shared tools** | `packages/breadbox-agent-sdk` + `backend/agent-runtime` (SSE, shadow workspace, 5 verifier gates, skills library, multi-angle screenshot capture) + stdio MCP server (`cloud/mcp-server`, **22 shared tools** incl. `run_fmea`) |
| **Web UI ("Tactile Hardware UI")** | **LIVE · Desktop + Mobile** | Inter + JetBrains Mono, dot-grid workbench, Welcome, Design, Wire, Code (Monaco VFS), Simulate, Export Kit, ErrorBoundaries, URL routing (`?project=&mode=`), stacked `Escape` handling, imperial/metric units |

---

## Architecture & Repository Map

```
ProjectDoc (Zod) ──► Netlist ──► Verifiers (ERC, power, CAD, FMEA) ──► Diagnostics + fix patches
       │                  │
       │                  ├──► Digital Twin (MJCF/URDF) ──► MuJoCo WASM (240 Hz) / RL Engine (PPO)
       │                  └──► avr8js / rp2040js / ESP32 QEMU ◄── arduino-cli compiled binary
       │
       ├──► 3D & 2D Editors (Three.js + Wire2D + Monaco VFS)   [human]
       ├──► Tool Registry (22 tools) / Agent SDK ◄── Fireworks Nexus (SSE, Shadow Workspace)
       └──► Export Kit: BOM (INR), wiring/harness CSV, firmware HEX, STL/3MF, DXF R12, FMEA, RL ONNX bundle
```

```text
breadbox/
  apps/
    web/                  React + Vite + Three.js + Monaco editor (dist = 81 MB)
    api/                  Fastify modular monolith (REST, auth, collab WS, classroom, gallery, RL proxy)
  backend/
    agent-runtime/        Production agent HTTP/SSE runtime (Fireworks/Arena routing, budgets, auth)
    compiler/             Firmware compiler helper service
    rl_engine/            FastAPI + MuJoCo + Stable-Baselines3 detached RL training engine
  cloud/
    agent-service/        PROPRIETARY: legacy Fireworks smoke CLI & orchestrator
    mcp-server/           MCP stdio JSON-RPC server (strict schema validation)
  packages/
    schema/               Zod schemas: ProjectDoc, ComponentPackage, Diagnostic
    catalog/              400 parts (30 boards, 2,331 pins), board capability matrix, strict QA validator
    projects/             8 templates + trade-offs, blueprints, 3-way proposal rebase
    verifiers/            ERC, power solver, FMEA, deterministic fix patches
    sim/                  Compile service, avr8js/rp2040/ESP32-QEMU, devices, mock net, Python sandbox
    tool-registry/        22 typed tools (incl. run_fmea) shared by API and MCP server
    breadbox-agent-sdk/   Production SDK (ShadowWorkspace, guards, skills, datasheet RAG, spec pipeline)
    digital-twin/         Unified Digital Twin compiler (MJCF + URDF + parity fixtures)
    physics/              SPICE netlist, environment, propulsion, battery, co-sim wrapper
    artifacts/            BOM/wiring CSV, build guides, OTA bundles, harness sheets
    cad/                  manifold-3d WASM CAD/DFM, DXF R12, fasteners, bed packing, enclosure studio
    flash/                STK500/optiboot AVR flashing + mock bootloader
    sourcing/             Robocraze/Zbotic adapters, matching, snapshot overlay
    collab/               Yjs ProjectDoc mapping + granular diff
    telemetry/            HIL @B:{json} protocol parser + firmware instrumentation
  services/
    cad/generate.py       Optional Python build123d + trimesh worker (exact B-rep STEP)
    physics/co_sim.py     ngspice + MuJoCo transient co-simulation worker
  bench/                  151-case planted-fault benchmark + 10-spec headless agent eval
  assets/models3d/        400 GLB sources (128.89 MB in public/models/), renders, QA sheets
  docs/                   design-argument.md, implementation-plan.md, STATUS.md, 3d-models/, pilot/
  Dockerfile, docker-compose.yml, .env.example, .github/workflows/ci.yml
```

### API Endpoints & Auth

- **Public / open:** `GET /health` · `GET /catalog` · `GET /templates` · `GET /sourcing/status` · `GET /share/:token` · `POST /verify` · `POST /power` · `POST /fmea` · `POST /compile` · `POST /simulate` · `POST /bom` · `POST /artifacts/guide` · `POST /artifacts/harness` · `POST /cad/generate` · `POST /cad/dxf` · `POST /cosim` · `/api/auth/*` (guest session, email OTP, magic link, logout)
- **Observability (guarded):** `GET /metrics` (Prometheus text format; loopback-only `127.0.0.1` / `::1` by default, or timing-safe `Authorization: Bearer $METRICS_TOKEN` when configured). All responses include `x-request-id` correlation headers and server error logs redact secrets/emails.
- **Session required (guest or verified):** `GET /projects/:id` · `POST /fix` · `POST /api/agent/run` · `POST /api/agent/transcribe` · `POST /sourcing/sync` · `GET /classroom/overview` · `GET /proposals/:id` · `POST /proposals/:id/accept|reject` · `WS /collab/:projectId`
- **Verified email required:** `POST/PUT/DELETE /projects/:id` · detached backend RL jobs under `/api/rl/*` · shared agent skill-library mutations
- **Social & collaboration:** `POST /projects/:id/share` · `GET/POST /projects/:id/comments` · `/api/invites/*` · `/api/projects/:id/{invites,members,chat,commits}` · `/api/commits/:id{/restore}`

---

## Known Limitations & Honest Gaps

- **Library-Ready (UI Integration Pending):** Several Track 2 modules already exist as tested packages/libraries in the repo but are **not yet wired into the live web UI or API routes**—we avoid claiming them as shipped UI features until connected:
  - Bed packing & enclosure studio (`@breadbox/cad`)
  - OTA firmware bundles (`@breadbox/artifacts`)
  - HIL calibration UI (`@breadbox/telemetry`)
  - Trade-off matrix UI (`@breadbox/projects`)
  - Datasheet RAG / spec pipeline UI (`@breadbox/breadbox-agent-sdk`)
  - Classroom auto-grader studio & fork/DAG gallery routes (beyond existing `GET /classroom/overview`)
  - SPICE `.cir` export (`@breadbox/physics`)
  - Mock Wi-Fi/MQTT & Python sandbox UI (`@breadbox/sim`)
- **Pending Wave-3 2D graphics (250/400):** All **400/400** catalog parts, **400/400** 3D GLBs (`128.89 MB`), and **400/400** `wire2d` port layouts (`partPortLayouts.json`) are integrated. **150/400** card/top/bottom `.webp` graphics are shipped so far; the remaining **250** Wave-3 graphics are being generated separately and fall back cleanly to vector glyphs/footprints with failed-image caching. `catalog-qa.ts --strict` and `partGraphics.test.ts` remain blocked strictly on those 250 pending WebPs (0 other errors).
- **Overlay stacking note:** While the `FMEA (7)` or `Survival` tab is active in Simulate, `.sim-layer` elevates above the telemetry drawer (`z-index: 22`) so both panels remain unoccluded; the floating camera/battery pill can briefly overlap the middle of the Scope view until that tab is closed.

- **ESP32 radio emulation:** Espressif QEMU (`qemu-system-xtensa`) boots real firmware and streams UART0, but Wi-Fi/BT radio is not emulated (use `esp32-blink-button` for simulation; GPIO peripherals are not bridged). **RP2040** and **AVR** emulate fully in-browser.
- **STEP CAD export:** Default `manifold-3d` WASM produces watertight **STL + 3MF** only (`STEP_UNAVAILABLE` diagnostic). Exact B-rep STEP requires the optional Python `build123d` worker (`services/cad/generate.py`).
- **Live vendor pricing:** Robocraze/Zbotic endpoints are often rate-limited or blocked (`429`/`403`) on cloud/sandbox networks; adapters are fixture-tested and fall back gracefully to curated INR catalog prices.
- **Physical hardware & pilots:** WebSerial flashing and HIL telemetry are verified at the protocol level (mock STK500 bootloader + emulated UART); classroom student pilots (`docs/pilot/`) are scaffolded but not executed on physical hardware here.
- **Catalog & verifier coverage:** Boards beyond Uno/Nano/ESP32/Pico include catalog rules and GLBs but aren't compiled/simulated yet. `runErc` does not currently flag missing I2C pull-ups or floating analog inputs; print-bed/overhang checks live in `@breadbox/cad`.
- **Docker / local binaries:** `docker-compose.yml` and `.github/workflows/ci.yml` are YAML-validated; full container builds run in Docker-enabled CI runners.
- **Persistence:** Uses `.data/store.json` + SQLite `.data/breadbox.sqlite` (`sql.js`) for local/single-node deployments; back up atomically with `scripts/backup-data.sh`.

---

## License & Open-Core Boundary

- `packages/*`, `apps/api`, `apps/web`, and core tooling: **AGPL-3.0-only**
- `cloud/agent-service`: proprietary (communicates with core through the typed tool registry / HTTP API)
- Component catalog data: **CC-BY-4.0**
