# Breadbox — Implementation Plan (M0 → M2)

**Status:** Draft for execution, pre-code
**Date:** 18 December 2026
**Companion:** `docs/design-argument.md` (the reasoning; this file is the "what/when/who/how")
**Resolved inputs:** AVR (Arduino Uno/Nano) first · India classroom wedge · 2–4 builders · 12–16 weeks to M2 · open-core (AGPL-3.0 code, CC-BY-4.0 catalog)

---

## 0. One-page summary

**What we are building by week 16:** a browser workspace where an Indian student can open a template or start from scratch, drag Arduino modules onto a 3D workbench, connect pins with routed wires, get deterministic electrical/power/DFM diagnostics, compile and run real firmware in a browser emulator, watch LEDs/OLEDs/motors/servos respond in 3D, ask an AI assistant to build or fix parts (with staged, verifier-checked proposals), buy the listed parts from regional vendors, print a checked bracket/enclosure, and flash the real board from Chrome.

**M0 (wks 1–2):** schema + catalog v0 (30 parts) + ERC + netlist + planted-fault fixtures + repo/CI/deploy skeleton.
**M1 (wks 3–8):** golden path — 3D editor, wiring, compile, avr8js sim, 8 device models, diagnostics, agent harness v1 with staged diffs, BOM/guide export, AVR WebSerial flash; pilot #1 (5–10 students).
**M2 (wks 9–16):** ESP32 via cloud QEMU (or RP2040 fallback), algebraic power-sag solver + one-click fixes, build123d bracket/enclosure + DFM, regional sourcing (Robocraze/Zbotic) + BOM deep links, pilot #2 with physical kits (10–20 students).

**Success gate (M2 exit):** 5 canonical projects pass all verifiers; ≥85% planted-fault catch, ≤5% false positives; ≥80% first-time testers finish a project in ≤30 min; ≥70% agent success on canonical prompts; two physical kits behave as simulated; cost/active student instrumented and ≤ target.

**Non-goals through M2:** custom PCB design, full multiplayer, HIL telemetry, browser-native ESP32, ngspice/MuJoCo coupled dynamics, live distributor carts, arbitrary CAD/URDF import, mobile/Safari flashing.

---

## 1. Workstreams and ownership (2–4 builders)

| Workstream | Scope | 4-builder staffing | 2-builder merge |
|---|---|---|---|
| **A — Editor/UX** | Next.js app shell, 3D workbench (R3F), catalog drawer, placement/gizmo, wire routing, diagnostics overlay/panel, firmware editor, sim controls, BOM/guide views, ghost-diff UI | 2 (3D/UX + frontend) | Builder 1 (with B from Builder 2) |
| **B — Runtime & compute** | Worker protocol, avr8js integration + device models, cloud compile service, power solver, ESP32 QEMU worker, build123d/DFM service, WebSerial flashing | 1 | Builder 2 |
| **C — Platform & agent** | Schema/catalog packages, netlist, ERC rules, fixtures/bench, API/DB/auth, agent tool registry + orchestrator, sourcing sync, CI/CD/observability | 1 | Builder 2 (schema/verifiers split to Builder 1 in M0) |
| **D — Product/QA** | Catalog curation (30 parts), 5 canonical projects + firmware, benchmark cases, UX copy, pilot recruitment/kits, user tests | Shared across team (everyone curates parts; one person owns QA gate each week) | Shared |

**Cadence:** weekly demo (Friday) against an exit criterion; every merge runs verifier bench + golden sims; no feature is "done" without a fixture/bench case.

---

## 2. Architecture decisions locked for M0–M2

| # | Decision | Consequence |
|---|---|---|
| D1 | **Project = compiler input.** Single canonical `ProjectDoc` (JSON, Zod-validated, versioned). UI, agent, cloud workers all read/mutate via the same tool functions. | No hidden state in React or in the agent; everything testable from fixtures. |
| D2 | **Catalog is first-class.** `packages/catalog` holds versioned component packages (JSON + GLB + fixtures). | Catalog PRs run CI fixtures; nothing ships unvalidated. |
| D3 | **Tiered simulation.** T0 static ERC/collision/DFM + compile → T1 digital MCU + behavioral devices + 3D kinematic animation → T2 algebraic DC power solver → T3 (M3) ngspice/MuJoCo coupling. | M1 ships T0+T1; M2 adds T2; no research-grade coupling on critical path. |
| D4 | **Hybrid boundary.** Client workers: render, AVR/RP2040 emu, behavioral devices, animation. Cloud workers: compile, ESP32 QEMU, build123d, agent, sourcing sync, persistence. | `McuRuntime` interface hides browser vs cloud emulator. |
| D5 | **Modular monolith.** One API service (Node/Fastify) + one worker pool + Postgres + Redis queue + S3-compatible storage + sandbox jobs (Modal or Fly Machines). | No microservices; sandbox provider behind a `Sandbox` interface. |
| D6 | **Single-user first, CRDT-ready.** `ProjectDoc` uses stable IDs and atomic node records; persistence via REST + optimistic version. Yjs transport added in M3. | No multiplayer infra in M0–M2. |
| D7 | **Agent = bounded planner over tools.** Internal typed tool registry; MCP adapter deferred to M3. Mutations staged as patches; accepted by student. | Agent can be tested headlessly against fixtures. |
| D8 | **Open-core split.** `breadbox-core` (AGPL-3.0): schema, catalog, verifiers, sim, editor, self-host server. `breadbox-cloud` (proprietary): hosted compile/CAD fleet, AI agent service, price/stock feed, classroom features, SSO. Communication over public API with license key. | Two repos (or one monorepo with `core/` + `cloud/` license boundaries — see §3). |
| D9 | **India-first defaults.** INR catalog, Robocraze/Zbotic deep links, `ap-south-1` region, Chromebook perf budgets. | Test devices: mid-range Windows laptop + 4 GB Chromebook + Chrome. |
| D10 | **No WebGPU requirement.** Three.js WebGL2 is the baseline; WebGPURenderer only behind a flag. | Works on school Chromebooks. |

