# Breadbox — Design Argument

**Status:** Working document, pre-implementation
**Date:** 18 December 2026
**Inputs:** *Architectural Blueprint for an Agentic, Hybrid Web Platform for 3D Robotics and IoT Design* (20 pp., supplied) + independent desk research (sources in §11)
**Purpose:** Argue for a specific product and system design — and against the alternatives — so that the implementation plan that follows is forced by reasoning rather than by taste.

---

## 1. Executive verdict

The blueprint is **directionally right on architecture and wrong on sequencing**. Its four core claims survive scrutiny; its scope and competitive framing do not.

**What survives (adopt):**

1. **Hybrid execution boundary.** Continuous interaction (rendering, emulation, circuit solving, physics) belongs in the browser; compilation, heavy CAD, sourcing, sync and LLM inference belong in the cloud. The cost argument is directionally correct even if the illustrative $1.03/student/month is unproven.
2. **Deterministic verification gates beat LLM reasoning.** The blueprint's own evidence holds up: even a frontier model misses ~12% of planted hardware faults, while a deterministic check stack catches ~84% at a 4% false-positive rate (omninvent Bench, Dec 2026). The agent must be wrapped in verifiers, not trusted.
3. **Permissive core.** The recommended foundations really are permissively licensed: avr8js (MIT), rp2040js (MIT), ngspice (BSD-3), esptool-js (Apache-2.0), Three.js (MIT), MuJoCo (Apache-2.0), Rapier (Apache-2.0), Yjs (MIT), build123d (Apache-2.0). Avoid copying AGPL/GPL cores (Velxio AGPL-3.0, OpenSCAD GPL-2.0) into the client.
4. **Human-in-the-loop staging.** Ghost diffs, anchor locks, autonomy budgets and Build/Explain modes are the right UX for students and the right safety rail for an agent.

**What must change (correct):**

1. **The "unambiguous structural opening" is narrower and closing fast.** As of December 2026, FloMotion ships an "Agentic Robotics Studio" with prompt-to-schematic electronics + simulation, parametric CAD, physics-based motion, PCB editor, firmware-in-simulation, a test bench, and a browser ESP32-S3 emulator (Rust/WASM with an Xtensa→WASM JIT, running Doom at 1.77× real time). Velxio ships 30+ boards, 150+ components, register-level ESP32 via QEMU, ngspice-WASM co-simulation and an agent that builds, compiles, runs and self-verifies circuits. Cirkit Designer, Schematik, Wokwi and Tinkercad cover the rest. Breadbox cannot win by being "the first to combine layers"; it must win with a **specific user, a specific handoff, and a data/verification asset competitors cannot copy quickly**.
2. **The blueprint's Phase 1–3 is a 30+ engineer-month program, not a student MVP.** Phase 1 alone bundles a 3D multiplayer editor, mate connectors, wire routing, a schema, two emulators, ERC, cloud compiler microVMs, WebSerial flashing and an agent harness. A small team that attempts all of it ships a shallow demo of everything. **Cut to a vertical slice that a real student can finish end-to-end.**
3. **The hardest problem is not 60 Hz tri-engine co-simulation — it is the component catalog + schema + verifier rules.** That "digital DNA" is the moat and the bottleneck (data curation, not code). It is under-resourced in the blueprint (one table row per layer). Design it first; make every other subsystem a consumer.
4. **Do not assume browser-native ESP32 at MVP.** Off-the-shelf browser emulation is mature for AVR and RP2040 (avr8js, rp2040js). For ESP32, Velxio still uses server-side QEMU and is only now validating browser-native emulators; esp32sim is a draft. Plan on AVR/RP2040 in-browser first and ESP32 via a cloud QEMU worker.
5. **Do not build full multiplayer, MCP-everything, or tight analog+physics coupling in v1.** Each is a second-order concern that can be designed-for without being built.

**Proposed design in one sentence:**

> **Breadbox is a verification-gated compiler for student IoT robots.** A single canonical project graph plus a curated component catalog ("digital DNA") feeds deterministic verifiers, a tiered browser simulation runtime, and cloud compile/CAD/agent services; the Figma-like 3D editor, the AI assistant, and the cloud workers are all clients of the same typed tool API. The student gets a *verified* package — buy list, wiring guide, printable parts, firmware, and a flash/debug loop — not just a pretty canvas.

**The wedge:** *verified design-to-build handoff for classroom IoT projects* (regional kits, assembly guidance, browser flashing, Explain mode) — not "3D robotics CAD for hobbyists" and not "AI schematic generator". Multiplayer, articulated-robot physics and custom PCBs are later layers on the same core.

---

## 2. What the blueprint gets right

| Claim | Evidence / assessment |
|---|---|
| Continuous simulation must run client-side for latency and unit economics | Server-streamed 3D sim is a network round-trip per interaction and continuous GPU/CPU cost. The comparison ($0.019 vs $1.88/student/month) is illustrative but the direction is not in doubt. Velxio and FloMotion both execute simulation in the browser. |
| Verification loops lift agent reliability | CADGenBench (June 2026): giving the same model execute/measure/render tools raised score 0.360→0.457 and solid validity 88%→100% (build123d-mcp). omninvent Bench v1.2 (Dec 2026): deterministic stack catches 134/160 planted faults, flags 2/53 sound designs; GPT-6.3 Astra catches 140/160, flags 4/53. |
| Exact B-rep (build123d/CadQuery/Replicad) over mesh CSG for CAD | build123d leads CADGenBench's verified top-10; OpenSCAD fails silently on internal geometry. Hybrid browser (Replicad/OCCT-WASM) + cloud (pinned build123d) is sound. |
| Permissive core stack | Confirmed: avr8js MIT, rp2040js MIT, ngspice BSD-3-Clause (audit bundled models/XSPICE submodules — some carry other licenses), esptool-js Apache-2.0, MuJoCo Apache-2.0, Rapier Apache-2.0, Three.js MIT, Yjs MIT, Replicad MIT (OCCT is LGPL-2.1 + exception — audit before bundling). arduino-cli is GPL-3.0 but runs as a separate server-side process; do not link or redistribute inside the client. |
| HITL staging over silent AI overwrites | Matches the direction of 2026 agentic-editor research and is essential for an educational product; also bounds agent damage. |
| Risk list (COOP/COEP, token runaway, API drift, sim-to-real) | All real. See §8 for additions and refinements. |

