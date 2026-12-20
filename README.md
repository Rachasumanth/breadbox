# Breadbox

**Verification-gated compiler, 3D physics sandbox, and AI robotics workbench for students, makers, and hardware teams.**

> **One-line pitch (≤180 chars):** Students and robotics builders waste time and fry parts on wiring/CAD errors; Breadbox combines 3D CAD, ERC, real firmware sim, and a Fireworks-powered AI agent to verify before building.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](#license--open-core-boundary)
[![Fireworks Ultra-fast Buildathon](https://img.shields.io/badge/Fireworks-Ultra--fast%20Buildathon%202026-FF5500.svg)](https://ultra-fast-buildathon.fireworks.ai/)
[![Catalog](https://img.shields.io/badge/catalog-100%20parts-00B86B.svg)](#what-works-today-verified)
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
cp .env.example .env        # set FIREWORKS_API_KEY, FIREWORKS_BASE_URL, FIREWORKS_MODEL (+ AUTH_SECRET for prod)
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
cp .env.example .env        # fill in AUTH_SECRET, provider keys, and RL_INTERNAL_TOKEN (if using RL)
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
| `PUBLIC_ORIGIN` / `AUTH_SECRET` / `COOKIE_SECURE` / `AUTH_DEV_LOG_OTP` | Magic-link origin, HMAC session secret (required in prod; auto-generated `.data/auth-secret` in dev), cookie flag |
| `AUTH_EMAIL_FROM` / `RESEND_API_KEY` / `SMTP_*` | Optional OTP/magic-link email delivery (Resend preferred, SMTP fallback) |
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

**Workspace shortcuts:** `V` Select · `G` Move (arrows nudge) · `R` Rotate · `W` Wire · `M` Measure · `X`/`Del` Delete · `D` Drop to floor · `F` Frame all · `Space` Play/Pause sim (disabled in Code mode) · `/` Search parts · `Ctrl/⌘+K` AI prompt · `Ctrl/⌘+Z` / `Shift+Z` Undo/Redo · `Ctrl/⌘+\` Toggle sidebars · `Esc` Close topmost overlay/cancel.

---

## Reproducible Evaluation (Verified Outputs)

Run these commands locally to verify every reported claim:

| Command | Verified Output |
|---|---|
| `npm run catalog:validate` | `catalog ok: 100 parts, version 0.1.0` |
| `npx tsx scripts/catalog-qa.ts --strict` | `100/100 parts, 11 boards, 724 pins, 100 GLBs (36.67 MB), 100 WebPs, 0 orphans, 0 errors, 0 warnings` |
| `npm run bench` | `151 cases: 124/124 faults caught (100.0%), 0/27 FP (0.0%)` |
| `npx tsx bench/agent/run.ts --strict` | `10/10 (100.0%)`, mean `100.0%` across all 5 axes |
| `npm run pilot:score` | `VERDICT: GO` |
| `npm run typecheck && npm run typecheck:web` | Exit 0 (0 TypeScript errors) |
| `npm run build:web` | Clean production build (`dist` = `81 MB`, 2 `.wasm` assets) |
| `npx vitest run` | `76/76` test files, `828/828` tests passed (5 timeout-sensitive files run with `--maxWorkers=1`) |
| `npx vitest run backend/agent-runtime/src/runtime.test.ts packages/breadbox-agent-sdk/__tests__/` | `15/15` files, `161/161` tests passed (incl. updated agent budgets, `update_plan` schema, external-tool gating) |
| `npm run rl:test` | `24 passed`, 0 ONNX TorchScript deprecation warnings |
| `npx playwright test tests/e2e/prod-smoke.spec.ts` | `2/2 passed` (desktop `1440×900` + mobile `390×844`) |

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
| **Component catalog ("digital DNA")** | **100 parts** | 29 curated base + 71 global top-100 additions across boards, sensors, actuators, drivers, displays, connectivity, power, passives, and mechanical; 11 MCUs with honest sim capability matrix |
| **3D models & thumbnails** | **100 GLBs + 100 WebPs** | Wave 1 (10 hand-built Blender GLBs) + Wave 2 (90 working GLBs with simulation-bound `ANIM_*` nodes: spinning wheels/gears, turning servos, glowing LEDs, ultrasonic pulse rings, live OLED/LCD canvases). See [`docs/3d-models/QA-REPORT-WAVE2.md`](docs/3d-models/QA-REPORT-WAVE2.md) |
| **Deterministic verifiers (T0 + T2 + mech)** | **151-case bench** | 20+ ERC rules (AVR + ESP32 strapping/input-only/flash/ADC2+Wi-Fi/5V-on-3.3V), algebraic DC power-rail solver, collision/CAD checks, FMEA, deterministic one-click fixes |
| **Firmware compilation** | Real toolchains | `arduino-cli` (`arduino:avr`, `esp32:esp32`, `rp2040:rp2040`) with structured compiler diagnostics and caching |
| **Simulation runtimes** | AVR · RP2040 · ESP32 · T3 | `avr8js` (LED, button, buzzer, SSD1306/SH1106, LCD1602, WS2812B, stepper, encoder, HC-SR04, servo, TT motor, relay/pump, analog sensors, mock Wi-Fi/MQTT + Python sandbox), `rp2040js` in-browser, Espressif QEMU (`qemu-system-xtensa`) for ESP32 |
| **WebGPU physics sandbox** | 240 Hz MuJoCo WASM | Three.js `WebGPURenderer` (WebGL2 fallback), closed-loop with AVR firmware, electromechanical coupling (sag, stall, brownout reset), 9-ray ultrasonic raycast, dynamic arena scenarios, oscilloscope/logic decoders, ONNX Runtime Web policy runner |
| **Detached RL engine** | FastAPI + SB3 PPO | SQLite (WAL) + detached OS-process workers, Gymnasium env from shared Digital Twin MJCF, 4 task presets, prompt-to-reward, live WebSocket metrics/rollout, exports `policy.onnx` + int8 `policy_weights.h` + `.ino` bundle |
| **Parametric CAD & DFM** | `manifold-3d` WASM | Watertight STL + 3MF, DXF R12, fasteners, bed packing, enclosure studio, exploded assembly view; optional Python `build123d` worker for exact B-rep STEP |
| **Collaboration, classroom & export** | Full stack | Yjs multiplayer (`/collab/:projectId`), read-only `/share/<token>`, team chat/commits, classroom auto-grading & overview, fork/history gallery, OTA/harness packs, CommandPalette, CostDashboard, i18n, client-side ZIP export |
| **AI agent SDK & MCP** | Production runtime | `packages/breadbox-agent-sdk` + `backend/agent-runtime` (SSE, shadow workspace, 5 verifier gates, skills library, multi-angle screenshot capture) + stdio MCP server (`cloud/mcp-server`, 21 shared tools) |
| **Web UI ("Tactile Hardware UI")** | Desktop + Mobile | Inter + JetBrains Mono, dot-grid workbench, Welcome, Design, Wire, Code (Monaco VFS), Simulate, Export Kit, ErrorBoundaries, URL routing (`?project=&mode=`), stacked `Escape` handling, imperial/metric units |

---

## Architecture & Repository Map

```
ProjectDoc (Zod) ──► Netlist ──► Verifiers (ERC, power, CAD, FMEA) ──► Diagnostics + fix patches
       │                  │
       │                  ├──► Digital Twin (MJCF/URDF) ──► MuJoCo WASM (240 Hz) / RL Engine (PPO)
       │                  └──► avr8js / rp2040js / ESP32 QEMU ◄── arduino-cli compiled binary
       │
       ├──► 3D & 2D Editors (Three.js + Wire2D + Monaco VFS)   [human]
       ├──► Tool Registry (21 tools) / Agent SDK ◄── Fireworks Nexus (SSE, Shadow Workspace)
       └──► Export Kit: BOM (INR), wiring CSV/guide, firmware HEX, STL/3MF, DXF, RL ONNX bundle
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
    catalog/              100 parts, board capability matrix, strict QA validator
    projects/             8 templates + trade-offs, blueprints, 3-way proposal rebase
    verifiers/            ERC, power solver, FMEA, deterministic fix patches
    sim/                  Compile service, avr8js/rp2040/ESP32-QEMU, devices, mock net, Python sandbox
    tool-registry/        21 typed tools shared by API and MCP server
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
  assets/models3d/        100 GLB sources, renders, QA sheets
  docs/                   design-argument.md, implementation-plan.md, STATUS.md, 3d-models/, pilot/
  Dockerfile, docker-compose.yml, .env.example, .github/workflows/ci.yml
```

### API Endpoints & Auth

- **Public / open:** `GET /health` · `GET /catalog` · `GET /templates` · `GET /sourcing/status` · `GET /share/:token` · `POST /verify` · `POST /power` · `POST /compile` · `POST /simulate` · `POST /bom` · `POST /artifacts/guide` · `POST /cad/generate` · `POST /cosim` · `/api/auth/*` (guest session, email OTP, magic link, logout)
- **Session required (guest or verified):** `GET /projects/:id` · `POST /fix` · `POST /api/agent/run` · `POST /api/agent/transcribe` · `POST /sourcing/sync` · `GET /classroom/overview` · `GET /proposals/:id` · `POST /proposals/:id/accept|reject` · `WS /collab/:projectId`
- **Verified email required:** `POST/PUT/DELETE /projects/:id` · detached backend RL jobs under `/api/rl/*` · shared agent skill-library mutations
- **Social & collaboration:** `POST /projects/:id/share` · `GET/POST /projects/:id/comments` · `/api/invites/*` · `/api/projects/:id/{invites,members,chat,commits}` · `/api/commits/:id{/restore}`

---

## Known Limitations & Honest Gaps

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