---

## 3. Repository and package layout

**Recommendation:** one monorepo during build (fast iteration, shared types), with a hard license boundary enforced by directory + CI check; split `cloud/` into its own repo before first external contributor if needed.

```
breadbox/
  apps/
    web/                  # Next.js app (editor, gallery, auth, classroom pages)   [AGPL]
    api/                  # Fastify API (core endpoints)                           [AGPL]
    worker/               # Job worker: compile, CAD, sourcing sync                 [AGPL]
  cloud/                  # PROPRIETARY (separate license header; no AGPL imports)
    agent-service/        # Orchestrator, model router, prompt/version config
    qemu-service/         # ESP32 QEMU sandbox adapter (may adapt AGPL upstream)
    classroom/            # Teacher dashboard, assignments, SSO (M3)
  packages/
    schema/               # Zod schemas: ProjectDoc, ComponentPackage, Diagnostic, ToolIO  [AGPL]
    catalog/              # parts/*.json + models/*.glb + fixtures/*                    [CC-BY-4.0 data]
    verifiers/            # netlist + ERC + power + collision + DFM rules              [AGPL]
    sim/                  # worker runtime, avr8js devices, protocol types             [AGPL]
    tool-registry/        # Typed tools shared by UI and agent (core tools)            [AGPL]
    ui/                   # Shared React components/design tokens                      [AGPL]
    firmware-templates/   # Example sketches + test fixtures                           [MIT/CC0]
  bench/                  # Planted-fault suite + runner (public, like omninvent)       [CC-BY-4.0]
  docs/                   # design-argument.md, implementation-plan.md, ADRs
  infra/                  # docker-compose (dev), Dockerfiles, deploy configs
```

**License headers:** every file carries an SPDX tag (`AGPL-3.0-only`, `LicenseRef-Breadbox-Proprietary`, `CC-BY-4.0`). CI fails if `core` code imports from `cloud/` or if `cloud/` imports AGPL packages directly (cloud talks to core over HTTP/queue only).

**Local dev:** `docker compose up` → Postgres, Redis, MinIO, API, worker, web, a compile-runner container (arduino-cli + prebuilt AVR core + pinned libraries), optional CAD container (build123d). Seed script loads catalog v0 + 5 fixture projects.

---

## 4. Data contracts (write these first — week 1)

### 4.1 `ProjectDoc` v0 (`packages/schema/src/project.ts`)

```ts
type Vec3 = [number, number, number];
type Quat = [number, number, number, number];
type PinRef = { componentId: string; pinId: string };

interface ProjectDoc {
  schemaVersion: "0.1";
  id: string;
  meta: { name: string; description?: string; ownerId: string; createdAt: string; updatedAt: string; rev: number };
  catalogVersion: string;
  components: Record<string, {
    id: string; partId: string; label?: string;
    transform: { position: Vec3; rotation: Quat };
    locked?: boolean;                  // anchor lock
    config?: Record<string, unknown>;  // e.g., servo angle limits, motor wheel radius
  }>;
  mates: Record<string, {
    id: string; type: "fastened" | "revolute" | "slider";
    a: { componentId: string; frameId: string };
    b: { componentId: string; frameId: string };
  }>;
  nets: Record<string, {
    id: string; name?: string; kind: "signal" | "power" | "ground";
    connections: PinRef[];             // authoritative electrical connectivity
    locked?: boolean;
  }>;
  wires: Record<string, {
    id: string; netId: string; from: PinRef; to: PinRef; waypoints?: Vec3[]; color?: string;
  }>;                                  // visual/physical realization of net edges
  firmware: {
    board: string;                     // e.g., "arduino-uno-r3"
    framework: "arduino";
    files: Record<string, string>;     // path -> source
    entry: string;                     // "sketch.ino"
    libraries: string[];               // pinned names+versions resolved server-side
  };
  simulation?: {
    scenario?: "idle" | "wifi_burst" | "motor_start" | "motor_stall";
    environment?: "workbench" | "table";
  };
  build?: { plate?: boolean; enclosure?: { enabled: boolean; wallMm?: number; clearanceMm?: number } };
}
```

Invariants enforced by Zod + a `validateProjectDoc` function: every `PinRef` resolves to a catalog pin; every wire's endpoints are in its net; every mate frame exists; no duplicate net membership of the same pin (a pin belongs to at most one net, or all its same-net pins share a net).

### 4.2 `ComponentPackage` v0 (`packages/schema/src/component.ts`)

```ts
interface ComponentPackage {
  schemaVersion: "0.1";
  id: string;                          // canonical slug: "arduino-uno-r3"
  name: string; category: "board" | "sensor" | "actuator" | "display" | "driver" | "power" | "passive" | "mechanical";
  mechanical: {
    model: string;                     // "model.glb" (relative)
    bbox: Vec3; massGrams?: number;
    frames: Array<{ id: string; type: "mount" | "shaft" | "socket"; position: Vec3; rotation: Quat }>;
  };
  electrical: {
    pins: Array<{
      id: string;                      // "D13", "5V", "GND1", "SDA"
      aliases?: string[];
      position: Vec3; normal: Vec3;    // for 3D wire endpoints
      role: "power" | "ground" | "gpio" | "adc" | "pwm" | "i2c_sda" | "i2c_scl" | "spi" | "uart_tx" | "uart_rx" | "analog_out";
      direction: "in" | "out" | "io" | "power";
      voltageDomain: 3.3 | 5 | 12 | 0;
      fiveVoltTolerant?: boolean;
      maxCurrentMa?: number;
      capabilities?: string[];         // ["digital","pwm","adc","interrupt"]
      reservedReason?: string;         // "UART0 — used by USB serial"
    }>;
    boardRules?: BoardRules;           // only on boards; see §5.3
  };
  behavioral?: { kind: DeviceKind; params: Record<string, number | string | boolean> };
  sourcing: {
    mpn?: string; datasheetUrl?: string;
    offers: Array<{ vendor: "robocraze" | "zbotic" | "digikey" | "other"; sku: string; url: string; priceMinor: number; currency: "INR" | "USD"; inStock?: boolean; checkedAt: string }>;
    kitTags?: string[];
  };
  education?: { summary: string; commonMistakes?: string[] };
}
```