---

## 3. Reality check: independent research, December 2026

### 3.1 Who already ships what

| Platform | What it actually does today | Gap vs Breadbox thesis |
|---|---|---|
| **FloMotion** (flomotion.app) | "Agentic Robotics Studio": prompt→schematic electronics with static analysis + interactive simulation + KiCad export; parametric CAD; motion/physics in browser; agentic PCB (KiCad 10); firmware run in simulation; stress test bench; browser ESP32-S3 emulator (Rust/WASM + Xtensa→WASM JIT, Dec 2026); external CLI agents (Claude Code/Cursor/Gemini) can drive it; credit pricing; public robot gallery (hexapod, SO-101, OpenArm, line-follower tutorial Dec 16 2026). | **Closest competitor.** Modular editors (schematic, CAD, firmware, scene) rather than one unified 3D electromechanical canvas; pro/hobbyist robot focus, not classroom IoT handoff; no evidence of school curriculum, regional student kits, 3D-wired unified canvas, or physics-grade ERC across all layers. This is the bar. |
| **Velxio** (velxio.dev, AGPL-3.0 core) | 30+ boards / 6 architectures; AVR+RP2040 in-browser via avr8js/rp2040js; ESP32/STM32/RPi via server QEMU; ngspice-WASM analog co-sim; 150+ components; real arduino-cli/ESP-IDF builds; AI agent builds circuit + firmware, compiles, runs, reads serial/OLED, self-verifies; tutor mode; self-host Docker; ~15k registered devs (Jul 2026). | 2D canvas only; no 3D mechanics/CAD, no enclosure, no unified 3D scene. Open-source core means Breadbox can be copied feature-for-feature on the electronics side. |
| **Cirkit Designer** | 20k+ parts, browser ESP32/ESP32-S3/C3/RP2040/AVR, AI circuit editing, firmware, DigiKey BOM; desktop agent. | 2D breadboard/circuit; no 3D mechanics, no analog physics. |
| **Schematik** | 264 boards with strict pin-constraint records; static 3D workbench preview; prompt→gadget planner with automated ERC self-correction; WebSerial deploy. | 3D is a stand-in; no motion, no analog physics, no custom CAD. Its pin-record approach is the right model to copy. |
| **Wokwi** | Broadest MCU/language catalog, mature browser sim, custom chips API, wokwi-cli + MCP; cloud-only proprietary. | 2D, digital-first, proprietary, single-MCU default. |
| **Tinkercad Circuits & Robotics** | Classroom-friendly 2D circuits + 3D Sim Lab with axle/slider/pivot connectors and block controllers. | Silos disconnected; no real compiled firmware driving 3D. |
| **omninvent-open** (Apache-2.0) | Starter skill for Claude Code/Codex/Cursor: sentence → wiring table, priced BOM, STEP/STL enclosure, 3D preview; 9 fully documented showcase devices; **Bench**: 213 cases, planted faults, public scoring. Firmware on simulated chip "coming". | Not a canvas/product; no live sim; but it is building the **benchmark + skill layer** and could define the evaluation standard for this category. Breadbox should be compatible with / submit to Bench. |
| **Mango** (Apache-2.0, local desktop) | "Describe a robot. Build it." Local Python app driven by your coding agent: 3D design, printable parts, BOM, motion replay, checks, firmware. 36 stars. | Desktop-only, no electronics simulation, no browser canvas, no ordering. Early. |
| **MechaCanvas** | Browser robot studio: 41 URDF models, joint posing, virtual breadboard, programming. Product Hunt launch with 0 upvotes. | Early/unproven; URDF-first (pro/hobby robots), not student IoT. |
| **Flux / tscircuit / Cherry Blossom** | Hardware-as-code, Circuit JSON, SPICE/ERC/DRC, KiCad/Gerber export, MCP. | PCB fabrication focus, not off-the-shelf module wiring + 3D robotics. |

### 3.2 What this means for the "gap"

- **"3D + AI + sim in the browser" is no longer a differentiator.** FloMotion has it; Velxio has the simulation + agent; omninvent has the AI design package + benchmark. The blueprint's capability matrix is already stale in one important cell (FloMotion).
- **What is still open (defensible wedge):**
  1. **Unified 3D electromechanical canvas** where the *same* placed part has mate connectors, 3D wire routing, pin constraints, and physics — versus FloMotion's separate schematic/CAD/motion editors and Velxio's 2D canvas.
  2. **Classroom last mile**: verified regional kit/BOM, step-by-step 3D assembly guide, browser flashing, guided bench debug, teacher dashboard, curriculum-aligned projects, Build/Explain learning mode. Incumbents optimize for makers/pros; schools are a distribution and data moat.
  3. **Cross-domain deterministic verification** (pin constraints + power sag + mechanical interference + DFM + firmware behavior) exposed identically to the student and the agent. omninvent is closest but is a skill + benchmark, not a live co-sim editor.
  4. **A curated, validated component catalog ("digital DNA")** with provenance and tests. Everyone else has parts; nobody in the student space has a machine-checkable, CI-validated catalog spanning all four layers.
- **Speed matters more than completeness.** FloMotion is shipping weekly. Breadbox's MVP must be narrow enough to ship in ~3–4 months and defensible enough that adding layers later is natural.

### 3.3 Other verified facts that change design choices

