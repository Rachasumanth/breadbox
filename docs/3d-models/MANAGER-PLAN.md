# 3D Model Wave 1 — Manager Plan

**Role:** manager / integrator / QA reviewer
**Team:** 10 sub-agents, **one component per sub-agent**, run in **two waves of 5 concurrent agents** (concurrency capped at 5 on 18 Dec 2026 to keep the laptop responsive)
**Shared toolkit:** `assets/models3d/_lib/blender_kit.py` (Blender 5.2 LTS headless, EEVEE)
**Output root:** `assets/models3d/<part-id>/`

## 1. Assignment board

| Agent | Part (catalog id) | Output folder | Real-world target | Bbox target (mm) |
|---|---|---|---|---|
| A01 | Arduino Uno R3 (`arduino-uno-r3`) | `assets/models3d/arduino-uno-r3/` | Teal Uno R3, USB-B + barrel jack, DIP ATmega328P, headers, reset, silkscreen | 68.6 × 53.4 × 15 |
| A02 | ESP32 DevKit V1 (`esp32-devkit-v1`) | `assets/models3d/esp32-devkit-v1/` | Black 30-pin DevKit, WROOM-32 shield + antenna, micro-USB, CP2102, 2×15 headers | 55 × 28 × 13 |
| A03 | HC-SR04 (`hc-sr04`) | `assets/models3d/hc-sr04/` | Blue PCB, two silver 16 mm cans, crystal, 4-pin header, silkscreen | 45 × 20 × 15 |
| A04 | SG90 servo (`sg90-servo`) | `assets/models3d/sg90-servo/` | Blue case + tabs, gear boss, white horn, 3-wire lead + connector | 32.5 × 12 × 30 |
| A05 | L298N module (`l298n-module`) | `assets/models3d/l298n-module/` | Red PCB, finned heatsink, 2 blue screw terminals, 6-pin header, diodes, regulator | 43 × 43 × 27 |
| A06 | TT gear motor + wheel (`tt-gear-motor`) | `assets/models3d/tt-gear-motor/` | Yellow gearbox, white 65 mm wheel + rubber tyre, motor can, terminals | 70 × 36 × 65 |
| A07 | 0.96″ OLED I2C (`ssd1306-oled-i2c`) | `assets/models3d/ssd1306-oled-i2c/` | Blue PCB, 4-pin header, glass panel + FPC ribbon, 4 holes, glowing 128×64 pixels | 27 × 27 × 4 |
| A08 | 16×2 LCD I2C (`lcd-16x2-i2c`) | `assets/models3d/lcd-16x2-i2c/` | Green PCB, black bezel, 16×2 dot-matrix characters, 16-pin header, rear PCF8574 backpack | 80 × 36 × 12 |
| A09 | DHT11 (`dht11`) | `assets/models3d/dht11/` | Blue grid housing, 4 pins (3 used), vent slots, moulded marking | 15 × 12 × 6 |
| A10 | 5 V relay module (`relay-module-5v`) | `assets/models3d/relay-module-5v/` | Blue PCB, blue SRD-05VDC relay, 3-pin screw terminal, 3-pin header, optocoupler, LED | 50 × 26 × 19 |

## 2. Shared modelling standard

1. **Units / axes** — helper dimensions in mm; 1 Blender unit = 1 cm; exported GLB is Y-up (Three.js convention). Blender +X = right, −Y = front, +Z = up. Model base on Z = 0, bbox centred on X/Y.
2. **Fidelity** — silhouette, proportions, colours, major components, connectors, mounting holes, markings and pin headers must read as the real part at a glance. No generic boxes.
3. **Complexity budget** — aim 8k–45k triangles per model (hard cap 60k), GLB ≤ 900 KB, no external textures, no cameras/lights exported.
4. **Materials** — named Principled materials (PCB, metal, plastic, silkscreen, etc.). Prefer geometry + colours over image textures so the GLB stays self-contained.
5. **Pins** — keep top-side header pins/terminals near the catalog pin positions so Breadbox's pin dots and wires still line up visually.
6. **No touch of other files** — sub-agents only write inside their own `assets/models3d/<part-id>/` folder. No git, no catalog edits, no app edits, no shared-library edits. The manager integrates.

## 3. Sub-agent loop (each agent, independently)

1. Read the real-component brief + references in the prompt.
2. Write `assets/models3d/<part-id>/generate.py` using `blender_kit`.
3. Run `blender -b --python assets/models3d/<part-id>/generate.py` → `model.glb`, `stats.json`, `shots/{iso,front,top,back}.png`.
4. **Inspect all four screenshots with the image reader** against the real component checklist.
5. Log defects (e.g. "heatsink fins missing", "header on wrong edge", "wheel too thin", "text mirrored", "bbox off by 6 mm", "overexposed/clipped").
6. Fix `generate.py`, re-run, re-inspect. Minimum **two** inspected iterations; keep iterating until no blocking defects.
7. Write `qa.md`: reference facts, iteration log (what was wrong → what changed), final checklist, stats (size mm, triangles, GLB KB), remaining honest limitations, verdict.

## 4. Manager gates