### 4.3 `Diagnostic` v0 (`packages/schema/src/diagnostic.ts`)

```ts
interface Diagnostic {
  code: string;                        // "ERC_MISSING_GROUND", "PWR_BROWNOUT_RISK", "DFM_WALL_TOO_THIN", "FW_COMPILE_ERROR", ...
  severity: "error" | "warning" | "info";
  title: string;
  message: string;                     // student-facing, one sentence
  why?: string;                        // Explain mode: the engineering principle
  anchors: Array<{ componentId?: string; pinId?: string; netId?: string; wireId?: string; position?: Vec3 }>;
  fix?: { kind: "deterministic" | "agent" | "manual"; label: string; patch?: JsonPatch };
  data?: Record<string, unknown>;      // numbers for UI/agent (e.g., { sagV: 2.1, thresholdV: 2.43 })
}
```

### 4.4 Tool registry v0 (`packages/tool-registry`)

Every tool: `{ name, description, inputSchema (Zod), mutates: boolean, handler(ctx, input) }`. Tools return `{ ok, data?, diagnostics?, stagedPatch? }`.

| Domain | Tools (v0 / M1 / M2) |
|---|---|
| Scene | `get_scene_summary`, `list_catalog`, `get_component_spec`, `place_component`, `move_component`, `remove_component`, `connect_pins`, `remove_wire`, `check_collisions` |
| Electrical | `get_netlist`, `validate_board_pins`, `run_erc`, `simulate_power_budget` (M2), `query_datasheet` (v0: catalog education notes; RAG later) |
| Firmware/sim | `read_firmware`, `write_firmware`, `compile_firmware`, `start_sim`, `stop_sim`, `read_serial`, `get_display_framebuffer`, `inject_input`, `get_sim_state`, `assert_behavior` |
| CAD/DFM (M2) | `generate_part`, `measure_part`, `run_dfm`, `export_stl`, `render_preview` |
| Sourcing (M2) | `get_bom`, `price_bom`, `find_alternates` |

UI calls the same handlers locally where possible (scene ops) or via API (compile, agent); the agent runs server-side on a staged copy of the doc.

---

## 5. Subsystem plans

### 5.1 Catalog v0 — 30 parts, 5 projects (owner: whole team, curator: D)

**Boards (2):** Arduino Uno R3, Arduino Nano (ATmega328P) — same pin model, different GLB/frames.
**Actuators (6):** SG90 micro servo, TT yellow gear motor (with wheel), L298N module, TB6612FNG module, 5V relay module, piezo buzzer.
**Sensors (7):** HC-SR04 ultrasonic, TCRT5000 IR line sensor (or 2-channel module), DHT11, DHT22, soil-moisture probe + comparator module, LDR module, push button.
**Displays/indicators (5):** 0.96" SSD1306 I2C OLED, 16x2 I2C LCD, 5 mm LED (with resistor note), RGB LED, WS2812B 1-LED/ring.
**Power/mechanical (6):** 9V PP3 battery + clip, 2S 18650 holder + cells (with protection), 4xAA pack, breadboard mini, jumper wires, caster wheel / chassis plate.
**Passives (4):** 220Ω/1kΩ resistors (as wire accessories), 470µF/1000µF capacitor, toggle switch, USB cable.

**Part definition of done:** `component.json` passes schema; GLB loads and bbox matches physical dims (±1 mm); pin positions visually correct; behavioral params sourced (datasheet/vendor page) and cited in PR; sourcing offers for ≥1 Indian vendor (Robocraze or Zbotic) + URL; at least one ERC fixture using the part.

**Authoring pipeline:** script `pnpm catalog:new <slug>` scaffolds JSON; `pnpm catalog:validate` runs schema + GLB checks + fixtures; catalog version bumped per release; UI pins catalog version per project.

**Canonical projects (firmware + fixture + expected diagnostics):**

| Project | Core parts | Teaches / checks |
|---|---|---|
| 1. Line-following robot | Uno/Nano, 2× TT motor + wheels, L298N or TB6612, 2× IR sensor, 4×AA or 2S pack, caster | motor driver wiring, common ground, PWM, sensor calibration, power budget |
| 2. Obstacle-avoiding rover | Uno/Nano, 2× TT motor, driver, HC-SR04, SG90 (scan), battery | servo PWM, ultrasonic timing, shared rails |
| 3. Weather station | Uno/Nano, DHT22, SSD1306 OLED, buzzer | I2C bus, single-wire sensor, display framebuffer assertions |
| 4. Smart plant waterer | Uno/Nano, soil moisture sensor, relay + mini pump (or LED stand-in), LCD/OLED | analog sensing, relay driver rules, threshold logic |
| 5. Smart dustbin / access lock | Uno/Nano, HC-SR04 or RFID, SG90, buzzer, OLED | state machine, actuator power, event assertions |

*(RFID RC522 adds SPI complexity — optional swap if part sourcing is slow; smart dustbin is the simpler default.)*

### 5.2 Netlist + verifiers (T0) — `packages/verifiers`