- **Browser ESP32 emulation is arriving but not commodity.** FloMotion built a Rust/WASM Xtensa emulator with a runtime JIT (Dec 2026); esp32sim (mikroverk, Rust→WASM) exists with ESP32-C3 at "draft, console only". Velxio's browser-native ESP32/C3/C6 emulators are "in validation". → MVP: AVR and RP2040 client-side; ESP32/S3 via cloud QEMU worker behind the same device interface.
- **ngspice core is BSD-3-Clause**, and a WASM build exists (`z-wasm/ngspice-wasm`); some bundled device models carry other licenses → license audit required.
- **DigiKey Product Information v4 API** is OAuth 2.0 with two-legged support, multi-currency (USD/EUR/INR) — usable for global pricing, but not for student kits.
- **Indian student vendors have no official partner API observed.** Zbotic runs WooCommerce (`/wp-json` exposed); Robocraze runs Shopify (public `/products.json` pattern). Practical MVP: scheduled catalog sync from storefront JSON + manual curation + affiliate/deep links; verify ToS and treat endpoints as fragile.
- **CADGenBench**: build123d-mcp + Claude Opus 5.5 scored 0.830 overall (June 2026 verified list); top entries naming a modelling tool all use build123d. Pin exact versions — API drift is real.
- **Model names/prices move monthly.** Do not encode specific models or prices into the architecture; route by capability tiers with config.

---

## 4. What the blueprint gets wrong or leaves under-specified

| # | Issue | Why it matters | Correction |
|---|---|---|---|
| 1 | Competitive claim ("unambiguous opening") | FloMotion/Velxio/omninvent already cover large parts; a plan built on "no one does this" will under-invest in differentiation. | Compete on verified handoff + classroom + unified 3D canvas + catalog; ship fast; treat FloMotion as the pace-setter. |
| 2 | 14-month, 3-phase scope | Phase 1 alone is a multi-team program. Student/small team will stall. | Vertical slice milestones (§7) with explicit exit criteria; cut list in §7.5. |
| 3 | Co-simulation coupling as Phase 2 centerpiece | 60 Hz ngspice + MuJoCo + MCU via SAB ring buffers is research-grade; most student failures are static/electrical/logic, not coupled dynamics. | Tiered simulation (§6.3): static ERC → digital emu + behavioral peripherals + kinematic animation → DC power-sag solver → optional ngspice/MuJoCo. |
| 4 | Browser-native ESP32 assumed in Phase 2 | No mature off-the-shelf library; Velxio uses server QEMU; esp32sim draft. | Cloud QEMU worker behind a `McpuRuntime` interface; swap to WASM when a vetted emulator exists. |
| 5 | Catalog/schema treated as one section | It is the moat and the long pole: pin constraints, electrical models, mate frames, masses, sourcing SKUs, provenance. | Make schema + catalog a first-class milestone (M0) with CI validation, 20–40 curated parts, and a contribution pipeline. |
| 6 | Two sync systems (server LWW scene + Yjs) | Adds server complexity before multiplayer is validated. | Design data CRDT-friendly (stable IDs, atomic node records), ship single-user with plain persistence in MVP, add Yjs transport when multiplayer is a validated need. |
| 7 | MCP as the internal agent bus | MCP is valuable as an *external* boundary (Claude Code/Codex/other clients) but adds protocol overhead internally. | Internal typed tool registry (`Tool` interface with JSON-schema + Zod); MCP adapter exposes the same tools externally later. |
| 8 | Multiplayer in Phase 1/3 | Students mostly work solo/pairs; teachers need review/assignment more than live co-editing. | Defer live multiplayer; ship shareable read-only links + comments + teacher view first. |
| 9 | COOP/COEP only framed as asset issue | `COOP: same-origin` breaks OAuth popups and LMS/iframe embeds; some school Chromebooks/networks and Safari lack SAB/threads. | Support two modes: isolated (SAB ring buffers) and fallback (postMessage); use `COEP: credentialless` where possible; first-party asset proxy; test embedded/LMS contexts early. |
| 10 | Illustrative cost numbers presented confidently | 80% cache-hit and 120 turns/month are guesses; model prices volatile. | Instrument real usage; enforce per-task budgets; treat unit economics as a metric to hit, not a fact. |
| 11 | Anecdotal stats (28% failure rate, "42 ms solve", "60 Hz") | Unverified vendor/blog numbers; over-fitting design to them is risky. | Treat as hypotheses to benchmark; build a local benchmark harness (planted-fault suite + sim-vs-real bench). |
| 12 | "Tight 3D ghost diffs" for everything | Complex to build for all edit types. | MVP ghost diff = highlighted staged component/wire overlay + diff card with verifier badges; full translucent mesh staging later. |

---

## 5. The core design argument

### 5.1 Thesis: Breadbox is a compiler, not a canvas

The canvas is the interface; the durable product is the **pipeline behind it**. Every feature — drag-and-drop, AI assistant, classroom dashboard, BOM export — is a view or client of the same pipeline:

```
                  ┌──────────────────────────────────────────────────────────┐
                  │                    Project Document                      │
                  │  components · placements · mates · nets/wires · firmware │
                  │  simulation config · metadata   (versioned, Zod-validated)│
                  └───────────────┬──────────────────────────────────────────┘
                                  │  (canonical, single source of truth)
        ┌─────────────────────────┼──────────────────────────┬───────────────────────┐
        ▼                         ▼                          ▼                       ▼
  ┌───────────┐            ┌────────────┐            ┌────────────┐         ┌─────────────┐
  │ 3D Editor │            │ AI Agent   │            │ Cloud      │         │ Classrooms  │
  │ (student) │            │ (harness)  │            │ workers    │         │ / share     │
  └─────┬─────┘            └─────┬──────┘            └─────┬──────┘         └──────┬──────┘
        └───────────────┬────────┴────────────┬────────────┴───────────────┬───────┘
                        ▼                     ▼                            ▼
              ┌──────────────────┐  ┌──────────────────┐        ┌─────────────────────┐
              │  Tool Registry   │  │  Verifier Suite  │        │  Artifact Builders  │
              │ (same typed API  │  │ ERC · power ·    │        │ firmware · BOM ·    │
              │  for UI + agent) │  │ collision · DFM ·│        │ STL/STEP · guide ·  │
              │                  │  │ behavior asserts │        │ flash image         │
              └────────┬─────────┘  └────────┬─────────┘        └──────────┬──────────┘
                       ▼                     ▼                             ▼
              ┌──────────────────────────────────────────────────────────────────────┐
              │  Simulation Runtime (client workers; cloud fallback for ESP32/QEMU) │
              │  T0 static  →  T1 digital MCU + behavioral devices + 3D kinematics   │
              │  T2 DC power-rail solver / ngspice  →  T3 MuJoCo/Rapier + back-EMF   │
              └──────────────────────────────────────────────────────────────────────┘
```

**Why this framing is the key design decision:**

- **Grounds the agent.** The assistant calls the same tools the UI calls (`place_component`, `route_wire`, `run_erc`, `compile_firmware`, `run_sim`, `read_serial`, …). No parallel "AI path" that can diverge from reality. Velxio's agent works this way and it is the right pattern.
- **Makes quality testable.** Verifiers are pure functions over the project graph + catalog. You can unit-test rules, run a planted-fault benchmark, and gate releases on regression. The UI is hard to test; the pipeline is not.
- **Decouples the plan.** The schema/catalog/verifier core can be built and validated before 3D polish; the 3D editor, agent, and cloud workers can then proceed in parallel against stable contracts.
- **Creates the moat.** Competitors can copy a canvas; copying a validated cross-domain catalog + rule suite + benchmark history is slow.

### 5.2 The component catalog and schema ("digital DNA") come first

A component package = `component.json` (validated by Zod) + `model.glb` + optional `symbol.svg`/`footprint.json` + tests. Four layers (following the blueprint, tightened):

| Layer | Minimum fields for v0 | Consumed by |
|---|---|---|
| **Mechanical** | GLB (LOD + convex hull), mass, bbox, mounting/mate frames (position, quaternion, type: `mount`, `shaft`, `socket`, `pin`), optional joint limits | 3D editor, collision, kinematic animation, physics, DFM |
| **Electrical** | per-pin: id, 3D position/normal, net role (`power`, `gnd`, `gpio`, `adc`, `i2c`, `spi`, `uart`, …), direction (`in`/`out`/`io`/`power`), voltage domain, 5V-tolerant, max current, capabilities, `reservedReason`; board-level rules (strapping pins, input-only pins, ADC2/Wi-Fi conflict, flash bus pins, brownout threshold, regulator limits) | ERC, netlist, wiring UI, agent |
| **Behavioral** | device model kind + params: `led`, `buzzer`, `oled_ssd1306` (framebuffer), `button`, `ultrasonic_hcsr04`, `servo`, `dc_motor` (R, L, kt, ke, gear ratio, stall current, no-load speed), `battery` (Voc, Rint, capacity), `regulator` (dropout, Imax), `driver` (L298N drop / TB6612 Rds(on)) | T1/T2/T3 sim, power checks |
| **Sourcing** | canonical MPN/part key, category, regional offers (vendor, SKU, url, price, stock snapshot), alternates, datasheet URL, kit tags | BOM, pricing, regional cart links |

**Catalog v0 target:** 1–2 MCU boards + ~30–40 modules that cover 5 canonical student projects (see §7.4). Not 264 boards, not 20k parts. Every part has a source (datasheet + vendor listing) and a validation test (pin record vs datasheet, GLB bounds vs real dimensions, ERC fixture). **Catalog CI** runs on every PR; a part without passing fixtures cannot merge.

**Schema rules:** stable UUIDs for instances; transforms + mate references; nets are first-class (not derived only from drawn wires — a wire is a visual realization of a net connection); every diagnostic is anchored to `{componentId?, pinId?, wireId?, netId?, position?}` so the UI and agent can both act on it. Version the schema from day 1 (`schemaVersion`, migrations).

### 5.3 Simulation in tiers (build value at each tier; don't wait for the full stack)

| Tier | What runs | What it catches | Runtime | Milestone |
|---|---|---|---|---|
| **T0 — Static** | Netlist extraction + ERC + pin constraints + mechanical collision/interference + basic DFM + compile | Wrong pins, boot-strapping conflicts, 5V/3.3V mismatch, missing ground, input-only/ADC2 misuse, GPIO-to-motor, missing pull-ups, parts intersecting, unprintable walls, compiler errors | Pure TS + cloud compile | M0–M1 |
| **T1 — Digital + behavioral + kinematic** | Instruction-accurate MCU emu (avr8js first, then rp2040js; ESP32 via cloud QEMU) + JS behavioral peripherals (LED, OLED framebuffer, button, ultrasonic, servo, DC motor) + 3D visual animation driven by pin events (wheels spin, arm moves on servo pulses, no full dynamics) | Firmware logic bugs, wrong pin mapping, I2C/SPI/UART protocol mistakes, display rendering, "does my code do the thing?" | Browser Web Worker; cloud QEMU for ESP32 | M1–M2 |
| **T2 — Power integrity** | Algebraic DC solver over the power tree (battery Voc/Rint, regulator dropout/Imax, driver drop, motor stall/start currents, MCU brownout threshold, bulk cap adequacy) + optional ngspice-WASM transient for selected subcircuits | Brownouts on battery, 9V PP3 + L298N failure, overloaded LDO, missing reservoir capacitor, thermal limits | Browser worker; deterministic check first | M2 |
| **T3 — Coupled electromechanical** | MuJoCo-WASM / Rapier for articulated robots + back-EMF/stall coupling (ω→I→V_sag→brownout reset) + ngspice transient | Stalls, climbing torque, gripper contact, coupled dynamics | Browser workers (SAB ring buffers where available) | M3 |

