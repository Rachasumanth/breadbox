# Breadbox

**Verification-gated compiler and collaborative workspace for student IoT robots.**
Drag Arduino modules onto a 3D workbench, wire pins, catch electrical/power/mechanical faults deterministically, compile and run real firmware in an AVR emulator, and let a Fireworks-powered AI agent build or fix parts as staged, verifier-checked proposals.

> Design rationale: [`docs/design-argument.md`](docs/design-argument.md) · Implementation plan: [`docs/implementation-plan.md`](docs/implementation-plan.md) · Current status: [`docs/STATUS.md`](docs/STATUS.md)

---

## Quick start

Requirements: Node 24+, `arduino-cli` with the `arduino:avr` core and libraries (`Servo`, `Adafruit GFX Library`, `Adafruit SSD1306`, `DHT sensor library`, `LiquidCrystal I2C`).

```bash
cp .env.example .env        # then set FIREWORKS_API_KEY (and FIREWORKS_PROJECT_ID)
npm install
npm run build:web           # builds apps/web/dist (served by the API)
npm run start:api           # http://localhost:4311  (API + web UI)
```

For frontend development with hot reload:

```bash
npm run dev:api             # API on :4311
npm run dev:web             # Vite on :5173 (proxies API routes to :4311)
```

### Environment (`.env`, gitignored)

| Variable | Purpose |
|---|---|
| `FIREWORKS_API_KEY` | Fireworks API key (the project key from the Fireworks project) |
| `FIREWORKS_PROJECT_ID` | Fireworks project id (informational, shown in `/health`) |
| `FIREWORKS_BASE_URL` | `https://api.fireworks.ai/inference/v1` |
| `FIREWORKS_MODEL` | Default model, e.g. `accounts/fireworks/models/deepseek-v4p1-flash-1214` |
| `FIREWORKS_MODEL_FRONTIER` | Escalation model (`auto`) |
| `API_PORT` | API port (default `4311`) |

The AI backend uses Fireworks' OpenAI-compatible `/chat/completions` endpoint with tool calling. See `cloud/agent-service/src/fireworks.ts`.

---

## What works today (verified)

| Area | Status | Evidence |
|---|---|---|
| Component catalog ("digital DNA") | **27 parts** across boards, sensors, actuators, drivers, displays, power, passives, mechanical; schema-validated | `npm run catalog:validate` → `catalog ok: 27 parts` |
| Deterministic verifiers (T0 ERC + mechanical + T2 power) | **15+ ERC rules** (strapping/UART/PWM/ADC/I2C/GPIO overload/missing ground/voltage/VIN range/output conflict/collisions) + algebraic DC power-rail solver across idle/start/stall/burst scenarios + deterministic one-click fixes | `npm run bench` → **45 cases, 35/35 faults caught (100%), 0/10 controls flagged** |
| Real firmware compile | `arduino-cli` with `arduino:avr` core; structured compile diagnostics | `compile: true 18184 bytes` in ~1.5 s (cached in memory) |
| Instruction-accurate simulation (T1) | `avr8js` CPU + timers + USART + GPIO + TWI + ADC; device models for LED, button, buzzer, SSD1306 OLED (I2C framebuffer), 16×2 LCD (PCF8574 I2C), HC-SR04, servo, TT motor via L298N/TB6612, relay/pump, analog sensors | `packages/sim/src/sim.test.ts` — 6 tests, all 5 canonical projects compile & simulate |
| 5 canonical student projects | Line follower, obstacle-avoiding rover, weather station, smart plant waterer, smart dustbin — full wiring + Arduino sketches | `packages/projects`, all pass ERC + power with zero diagnostics |
| AI agent harness (Fireworks) | 15 typed tools over the same tool surface as the UI (scene, catalog, wiring, ERC, power, firmware, compile, simulation, BOM); staged proposals with diff, verifier report, accept/reject; anchor locks; turn/token budgets | `npm run smoke -- --scenario led-button --accept`; `--scenario from-scratch --accept` |
| Web app ("Figma for robotics" MVP) | Three.js 3D workbench (orbit/zoom, click-select, labels, curved color-coded wire tubes), catalog drawer, inspector with pin-level wiring/disconnect, diagnostics with one-click fixes, firmware editor + compile, simulation runner with sensor/button inputs, BOM (INR vendor links), AI panel with staged diff + Accept/Reject | `apps/web/dist` served at `http://localhost:4311/` |
| API server | Fastify modular monolith: projects (JSON persistence), templates, catalog, verify, power, compile, simulate, bom, fix, agent, proposals accept/reject | `GET /health` etc. |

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
  cloud/
    agent-service/        PROPRIETARY: Fireworks client, prompt, orchestrator, diff, smoke CLI
  packages/
    schema/               Zod schemas: ProjectDoc, ComponentPackage, Diagnostic
    catalog/              27 parts + validation scripts
    projects/             5 canonical project fixtures + Arduino sketches
    verifiers/            netlist, ERC rules, power-rail solver, deterministic fix patches
    sim/                  arduino-cli compile service, Intel HEX parser, avr8js runtime + devices
    tool-registry/        Typed tools shared by UI/API/agent (OpenAI tool schemas)
    ui/, firmware-templates/  (reserved)
  bench/                  Planted-fault benchmark (cases + runner + vitest gate)
  docs/                   design-argument.md, implementation-plan.md, STATUS.md, adr/