- **Netlist extractor:** `ProjectDoc → { nodes: pins/components, edges: nets, powerTree, buses }`. Pure, memoized.
- **Rule interface:** `(ctx: {doc, netlist, catalog, boardRules}) => Diagnostic[]`. Rules are registered in a manifest with code, severity, and fixture tests.
- **ERC v0 rule list (AVR):**
  1. `ERC_UNKNOWN_PIN` / `ERC_DUPLICATE_PIN_NET` (structural)
  2. `ERC_PIN_DIRECTION_CONFLICT` (two outputs driving same net)
  3. `ERC_MISSING_GROUND` (any external component/board power domain not sharing ground with MCU)
  4. `ERC_GPIO_OVERLOAD` (load > pin max current, e.g., motor/pump/relay coil directly on GPIO → require driver)
  5. `ERC_POWER_PIN_MISUSE` (component powered from wrong rail; 3.3V load on 5V; VIN range check; 5V-pin backfeed warning)
  6. `ERC_UART_CONFLICT` (D0/D1 used while `Serial` used in firmware)
  7. `ERC_ANALOG_REQUIRES_ADC` (analog sensor wired to non-ADC pin)
  8. `ERC_PWM_CAPABILITY` (servo/motor PWM on non-PWM pin — warning where Servo lib allows any pin; note Uno Servo lib disables PWM on D9/D10)
  9. `ERC_I2C_BUS` (SDA/SCL on A4/A5, address collision detection from behavioral params)
  10. `ERC_NO_DRIVER` (motor/pump without driver component)
  11. `ERC_POWER_SOURCE_MISSING` (no power source for a rail)
  12. `ERC_CAP_MISSING` (bulk cap recommended near motor supply/board when motors present — warning)
  13. `ERC_UNCONNECTED_PIN` (info/warning for required pins like VCC/GND left floating)
  14. `MECH_COLLISION` (3D bbox/OBB overlap between components not mated)
  15. `MECH_UNMATED` (info: component floating on workbench)
- **Compile diagnostics:** parse `arduino-cli` stderr into `FW_COMPILE_ERROR` diagnostics with file/line (anchored to firmware editor).
- **Test harness:** `bench/` holds fixtures: `{ id, project, seededFault?: string, expected: { codes: string[], anchors?: ... } }`. Bench v0 = 40 cases (20 ERC faults, 10 clean controls, 5 compile, 5 mechanical). Runner prints catch-rate and false-positive-rate; CI gate.

### 5.3 Board rules (AVR Uno/Nano) — data, not code

```json
{
  "boardId": "arduino-uno-r3",
  "mcu": "ATmega328P", "logicVoltage": 5, "brownoutV": 2.7,
  "digitalPins": ["D0"..."D13"], "pwmPins": ["D3","D5","D6","D9","D10","D11"],
  "analogPins": ["A0"..."A5"], "i2c": {"sda":"A4","scl":"A5"}, "spi": {"mosi":"D11","miso":"D12","sck":"D13","ss":"D10"},
  "uart": {"tx":"D1","rx":"D0"}, "interruptPins": ["D2","D3"],
  "pinCurrentRecommendedMa": 20, "pinCurrentAbsoluteMa": 40, "chipTotalMa": 200,
  "rails": [
    {"id":"5V","source":"usb_or_vin_regulator","maxMa": 500, "note":"USB ~500mA; VIN regulator thermal-limited"},
    {"id":"3V3","source":"ftdi","maxMa": 50},
    {"id":"VIN","minV": 7, "maxV": 12}
  ]
}
```

Nano differences (A6/A7 analog-only, VIN/USB notes) captured in its own record. ESP32 rules come in M2.

### 5.4 Firmware compile service (`apps/worker` + compile container)

- **API:** `POST /compile` `{ board, framework, files, libraries }` → `{ success, hexBase64?, sizeBytes?, diagnostics[], cached }`.
- **Container:** Debian slim + `arduino-cli` pinned + `arduino:avr` core preinstalled + pinned libs (`Servo`, `Wire`, `Adafruit GFX Library`, `Adafruit SSD1306`, `LiquidCrystal I2C`, `DHT sensor library`). Precompile core to warm cache; use ccache-like content hash cache (`sha256(board+fqbn+libs+files)`) stored in Redis/S3.
- **AVR first:** `--fqbn arduino:avr:uno` / `arduino:avr:nano` (with `cpu=atmega328old` option noted). Target warm compile ≤5 s, cold ≤20 s.
- **Errors:** return raw stderr (capped) + parsed diagnostics (file, line, message). Never let the agent see megabytes of logs.
- **M2:** ESP32 toolchain image (`arduino-esp32` pinned / ESP-IDF if needed); warm compile target ≤25 s.
- **Security:** untrusted code is compiled only inside a sandboxed, network-disabled container with CPU/memory/time limits and ephemeral filesystem; no execution of student binaries on the compile host (emulation runs elsewhere/in worker sandbox).

### 5.5 Simulation runtime T1 (`packages/sim`)

**Worker protocol (main ↔ sim worker):**

```ts
type ToWorker =
  | { type: "init"; board: string; firmwareHex: string; wiring: WiringMap; catalogVersion: string }
  | { type: "run" } | { type: "pause" } | { type: "reset" }
  | { type: "setSpeed"; factor: number }                    // 0.25..4
  | { type: "input"; componentId: string; pinId: string; value: number }   // button, analog
  | { type: "serialInput"; text: string };

type FromWorker =
  | { type: "ready" } | { type: "serial"; text: string }
  | { type: "pins"; values: Record<string, number>; tMs: number }          // throttled ~30 Hz
  | { type: "display"; componentId: string; width: number; height: number; pixels: Uint8Array } // on change, throttled
  | { type: "actuators"; tMs: number; servo?: Record<string, number>; motor?: Record<string, number>; led?: Record<string, number> }
  | { type: "diagnostic"; diagnostic: Diagnostic };
```

**WiringMap** (computed from netlist): for each catalog pin → `{ kind: "gpio", mcuPin: "PB5" } | { kind: "power", rail: "5V" } | { kind: "ground" } | { kind: "bus", bus: "i2c", sda, scl } | { kind: "unconnected" }`.

**avr8js integration:** instantiate `CPU`, `AVRTimer`(s), `AVRUSART`(serial→console), `AVRPort`(GPIO), `AVRADC`/mux, `AVRTWI` (I2C), `AVRSPI`. Map Arduino pin numbers to AVR port bits via the board record. Run loop: execute `cyclesPerSlice` (e.g., 16 ms × 16 MHz) per `setInterval`/rAF-driven tick with catch-up cap; allow faster-than-real-time for tests (`assert_behavior` runs headless unthrottled with virtual time).