**Why this is the right cut:** T0+T1 deliver the "does my robot work?" loop that students actually need and are demonstrably buildable now (Wokwi/Velxio/Cirkit prove the pieces). T2 is an algebraic model first — cheap, deterministic, explainable ("your 9V battery sags to 2.1V at 2.1A stall current"), which is exactly what the blueprint's Tier 2 example needs, without requiring a 60 Hz ngspice solve on a Chromebook. T3 is where research-grade coupling lives; it is a differentiator for later and should not block the MVP.

### 5.4 Hybrid boundary (refined)

| Subsystem | Where | Runtime | Notes vs blueprint |
|---|---|---|---|
| 3D viewport, gizmos, wire tubes | Client main thread + GPU | Three.js + React Three Fiber (WebGPURenderer with WebGL2 fallback) | Agree. Budget for low-end Chromebooks: instancing, LOD, capped wire segments, 2D schematic fallback view. |
| AVR / RP2040 MCU emulation | Client worker | avr8js, rp2040js | Agree. Start AVR (Arduino Uno/Nano) then RP2040. |
| ESP32/S3/C3/C6 emulation | **Cloud worker (QEMU)** behind `McuRuntime` | QEMU (lcgamboa pattern) in sandbox; browser WASM adapter later | Changed from blueprint: don't assume browser-native ESP32 at MVP. Same interface, swap later. |
| Analog solver | Client worker (optional) | ngspice-WASM | Defer to T2/T3; DC algebraic solver first. |
| Physics | Client worker | Rapier (simple) → MuJoCo-WASM (articulated) | Defer T3; T1 uses kinematic animation. |
| Parametric CAD | Cloud build123d worker; browser Replicad for tiny edits later | Pinned build123d in sandbox; cache results | Agree. Start cloud-only for reliability; browser CAD is a later optimization. |
| Firmware compile | Cloud worker | arduino-cli with prebuilt core cache; pinned toolchains | Agree; add warm cache + per-user build queue; measure real times. |
| AI orchestrator | Cloud API | Stateless service + provider router; per-task budgets | Agree; keep model IDs/prices in config, not code. |
| Persistence/sync | Cloud | Postgres + object storage (S3/R2); Yjs later | Simplified from blueprint: single-user first, CRDT-friendly schema. |
| Sourcing | Cloud + cache | DigiKey v4 (OAuth), curated regional catalog sync, affiliate deep links | MVP: curated regional catalog + deep links; live cart APIs later. |
| Flashing | Client | WebSerial (esptool-js, STK500/optiboot, UF2/WebUSB) on Chromium desktop; CLI fallback | Agree; Safari/iOS unsupported → "download firmware + CLI" path. |

**Backend shape:** a **modular monolith** (one API service + one job-worker pool, Postgres, Redis/BullMQ or managed queue, object storage) — not microservices. A small team cannot operate 8 services. Sandboxes (Modal/Fly Machines/Daytona) are used only for compile, QEMU, and build123d jobs, invoked by the worker pool. This is a deliberate disagreement with the blueprint's implicit service sprawl (five MCP servers, separate providers).

### 5.5 Agent harness: bounded, grounded, staged

- **One tool registry** (Zod-typed, JSON-schema for LLM): scene (`get_scene`, `place_component`, `create_mate`, `route_wire`, `remove_entity`, `check_collisions`), electrical (`validate_pins`, `run_erc`, `simulate_power_budget`, `query_datasheet`), CAD (`generate_part`, `measure`, `run_dfm`, `export`), simulation/firmware (`edit_firmware`, `compile`, `start_sim`, `read_serial`, `inspect_display`, `inject_input`, `assert_behavior`), sourcing (`price_bom`, `find_alternates`). The UI calls the same tools (or their underlying functions).
- **Closed loop:** plan → act → run verifiers → on failure, structured diagnostic → bounded retry (e.g., max 3 per sub-task, max turns/tokens per task) → stage proposal. Escalate model tier only after repeated identical failures. Verifier JSON is compact, never raw compiler logs.
- **Staging (HITL):** agent edits never hit the live document directly; they produce a staged patch (component/wire highlight + diff card + verifier badges + Accept/Reject). Anchor locks mark components/pins/nets immutable. High-impact ops (swap MCU family, install library, full build) require explicit approval. **Build vs Explain** toggle annotates each action with the rule it satisfies.
- **Autonomy ladder:** "fix this wire" → "wire this sensor" → "build this subsystem" → "build the whole project from a sentence".
- **MCP:** expose the same tool registry via an MCP adapter in M3 for external agents (Claude Code/Codex/Cursor) — a distribution channel, not the internal transport.
- **Model routing:** cheap/fast model default, mid tier for multi-step edits, frontier for stuck debugging; prompt caching for system prompt + catalog/pin tables + API reference. Budgets enforced server-side.

### 5.6 3D editor: minimum viable "Figma for robotics"

- **Scene:** baseplate/workbench + grid + snap; components placed with translate/rotate gizmos and **mate connectors** (start with `mount` (fastened) and `pin`/`socket`; add revolute/slider when joints arrive). A component's 3D model is its visual and its collision shape.
- **Wires:** connect pin→pin (click or drag); rendered as `TubeGeometry` along centripetal `CatmullRomCurve3`, dirty-flag updated per rAF; wires carry net semantics (same net = electrically connected). A 2D schematic/breadboard view can be generated from the same netlist for clarity (and as a low-end fallback).
- **Diagnostics in 3D:** warning pins anchored to component/pin/wire; click → explanation panel (rule, why it matters, one-click fix where deterministic).
- **Selection/inspection:** part drawer from catalog with search/filter (board, category, project kit); properties panel; BOM tab; firmware tab (Monaco editor); simulation controls (Run/Pause/Step/Reset, serial monitor, scope for pins).
- **Explicit non-goals for MVP:** full mechanical assembly mates (revolute/slider with motion study), live multiplayer cursors, arbitrary mesh import, PCB layout.