| Gate | Check | Pass condition |
|---|---|---|
| G1 — Market list | `docs/3d-models/iot-components-market.md` | 10 components listed with availability + indicative prices + sources before modelling starts |
| G2 — Delegation | 10 sub-agents total, max 5 running at once (Wave 1: A01–A05; Wave 2: A06–A10) | Exactly one component per agent, non-overlapping folders; never more than 5 active |
| G3 — Artifact completeness | Per folder: `generate.py`, `model.glb`, `stats.json`, `shots/{iso,front,top,back}.png`, `qa.md` | All present; GLB loads after re-import; triangle/GLB budgets met |
| G4 — Visual cross-verification | Manager inspects every screenshot + a contact sheet against real references | Every model passes the part-specific checklist; no blocking visual defects; bbox within ±2 mm of catalog target |
| G5 — Integration | `apps/web/public/models/*.glb`, catalog `mechanical.model`, `Scene3D.tsx` GLTFLoader | App renders the ten GLBs in the 3D workbench; selection, ghost preview, pin dots, wires still work |
| G6 — Regression | `npm run typecheck`, `npm run typecheck:web`, `npx vitest run`, `npm run build:web`, `npm run catalog:validate` | All clean; Playwright screenshots of Welcome/Design/Simulate show real models with zero console errors |
| G7 — Documentation & commit | `docs/3d-models/QA-REPORT.md`, `docs/STATUS.md`, README, commit | Report includes evidence, manager verdict, honest limitations; working tree clean except `UI/` |

## 5. Part-specific review checklists (manager uses these)

- **Uno:** teal PCB; silver USB-B on left edge; black DC barrel jack beside it; 28-pin DIP ATmega328P in socket; 16 MHz crystal; reset button; 2×15.24 mm headers along both long edges; ICSP 2×3; mounting holes; white "UNO" / "ARDUINO" style silkscreen (avoid counterfeit logo, use "UNO R3" + pin labels).
- **ESP32:** black PCB; silver WROOM-32 shield with antenna area at the end opposite USB; micro-USB at left; CP2102 square QFN + buttons EN/BOOT; AMS1117 regulator; 2×15 headers at 2.54 mm; "ESP32" / "DEVKIT V1" silkscreen.
- **HC-SR04:** deep blue PCB; two large silver cans with dark mesh caps and silver rims; 16 MHz crystal between them; 4-pin header at +Y edge; white "HC-SR04" + pin labels; 4 mounting holes.
- **SG90:** blue translucent-looking body; two mounting tabs with screw holes; top gear boss; white output shaft with 4-arm horn + screw; 3-wire ribbon (brown/red/orange) and black 3-pin connector; "SG90" marking.
- **L298N:** red PCB; black vertical finned heatsink in centre; two blue 3-pin screw terminals with silver screws; 6-pin control header; 4 flyback diodes; 78M05 TO-220; 5 V enable jumper; filter caps; pin labels.
- **TT motor:** yellow gearbox; white 65 mm wheel with rubber tread/tyre and hub; silver motor can with end cap + terminals; 2-pin connection; gearbox screws; wheel must be round and not intersect the gearbox.
- **OLED:** blue PCB; 4-pin header at +Y edge; dark glass panel with visible 128×64 pixel matrix (text/graphics); silver bezel edge; FPC ribbon; 4 corner mounting holes; "0.96 OLED" silkscreen.
- **LCD:** green PCB; black metal bezel; 16×2 character grid with readable characters; 16-pin header; 4 corner holes; blue PCF8574 backpack on rear with chip, trim pot, jumper, 4-pin header; "1602 LCD" silkscreen.
- **DHT11:** blue housing with grid of vent slots; 4 pins at 2.54 mm with one unused; mounting tab/hole; "DHT11" moulded marking; correct 15.5 × 12 × 5.5 body.
- **Relay:** blue PCB; blue Songle SRD-05VDC-SL-C relay with white label; 3-pin blue screw terminal with silver screws; 3-pin header; 4-pin optocoupler; transistor; flyback diode; LED + resistor; "5V RELAY" silkscreen.

## 5b. Concurrency cap (user request, 18 Dec 2026)

The first launch started all ten agents at once and the laptop began to hang. The manager immediately interrupted A06–A10 (TT motor, OLED, LCD, DHT11, relay) and killed their orphaned Blender processes. **Only five agents run at any time.** Wave 1 keeps A01–A05 (Uno, ESP32, HC-SR04, SG90, L298N). Once a Wave-1 agent finishes, its slot is filled from Wave 2 (A06–A10) until all ten are complete.

## 6. Integration design (manager)

- Copy accepted GLBs to `apps/web/public/models/<part-id>.glb`.
- Set `mechanical.model: 'models/<part-id>.glb'` in `packages/catalog/src/parts.ts` for the ten parts.
- `Scene3D.tsx`: preload/cached `GLTFLoader`, show detailed GLB per component with per-instance cloned materials, keep primitive fallback, support selection emissive, ghost preview, click-to-select and pin dots/wires unchanged.
- Verify in headless Chrome at 1512×900 and 390×844, then run all gates and commit.