**Device models (v0 = 8, M2 adds 4):**
- v0: LED (digital/PWM → brightness), push button (active-low input), buzzer (tone → UI), SSD1306 OLED (I2C state machine → 128×64 framebuffer), HC-SR04 (trigger pulse → echo pulse timing), SG90 servo (PWM pulse width → angle), TT DC motor via L298N/TB6612 (direction + PWM → speed estimate + stall current), analog sensor (LDR/soil moisture → voltage).
- M2: DHT11/DHT22 (single-wire timing), 16×2 I2C LCD (HD44780 over PCF8574), relay (coil current + contact), WS2812B (optional).
- Each model: `{ id, kind, attach(bus/pins), onPinChange, tick(us), state(), currentDrawMa() }`. Pure TS; unit-tested against scripted pin traces (golden tests).

**3D animation (T1):** main thread consumes `pins`/`actuators` messages and animates: LED emissive, OLED canvas texture, servo horn rotation, wheel spin proportional to PWM, buzzer pulse, ultrasonic range cone. No physics engine in M1.

**Firmware test assertions (`assert_behavior`):** headless run of a scripted scenario: `[{ atMs: 500, setInput: {...} }, ...]` + expectations `[{ byMs: 2000, serialContains: "..." }, { byMs: 1000, displayShowsText: "Temp" }, { byMs: 3000, actuator: { servoAngleNear: 90 } }]`. Used by agent and bench.

### 5.6 ESP32 via cloud QEMU (M2, timeboxed spike weeks 9–10)

- **Interface:** `McuRuntime` on server: `createSession(hex) → wsUrl`; browser opens WebSocket to worker; same worker message protocol as client sim, bridged to QEMU UART + virtual peripherals.
- **Build:** adopt lcgamboa QEMU fork (as Velxio does) inside an AGPL-compatible service; wire GPIO/I2C/SPI/ADC to device models via a bridge process; virtual Wi-Fi optional (SLIRP) — not required for M2 pilot.
- **Risk:** peripheral bridge is nontrivial. **Timebox:** 2 weeks spike (weeks 9–10) with a go/no-go at end of week 10. **Fallback:** ship M2 with RP2040 in-browser (rp2040js) + power + CAD + sourcing, move ESP32 to M3. Pilot #2 projects can run on AVR/RP2040 in the fallback.
- **Cost control:** session cap (e.g., 5 min), idle kill, single sandbox region (`ap-south-1`), warm snapshot if provider supports it.

### 5.7 Power-rail solver T2 (M2) — `packages/verifiers/power`

- **Model:** build a tree from power nets: sources (USB 5V, VIN supply, battery packs: `Voc`, `Rint`, `maxDischargeA`) → regulators/boards (dropout, `Imax`, thermal proxy) → drivers (L298N fixed drop ~1.8–2.5 V or TB6612 `I·Rds(on)` ~0.2–0.5 V) → loads (MCU typical + burst, sensors, displays, motors: `R_a`, `kt`, `ke`, gear ratio, stall current, start current ≈ stall, no-load current).
- **Scenarios:** `idle`, `motor_start`, `motor_stall`, `wifi_burst` (ESP32). Solve DC operating point by fixed-point iteration (20 iterations max): `V = Voc − I_total·Rint`; regulator pass/dropout; driver drop; load current recomputed from `V` where relevant. Report per-rail voltage, current, margin, and threshold (e.g., MCU brownout).
- **Rules:** `PWR_BROWNOUT_RISK`, `PWR_REGULATOR_OVERLOAD`, `PWR_MOTOR_STALL_SAG`, `PWR_CAP_TOO_SMALL` (energy/ripple heuristic), `PWR_VIN_RANGE`, `PWR_BATTERY_DISCHARGE_RATE`.
- **One-click fixes (deterministic patches):** swap 9V PP3 → 2S 18650 pack; L298N → TB6612FNG (re-pin + BOM update + wire reroute hints); add 470–1000 µF bulk cap on MCU rail; warn on USB-only power for motors. Each fix = `JsonPatch` + expected diagnostics resolved (tested in fixtures).
- **Explicitly not ngspice in M2**; transient solver stays M3.

### 5.8 CAD/DFM service (M2) — `cloud/` or `apps/worker` + Python container

- **Container:** Python + pinned `build123d` minor + `trimesh`/`numpy` for DFM; version-pinned API reference text stored in `packages/catalog/cad-api-ref.md` for the agent prompt.
- **Generators v0 (deterministic templates, not free-form AI CAD):**
  1. **Chassis/mounting plate:** plate sized to scene bbox with mounting holes generated from component `mount` frames + standoff heights; wheel cutouts for TT motors; caster hole.
  2. **Enclosure box:** rectangular box + lid (screw bosses) sized to board+battery bbox with configurable wall thickness (default 2.4 mm = 6×0.4 nozzle) and USB/port cutouts; clearances 0.3 mm.
- **DFM checks:** watertight manifold + positive volume; wall thickness via inward raycast (<0.8 mm error); overhang >45° warning; bridge span >10 mm warning; clearance/interference vs component bboxes; hole diameter sanity for M3 screws/heat-set inserts.
- **Outputs:** STL + STEP in object storage, preview rendered in Three.js client, DFM diagnostics anchored to the part.
- **Agent CAD tool** (`generate_part`) uses the same templates with validated parameters; free-form build123d scripts are M3 (pinned version + execute/measure loop).

### 5.9 3D editor (M1) — `apps/web`