### 5.7 Tech stack (proposed)

| Layer | Choice | Why / rejected alternative |
|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | Shared TS types across web/api/workers; rejected Nx (heavier). |
| Web app | Next.js (App Router) + React + TypeScript + Tailwind + shadcn/ui | Boring, fast to hire for; SSR for marketing/classroom pages. |
| 3D | three.js + @react-three/fiber + @react-three/drei | Agree with blueprint: smallest bundle, WebGPU→WebGL2 fallback, R3F declarative. Rejected Babylon.js (heavier). |
| State | Zustand for UI + project store bound to a `ProjectDoc`; Yjs later | Simple; keep doc serializable. |
| Workers | Comlink-wrapped Web Workers; SharedArrayBuffer path behind a capability flag | Fallback works in embedded/LMS contexts. |
| API | Node + Fastify (or Hono) + Zod; tRPC/OpenAPI | One typed API; avoid microservices. |
| Workers/jobs | BullMQ + Redis (or managed queue) → sandbox jobs (Modal/Fly/Daytona) | Compile, QEMU, build123d isolated. |
| Compile | arduino-cli in pinned container, prebuilt cores (AVR/RP2040/ESP32), ccache | Real toolchain = real errors. |
| CAD | build123d (pinned minor) in Python worker; STEP/STL export; DFM checks in Python/TS | Agree with blueprint; browser Replicad deferred. |
| Emulation | avr8js, rp2040js (client); QEMU worker for ESP32 | Real firmware; no fake behavioral MCU. |
| Schema/catalog | `packages/schema` (Zod), `packages/catalog` (JSON + GLB + fixtures), validator CLI | The moat; versioned and tested. |
| Verifiers | `packages/verifiers` pure TS (ERC, power, collision, DFM rules) + Python DFM helpers | Testable, benchmarkable. |
| Agent | `packages/agent` (tool registry, orchestrator, budgets, staging) + provider router | Model-agnostic. |
| Data | Postgres (users, projects, catalog versions, jobs, usage) + S3/R2 (GLBs, artifacts) | Boring. |
| Auth | Better-Auth or Clerk; school SSO later | Don't build auth. |
| Observability | Sentry + PostHog + structured job logs; usage metering per student | Needed for unit-economics claims. |
| Testing | Vitest, Playwright, golden simulation tests, planted-fault bench suite | Quality gate for verifiers + agent. |

---

## 6. The wedge and the first user

**Primary user (MVP):** a student (16–21) in India building a course/competition IoT project with a ₹1,500–₹4,000 budget, on a mid-range laptop/Chromebook, who can follow instructions but cannot debug electronics from first principles. Secondary: teacher/maker-lab mentor who assigns projects and wants fewer dead boards.

**Job to be done:** "Help me go from 'I want a line-following / smart-home / weather-station robot' to a kit I can buy, a guide I can follow, and firmware I can flash — and tell me *why* it failed when it doesn't work."

**Why students pick Breadbox over FloMotion/Velxio/Cirkit/Tinkercad:**
- One workspace: 3D robot + wires + code + simulation + enclosure, not four disconnected tools.
- Verified package: "buy exactly this, connect exactly this, flash this, and if the motor stalls your battery sags — here's the fix."
- Regional kits and prices, assembly guide in 3D, Explain mode for learning, teacher dashboard.
- Free tier for browsing/learning; paid per-student/classroom for AI + cloud compile/CAD + kits.

**Wedge test (what MVP must prove):** ≥5 canonical student projects can be built from a sentence or from scratch, pass all deterministic checks, and a real student can buy/assemble/flash and get a working device with ≤1 mentor intervention. If that fails, no amount of multiplayer or MuJoCo matters.

---

## 7. Build sequence: vertical slices, not layers

Each milestone ends with a **demo + validation gate**. Estimates assume 2–4 full-time builders; adjust, don't skip gates.

### M0 — Foundations: schema, catalog, verifiers (≈2–3 weeks)
- Repo/monorepo, CI, `packages/schema` v0 (Zod), `packages/catalog` with 1 MCU board (Arduino Uno or Nano first) + 20–30 modules covering the 5 projects.
- Catalog validator CLI + fixtures (pin records, GLB bounds, ERC test cases).
- Netlist extractor + T0 ERC rules (pin conflicts, power/ground, voltage domains, board-specific constraints) + JSON diagnostics format.
- 5 canonical projects as JSON fixtures with expected diagnostics (planted-fault suite v0).
- **Exit:** `breadbox validate fixture.json` catches every planted fault in suite v0, zero false positives on clean fixtures. No UI required.

### M1 — The golden path: drag, wire, compile, run, watch, ask AI (≈6–8 weeks)
- 3D editor: baseplate, catalog drawer, drag/drop, gizmo, mate placement, pin-to-pin wire routing (tubes), selection, undo/redo, save/load.
- T1 sim: cloud compile (arduino-cli AVR) + avr8js in worker + behavioral devices (LED, button, buzzer, OLED SSD1306 framebuffer, HC-SR04, servo, TT motor visual) + 3D animation from pin events.
- Diagnostics in 3D + fix explanations; serial monitor; run/pause/reset.
- Agent harness v1: tool registry, 5 tool domains (scene, electrical, sim/fw, catalog/sourcing-lite, CAD stub), closed loop with retries, ghost-diff staging + accept/reject, anchor locks, Build/Explain.
- Artifacts: BOM export (CSV + regional deep links from curated catalog), wiring table, assembly checklist, firmware download; WebSerial flash for AVR on Chrome desktop.
- **Exit:** A tester with no Breadbox experience builds a line-follower or weather station from scratch in ≤30 min, or from a prompt with ≤2 accepts; simulation matches firmware intent; a planted wiring error is caught before compile. 5–10 real students complete one project with a physical kit.