```

### Scripts

| Command | What it does |
|---|---|
| `npm test` | Vitest: verifiers, power fixes, compile+simulation golden tests, bench gate (18 tests) |
| `npm run bench` | Planted-fault benchmark with pass/fail gate (catch ≥ 85%, false positives ≤ 5%) |
| `npm run typecheck` | TypeScript check for packages, API, agent, bench |
| `npm run typecheck:web` | TypeScript check for the web app |
| `npm run build:web` | Build the web UI |
| `npm run start:api` | Run API (+ built web UI) on `:4311` |
| `npm run dev:api` / `dev:web` | Dev servers |
| `npm run catalog:validate` | Validate the component catalog |
| `npm run catalog:new -- <slug> "<Name>" <category>` | Scaffold a catalog part |
| `npm run smoke -- --scenario led-button --accept` | Live Fireworks agent run on the weather station |
| `npm run smoke:from-scratch` | Live Fireworks agent builds a line follower from a bare Uno |
| `npm run smoke:fix-9v` | Live Fireworks agent diagnoses and fixes a 9V battery power fault |

### API endpoints

`GET /health` · `GET /catalog` · `GET /templates` · `GET/POST /projects` · `GET/PUT/DELETE /projects/:id` · `POST /verify` · `POST /power` · `POST /compile` · `POST /simulate` · `POST /bom` · `POST /fix` · `POST /agent` · `GET /proposals/:id` · `POST /proposals/:id/accept` · `POST /proposals/:id/reject`

---

## Architecture (implemented slice)

```
ProjectDoc (Zod) ──► Netlist ──► Verifiers (ERC, power, collision) ──► Diagnostics + fix patches
       │                  │
       │                  └──► AvrSimulator (avr8js + device models) ◄── arduino-cli compiled HEX
       │
       ├──► 3D editor (Three.js)          [student]
       ├──► Tool registry (15 tools) ◄──── Fireworks agent orchestrator (staged proposals) [cloud]
       └──► Artifacts: BOM (INR offers), wiring table, firmware HEX
```

- **One canonical document** (`ProjectDoc`) with referential-integrity validation.
- **Verifiers are pure functions** over `(doc, catalog)`; the same functions power the UI checks panel, the agent tools, and the planted-fault bench.
- **The agent edits a staged copy** through the same tools; the live document changes only when the student accepts the proposal. Locked components/nets are restored if the agent touches them.
- **Simulation** runs real compiled AVR firmware in `avr8js` with hand-written device models (I2C SSD1306 framebuffer, PCF8574 LCD, HC-SR04 echo timing, servo pulse measurement, PWM duty for motors/LEDs, relay-switched pump, ADC analog inputs, active-low buttons).
- **Open-core boundary:** `packages/*` and `apps/api` are AGPL-3.0-only; `cloud/agent-service` is proprietary and talks to core over the tool registry / API. Catalog data is CC-BY-4.0.

## Known limitations / next steps (M1 → M2)

- ESP32/S3 via cloud QEMU, build123d bracket/enclosure + DFM, and live vendor catalog sync are **not implemented yet** (M2 of the plan).
- 3D parts are colored primitives with real dimensions/pins; GLB meshes are not bundled yet.
- Wiring is done through the Inspector pin buttons (3D pin picking is display-only). 3D ghost-diff overlays for proposals are represented as a diff list + Accept/Reject (no translucent preview meshes yet).
- Multiplayer/Yjs, HIL telemetry, RP2040 emulation, browser WebSerial flashing (firmware HEX download works via compile) are planned for later milestones.
- Persistence is a JSON file (`.data/store.json`) instead of Postgres/Redis for local development.