- **Routes:** `/` gallery/templates; `/p/[id]` workbench; `/share/[token]` read-only view (M2); `/login`.
- **Workbench layout:** top bar (project name, save state, Run/Pause/Reset, flash, share); left catalog drawer (search, categories, kit filter); center 3D canvas; right panel tabs (Properties, Diagnostics, BOM, Guide); bottom drawer (Firmware editor / Serial monitor / Scope).
- **Canvas:** R3F `<Canvas>`; workbench plane (grid, snap 5 mm); OrbitControls; `<TransformControls>` on selection; catalog drag → raycast drop with valid-surface highlight; mate snapping (component frames, magnet distance 10 mm, show ghost); selection outlines; diagnostics as pulsing markers anchored at 3D positions with click → panel.
- **Wires:** click pin A → click pin B → creates/extends net + wire; route via centripetal `CatmullRomCurve3` through optional waypoints (default arc above workbench); `TubeGeometry` (radius 0.8 mm, 32–64 segments), colors from net kind (red 5V, black GND, per-signal palette); recompute only dirty wires per frame. Pin hover shows pin id + role tooltip.
- **Firmware tab:** Monaco with `.ino` files; library autocomplete optional; compile button shows diagnostics inline.
- **Performance budgets:** 60 fps with 30 components + 100 wires on integrated GPU; ≤2 s initial load of catalog thumbnails (lazy GLB load); worker sim does not block main thread; no WebGPU requirement.
- **Undo/redo:** command stack over doc patches (shared with agent staging). Save: debounced `PATCH /projects/:id` with `rev` optimistic concurrency; autosave indicator.

### 5.10 Agent harness (M1 v1) — `cloud/agent-service`

**State machine per request:**
```
receive(prompt, projectId, rev, anchors, autonomy)
  → snapshot ProjectDoc (server copy) + lock constraints
  → loop (≤ maxTurns, default 20; per-tool retry ≤ 3):
       LLM(messages, tools, modelTier) → tool calls
       apply mutations to STAGED doc (not live)
       run deterministic verifiers (ERC, compile if firmware changed, sim assertions if requested)
       feed compact diagnostics JSON back to LLM
       stop when: no tool calls / all required checks pass / budget exhausted
  → emit Proposal { proposalId, stagedDoc, patch, diffSummary, verifierReport, transcriptSummary, explainNotes }
  → UI ghost-diff overlay: Accept / Reject / Ask to change
  → Accept: apply patch to live doc if rev unchanged; else 409 re-stage
```

- **Tools:** registry from §4.4 (server-side handlers over the staged doc + sandbox compile/sim calls). Scene/electrical tools are pure functions shared with the editor (imported from core packages via a published core API/package — cloud is allowed to *use* core packages? For AGPL boundary, `cloud/agent-service` importing AGPL core packages would make it a derivative. **Resolution:** cloud calls the core tool API over HTTP/queue (core service executes tools against the staged doc), so cloud stays a pure orchestrator/LLM client. Document this in ADR-008.)
- **Anchors:** locked components/nets/pins/board family are rejected in tool handlers with a diagnostic (`AGENT_LOCKED_ANCHOR`) that the agent must respect.
- **Staging diff:** `diff` computed as JSON Patch + semantic summary (`added component SG90 @ [x,y,z]`, `connected D9→servo.signal`, `changed firmware`). Ghost-diff UI: highlighted translucent meshes for added/moved parts, dashed glowing wires for new wires, diff card with verifier badges, equal-weight Accept/Reject buttons.
- **Autonomy levels:** `fix` (single diagnostic), `subsystem` (e.g., "wire the OLED"), `project` (from-scratch build from template parts), with per-level tool allowlists and turn caps.
- **Models:** config-driven tiers (`fast`, `mid`, `frontier`); default fast/mid; escalate after 2 identical failures; prompt caching for system + schema + tool docs + board rules; temperature low. No model IDs in code.
- **Prompts:** system prompt generated from schema + tool registry + verifier codes + board rules + catalog summaries on demand; few-shot examples for 3 canonical tasks; strict "never invent pins/parts — query catalog" rule; "call verifiers before finishing".
- **Evals (`bench/agent/`):** 10 prompts (5 projects × from-scratch, plus 5 targeted fixes) run headlessly; pass = all verifiers pass + sim assertions pass + no locked-anchor violations; track success, turns, tokens, wall time, cost.
- **Token/cost controls:** per-user daily quota, per-task caps, retry caps, max output tokens, transcript truncation; usage events logged.

### 5.11 Sourcing & BOM (M2)

- **Curated offers** in catalog (INR prices snapshot, vendor, SKU, URL). Sync job (daily, off-peak, rate-limited, caching 24h, ToS-reviewed): Robocraze (Shopify `/products.json` paging) and Zbotic (WooCommerce Store API `/wp-json/wc/store/v1/products`) → match by SKU/MPN/name via manual mapping table `catalog/sourcing/mappings.json` → update offers + `checkedAt`. Manual override wins; never block BOM on sync.
- **BOM view:** grouped by vendor; quantity (incl. spares like jumpers), unit/line total in INR; "Buy at Robocraze" deep links (affiliate tags when available) + CSV export; alternates list (same form/fit from catalog).
- **Out-of-stock:** show alternates; deterministic fix can swap part if pins compatible (same pin record) → updates wiring automatically via pin-id mapping.

### 5.12 Flashing (M1 AVR, M2 ESP32)

- **AVR:** WebSerial (Chrome/Edge desktop) → STK500v1/Optiboot upload at 115200 (Uno) using a vetted library or ~300-line TS implementation; board reset via DTR toggle; verify signature + write + read-back verify; show progress/errors in student language. Fallback: download `.hex` + `npx breadbox-cli flash --board uno --port /dev/ttyUSB0` instructions + Arduino IDE instructions.
- **ESP32 (M2):** `esptool-js` over WebSerial (921600 baud; C3/S3 native USB-JTAG notes); fallback CLI.
- **Unsupported browsers (Safari/iOS):** clear message + download firmware + CLI path. No silent failure.
- **Firmware artifact** is exactly the hex/bin produced by the compile service and simulated in T1 — same bytes.

### 5.13 Backend, infra, security