### M2 — ESP32 + power + enclosure + kits (≈6–8 weeks)
- ESP32/S3 runtime via cloud QEMU worker behind `McuRuntime` (compile via arduino-esp32/ESP-IDF pinned); Wi-Fi virtual gateway optional.
- T2 algebraic power-rail solver + diagnostics + one-click fixes (battery pack, driver swap, reservoir cap) with BOM update.
- Enclosure/bracket generator: cloud build123d (pinned), DFM checks (manifold, overhang, wall thickness, clearances, interference), STL/STEP export, 3D preview.
- Regional sourcing: curated catalog sync (Shopify/Woo JSON → canonical parts), price/stock snapshots, cart deep links/CSV.
- **Exit:** Simulated 2-wheel ESP32 rover with 9V PP3 + L298N is flagged for brownout on stall; one-click fix produces updated BOM + rerouted power harness + printable chassis that passes DFM; a student flashes real ESP32 from Chrome.

### M3 — Depth: coupled sim, collaboration, HIL, ecosystem (≈8–12 weeks)
- T3: MuJoCo-WASM/Rapier for rover/arm + back-EMF/stall coupling; ngspice-WASM transient for selected rails; SAB ring buffers with non-SAB fallback.
- RP2040 client emulation; browser-native ESP32 adapter when vetted.
- Yjs multiplayer + share links + comments + teacher dashboard/assignment view.
- HIL: WebSerial telemetry overlay (serial protocol in generated firmware) + bench calibration.
- MCP adapter for external agents; public catalog contribution workflow; submit to omninvent Bench.
- **Exit:** Multi-student co-edit session; HIL shows live pin states on 3D model; external Claude Code/Codex can drive a Breadbox project through MCP.

### 7.5 Explicit MVP non-goals (cut from the blueprint)
Custom PCB design/tscircuit; arbitrary robot CAD import (URDF/STEP); multiplayer live cursors; full 264-board / 20k-part catalog; browser-native ESP32; 60 Hz ngspice/MuJoCo coupling; HIL telemetry; mobile/Safari flashing; live DigiKey/Octopart carts (use curated catalog + deep links first); OpenSCAD; custom chips SDK; AI-generated curriculum.

---

## 8. Validation and metrics (how we know the design is right)

| Metric | Target (MVP) | How measured |
|---|---|---|
| Planted-fault catch rate | ≥85% on suite v1 (ERC + power + mechanical + firmware) | Automated bench run per release (modeled on omninvent Bench) |
| False-positive rate on sound designs | ≤5% | Same bench controls |
| Golden-path completion | ≥80% of first-time testers finish a canonical project in ≤30 min | Moderated tests, 5–10 students |
| Agent success | ≥70% of canonical prompts pass all verifiers within 3 retries; median ≤6 turns | Harness logs |
| Sim-vs-real agreement | Physical kit behaves as simulated for canonical projects (LED/OLED/motor + brownout check) | Bench of 5 physical kits |
| Compile latency | AVR ≤5 s warm; ESP32 ≤20 s warm | Job metrics |
| Cost per active student/month | ≤$1.50 infra + tokens (instrumented, not assumed) | Usage metering |
| Learning (Explain mode) | Pre/post quiz gain vs Build-only control | Classroom pilot |

---

## 9. Risks and mitigations (updated)

| Risk | Failure mode | Mitigation |
|---|---|---|
| **Competitive compression** | FloMotion/Velxio add 3D/classroom features faster | Ship M1 fast; own the verified student handoff + regional kits + catalog; don't fight on pro-robot CAD breadth. |
| **Scope creep** | Building all three phases at once | Milestones with hard exit gates; non-goals list; one vertical slice at a time. |
| **Catalog long pole** | Fewer parts than needed; wrong pin data teaches students wrong things | Start 20–30 parts / 5 projects; CI fixtures from datasheets; provenance; community contribution; never ship unvalidated pin records. |
| **Emulator gaps** | ESP32 browser sim not viable / QEMU cold starts slow | `McuRuntime` interface; QEMU worker for ESP32; AVR/RP2040 client-first; warm snapshots. |
| **COOP/COEP & embeds** | SAB unavailable in LMS iframes/school networks; OAuth popups break | Dual mode (SAB / postMessage), `COEP: credentialless` where possible, first-party asset proxy, test in iframe early. |
| **Agent token runaway / bad edits** | Loops burn budget; agent overwrites student work | Budgets, compact diagnostics, staged ghost diffs, anchor locks, model escalation only on repeat failure. |
| **Sim-to-real drift** | Works in sim, fails on desk | Conservative margins (0.3–0.5 mm, worst-case battery IR), physical kit validation, HIL later, explicit "sim ≠ guarantee" UX. |
| **License contagion** | AGPL/GPL code in proprietary client | Permissive core only; Velxio/OpenSCAD out of client; audit ngspice submodels, OCCT, arduino-cli usage; SBOM in CI. |
| **API/price drift** | build123d/ESP-IDF/LLM prices change | Pin toolchain versions in images; version-matched docs in prompts; config-driven model routing; CI upgrade gates. |
| **Sourcing fragility** | Unofficial vendor endpoints break; DigiKey not student kits | Curated catalog is source of truth; storefront sync is best-effort with manual override; deep links not live carts. |
| **Safety/liability** | Student burns board/battery; bad advice | ERC blocks GPIO→motor, missing caps; battery safety rules; disclaimers; teacher oversight; no mains/high-voltage support. |
| **Team burnout** | 14-month plan with no shipped value | Vertical slices, each with a demo and a user test. |