- **API endpoints (v0):**
  - `POST /auth/*` (email magic link or OAuth; Better-Auth), `GET /me`
  - `GET /catalog?version=`, `GET /catalog/parts/:id`
  - `GET/POST /projects`, `GET/PATCH/DELETE /projects/:id` (rev-checked)
  - `POST /compile` → job or sync (AVR sync fast path), `GET /jobs/:id`
  - `POST /sim/esp32/session` → `{ wsUrl, token }` (M2)
  - `POST /cad/*`, `POST /sourcing/bom`
  - `POST /agent/sessions` (SSE stream of steps), `POST /agent/proposals/:id/accept|reject`
  - `GET /share/:token` (read-only snapshot)
- **DB tables:** `users`, `projects`, `project_revisions`, `catalog_versions`, `catalog_parts`, `catalog_offers`, `jobs`, `compile_cache`, `agent_sessions`, `agent_proposals`, `usage_events`, `artifacts`.
- **Infra:** single region `ap-south-1`; API + web on a container host (Fly/Render/Railway); Postgres (Neon/RDS); Redis (Upstash/Elasticache); object storage (R2/S3); sandbox jobs via Modal (compile/CAD/QEMU) with per-job limits; GitHub Actions CI (lint, typecheck, unit, bench, Playwright, build).
- **Security:** compile/QEMU sandboxes: no network egress (except QEMU virtual net if enabled), non-root, CPU/mem/time caps, ephemeral FS; rate limits per user/IP; Zod validation at all boundaries; secrets only in server env; student data minimal (email + display name), COPPA/DPDP-aware consent for minors via school; audit log for agent actions.
- **Observability:** Sentry (errors), PostHog (funnel events: project_created, sim_started, compile_ok, agent_proposal_accepted, flash_ok), structured logs with projectId/jobId; usage events for cost per student.

---

## 6. Two-week sprint schedule (16 weeks)

| Wk | Focus | Deliverables | Exit check |
|---|---|---|---|
| 1 | Foundations | Repo + CI + docker compose; `schema` v0 (ProjectDoc, ComponentPackage, Diagnostic); catalog scaffolding + 5 parts; UX wireframes (workbench, diff card); deploy skeleton (web+api+db) | `pnpm validate` runs; a fixture ProjectDoc loads; hello-world deployed |
| 2 | **M0 gate** | Catalog 30 parts + GLBs + fixtures; netlist extractor; ERC rules 1–10; bench v0 (40 cases); projects API + auth; compile container skeleton | Bench: catch ≥90% of ERC cases, 0 false positives on clean controls; all 5 project fixtures validate |
| 3 | Editor shell + compile | Workbench route, catalog drawer, drag/drop, gizmo, selection, properties, undo/redo; `POST /compile` AVR; avr8js worker running blink with LED model | Drag Uno + LED, wire D13→LED, compile blink, see LED blink in 3D |
| 4 | Wiring + netlist | Pin-to-pin wiring with tube routing; nets derived; delete/undo; ERC diagnostics panel + 3D markers; serial monitor; run/pause/reset | Wire line-follower fixture manually; ERC catches swapped/missing ground; serial prints |
| 5 | Devices + firmware UX | 8 device models (button, buzzer, SSD1306, HC-SR04, servo, motor, analog sensor, LED); Monaco firmware tab; BOM tab + CSV; guide checklist | Weather-station fixture simulates: OLED text assertion + buzzer; line-follower motors spin |
| 6 | Agent v1 + flashing | Tool registry (scene/electrical/firmware-sim); agent orchestrator (staged doc, verifier loop, retries, budgets); ghost-diff UI + accept/reject + anchors; AVR WebSerial flash | Prompt "build a line follower from these parts" produces accepted proposal passing ERC+compile+sim |
| 7 | Integration + polish | Build vs Explain v0; perf pass (60 fps budget); error states; Playwright E2E for golden path; catalog 5-project fixtures complete; sourcing deep-link CSV | Golden-path Playwright passes on laptop + Chromebook; agent evals ≥60% |
| 8 | **M1 gate + pilot #1** | Bugfix; pilot with 5–10 students (2 projects, physical Uno kits); metrics capture; retro + scope adjustment | ≥80% finish in ≤30 min; ≥85% ERC bench; decide M2 carry-overs |
| 9 | Power solver + ESP32 spike | T2 solver (scenarios, rules, fixes); ESP32 compile image + QEMU spike start; CAD container + build123d pinned + plate generator | 9V PP3 + L298N rover fixture flagged with brownout; plate STL passes manifold check |
| 10 | **ESP32 go/no-go + CAD** | ESP32 QEMU session behind `McuRuntime` (or fallback RP2040 plan); enclosure generator + DFM checks; STL export + 3D preview | Go: ESP32 blink + OLED over WS sim; No-go: RP2040 blink in-browser + ESP32→M3 |
| 11 | Sourcing + fixes | Robocraze/Zbotic sync + mapping table + BOM INR deep links; one-click power fixes (battery/driver/cap) updating BOM + wiring hints; DFM diagnostics in UI | Rover fixture: one-click fix → new BOM + zero power diagnostics; real prices show |
| 12 | M2 integration | ESP32/RP2040 end-to-end (compile→sim→flash); enclosure + BOM + guide flow; share link read-only; limits/quotas; telemetry; agent tools for power/CAD/sourcing | Full ESP32 weather-station flow; full rover brownout flow; agent evals ≥70% |
| 13 | Hardening | Error handling, sandbox limits, cost metering, perf on Chromebook, accessibility basics, copy pass, backup/restore | No P0 bugs open; cost/active student measured; Playwright full suite green |
| 14 | Pilot prep | Order physical kits (Robocraze/Zbotic) for 2 projects; teacher guide; onboarding doc; pilot #2 scripts/surveys; freeze catalog v1.0 | Kits shipped; pilot plan signed with partner school/college |
| 15 | **Pilot #2 (physical)** | 10–20 students build 2 kits using Breadbox end-to-end; collect sim-vs-real + time + failure data; hotfix blockers | Two physical kits match simulation; ≥70% students complete with ≤1 mentor intervention |
| 16 | **M2 gate + M3 plan** | Fix top issues; bench v1 run; docs/demo; retro; write M3 plan (coupled sim, multiplayer/classroom, HIL, MCP) | All M2 exit criteria met or explicitly deferred with reasons |