---

## 10. Decisions (resolved 18 Dec 2026)

| Decision | Choice | Implication for the plan |
|---|---|---|
| First board family | **AVR (Arduino Uno/Nano) first** | M1 runs avr8js in-browser; ESP32/S3 comes in M2 via a cloud QEMU worker behind `McuRuntime` (RP2040 in-browser as fallback if QEMU slips). |
| First market | **India classroom wedge** | Robocraze/Zbotic curated catalog, INR pricing, physical kits, teacher/share view, Chromebook performance budgets, Mumbai-region hosting. |
| Team & timeline | **2–4 builders, 12–16 weeks to M2** | Workstreams, sprints and cut-triggers defined in `docs/implementation-plan.md`; M3 deferred. |
| Open-source posture | **Open-core** | Code: AGPL-3.0. Catalog data + docs: CC-BY-4.0. Open core = schema, catalog, verifiers, runtime, editor, self-hostable server. Paid/cloud (separate repos/processes behind the public API): hosted compile/CAD fleet, AI agent service, curated price/stock feed, classroom dashboard, SSO, support. CLA required for contributions. |

**Why AGPL for the open core:** it lets schools self-host freely while preventing a competitor from hosting a closed fork of the editor/runtime. It also makes AGPL-licensed upstream work (e.g., Velxio's QEMU integration) reusable in the core with compliance, which de-risks M2 ESP32. Paid services stay separate processes/repos communicating over the documented API, so they are not derivative works.

**Still open (minor, decide during M1):** 3D-first vs template-gallery-first onboarding (recommendation: gallery → 3D workbench, with derived 2D schematic always available); hands-on teardown of FloMotion/Velxio free tiers before locking M1 UX.

Original prompt questions, retained for reference (1–5 resolved above; 6–7 still open):

1. **Team & time:** how many builders, skill mix (TS/React? Python? embedded?), hours/week, deadline (semester? competition? startup?). *[Assume 2–4 builders, 12–16 weeks to M2 if full-time-equivalent.]*
2. **First market:** India school/college students (regional kits, ₹ pricing) or global hobbyists/English-only? *[Recommend India-first classroom wedge; it's where the last-mile gap is widest and competition weakest.]*
3. **First board family:** AVR (fastest to emulation; Arduino Uno/Nano is ubiquitous in Indian curricula) vs RP2040 (Pico, cheap, rp2040js) vs ESP32-first (most popular but cloud-QEMU dependency). *[Recommend AVR or RP2040 in-browser for M1; ESP32 via QEMU in M2 — or RP2040-first if curriculum uses Pico.]*
4. **Open-source posture:** proprietary app + open schema/catalog? open-core? *[Recommend open schema + catalog + verifier rules (ecosystem/moat), proprietary app/agent/cloud.]*
5. **Budget for cloud + LLM during build:** needed to size sandbox provider and model routing. *[Recommend Modal-class sandboxes + cheapest capable models, hard caps.]*
6. **3D-first vs 2D-first onboarding:** does the first screen show a 3D workbench or a project gallery/templates? *[Recommend templates/gallery → 3D workbench, with a derived 2D schematic view always available.]*
7. **How much of FloMotion/Velxio to study hands-on:** a 1–2 day teardown of their UX (free tiers) before finalizing M1 scope.

---

## 11. Sources (accessed 18 Dec 2026)

**Supplied input**
- *Architectural Blueprint for an Agentic, Hybrid Web Platform for 3D Robotics and IoT Design* (PDF, 20 pp., `/home/sumanth/Downloads/Agentic Web Robotics Platform Architecture.pdf`).

**Competitors / landscape**
- FloMotion — home, electronics features: https://flomotion.app/ , https://flomotion.app/features/electronics ; ESP32-S3 WASM emulator article (3 Dec 2026): https://flomotion.app/article/doom-on-an-emulated-esp32 ; credits/pricing: https://flomotion.app/pricing
- Velxio — Espressif developer blog (31 Jul 2026): https://developer.espressif.com/blog/2026/07/velxio-browser-based-esp32-simulation ; repo: https://github.com/davidmonterocrespo24/velxio ; pricing: https://velxio.dev/pricing
- Cirkit Designer comparison: https://cirkitdesigner.com/compare/best-esp32-simulators
- Schematik comparisons: https://www.schematik.io/compare , https://schematik.io/compare/best-ai-tools-arduino-esp32
- Wokwi pricing: https://wokwi.com/pricing
- omninvent-open (README, Bench, showcase, roadmap): https://github.com/omninvent/omninvent-open/blob/main/README.md
- Mango: https://github.com/keivalya/mango
- MechaCanvas (Product Hunt listing via Hunted): https://hunted.space/dashboard/mechacanvas

**Technical evidence**
- CADGenBench leaderboard: https://theaggregate.ai/benchmark?slug=cadgenbench ; https://github.com/huggingface/cadgenbench ; build123d-mcp: https://pypi.org/project/build123d-mcp
- avr8js (MIT): https://github.com/wokwi/avr8js ; rp2040js (MIT): https://github.com/wokwi/rp2040js
- ngspice license (BSD-3-Clause): https://ngspice.sourceforge.io/devel.html ; WASM build: https://github.com/z-wasm/ngspice-wasm
- esptool-js (Apache-2.0): https://github.com/espressif/esptool-js
- MuJoCo WASM: https://github.com/google-deepmind/mujoco/blob/main/wasm/README.md
- esp32sim (Rust/WASM ESP32 emulator): https://github.com/mikroverk/esp32sim
- DigiKey Product Information v4 API: https://developer.digikey.com/documentation
- Regional vendors: https://robocraze.com , https://zbotic.in (storefront platform endpoints observed: Shopify / WooCommerce)
- Replicad (MIT): https://replicad.xyz