**Total:** 16 weeks. M1 gate at week 8; ESP32 go/no-go at week 10; M2 gate at week 16.

---

## 7. Quality gates and benchmarks

1. **Verifier bench (`bench/`):** v0 40 cases → v1 120 cases by week 12 (ERC 50, power 25, mechanical/DFM 20, compile 10, firmware-behavior 15; ~25% clean controls). CI runs on every PR to `verifiers`/`catalog`; release gate: fault catch ≥85%, false positives ≤5%.
2. **Golden sims:** each device model + each canonical project has a scripted assertion test (`assert_behavior`) running unthrottled in Node (avr8js is JS) — no browser needed in CI.
3. **Agent evals:** 10 canonical prompts; run weekly and on prompt/tool changes; gate ≥70% pass by week 12.
4. **E2E (Playwright):** golden path (drag→wire→compile→sim→BOM→flash mocked), agent proposal accept, power fix, enclosure export.
5. **Sim-vs-real bench protocol:** for each pilot kit, record: LED/OLED behavior, motor direction/speed at fixed PWM, servo angle, and (M2) battery sag under stall (multimeter/USB power meter). Compare to sim predictions; log deviations; adjust conservative margins.
6. **Performance budgets:** golden-path Playwright on Chromebook-class device; 60 fps target with 30 parts/100 wires; compile warm AVR ≤5 s; page interactive ≤3 s on broadband; agent first token ≤2 s (streaming).
7. **Cost metering:** per-student monthly infra + tokens dashboard from week 6; alert if projected > target.

---

## 8. Cut-triggers (decide by date, no debate later)

| When | Trigger | Action |
|---|---|---|
| End week 6 | 3D wiring + sim not stable for 2 projects | Ship M1 with derived 2D schematic wiring view as primary; keep 3D placement/animation. |
| End week 8 | Agent pass <50% on evals | Restrict agent to `fix` + `subsystem` autonomy; move from-scratch build to template-assist; revisit M3. |
| End week 10 | ESP32 QEMU spike fails or >2 weeks over | Ship M2 with RP2040 in-browser + AVR; ESP32 to M3. |
| End week 11 | CAD enclosure generator unstable | Ship chassis/mounting-plate generator only; enclosure as "experimental". |
| End week 11 | Sourcing sync blocked by ToS | Manual curated price snapshots + deep links + CSV; revisit partner API. |
| Any time | Scope adds a new subsystem | It goes to M3 backlog unless it replaces an existing M2 item. |

---

## 9. Team operating rules

- **Trunk-based:** short-lived branches, PR review by one other builder, CI required.
- **ADRs:** every architectural deviation gets `docs/adr/NNN-title.md`; D1–D10 above are ADR-001…010.
- **Fixtures first:** bug reports and features start as a fixture/bench case where possible.
- **Weekly:** Monday planning (30 min), Friday demo + metric review (45 min) against milestone exit criteria.
- **Catalog rotation:** each builder adds 2 parts/week until 30 (curator reviews datasheet citations).
- **Dogfooding:** from week 4, every team member builds one canonical project in Breadbox each week; log friction in `docs/friction-log.md`.

---

## 10. Pilot plan (India classroom wedge)

- **Recruit:** 1 partner school/college (CS/ECE dept or robotics club) + 1 maker lab; 10–20 students across pilot #1 (sim only, weeks 8) and pilot #2 (physical kits, weeks 14–16).
- **Kits:** 2 canonical projects (line follower; weather station or smart dustbin) sourced from Robocraze/Zbotic; budget target ₹1,500–₹3,000 per kit; include pre-soldered modules only (no bare SMD).
- **Pilot #1 (week 8):** students use Breadbox with their own/school Uno or sim-only; measure completion time, diagnostics encountered, agent acceptance/override behavior, comprehension quiz (Build vs Explain).
- **Pilot #2 (weeks 15–16):** physical kits; measure sim-vs-real mismatches, time-to-first-working, mentor interventions, NPS/feedback.
- **Pricing hypothesis to test:** free tier (browse/learn/sim AVR locally, limited compiles), classroom plan per student per year (INR, to be set after cost data), kit affiliate margin optional. Don't finalize pricing before pilot #2 data.

---

## 11. Week-1 checklist (start here)

- [ ] Create monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/*`, `cloud/`, `bench/`, `docs/adr`) with SPDX license headers and CI boundary check.
- [ ] Write ADRs 001–010 from §2 (one page each, copy decision + consequence).
- [ ] Implement `packages/schema` v0 (`ProjectDoc`, `ComponentPackage`, `Diagnostic`) with Zod + `validateProjectDoc`.
- [ ] Scaffold `packages/catalog` + `catalog:new` / `catalog:validate` scripts; author first 5 parts (Uno, Nano, LED, push button, 220Ω resistor-as-accessory) with GLBs and sourcing URLs.
- [ ] Implement netlist extractor + first 5 ERC rules + 8 bench fixtures; wire CI to run `pnpm bench`.
- [ ] Docker compose: Postgres, Redis, MinIO, API, web; deploy skeleton to staging (`ap-south-1`).
- [ ] UX wireframes for workbench + ghost-diff card; pick design tokens.
- [ ] Confirm pilot partner contact and 2 canonical kit BOMs; check Robocraze/Zbotic live prices and stock for all kit parts.

---

## 12. Open items to resolve during M1

- 3D-first vs template-gallery-first onboarding (recommendation: gallery → workbench; 2D schematic tab always available).
- Exact library set + versions in the compile container (pin in week 3; document in `packages/catalog/firmware-env.json`).
- Model routing config + monthly LLM budget cap (decide by week 6 with early usage data).
- Whether `cloud/` is a separate repo from day 1 or split before first external contributor (recommendation: split at M2 gate).
- Sandbox provider choice (Modal vs Fly Machines) — benchmark cold start + cost in week 3 with a 1-day spike.
