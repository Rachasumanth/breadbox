# 3D Model Wave 1 — Manager QA Report

**Date:** 18 December 2026
**Scope:** ten real IoT components from the Indian market, one Blender GLB model per sub-agent, cross-verified by the manager against real-component references.
**Manager contact sheet:** [`assets/models3d/_qa/contact-sheet.png`](../../assets/models3d/_qa/contact-sheet.png) (every image rendered from the exported GLB after re-import).
**In-app evidence:** [`docs/3d-models/screenshots/`](screenshots/) · **Market list:** [`iot-components-market.md`](iot-components-market.md) · **Plan:** [`MANAGER-PLAN.md`](MANAGER-PLAN.md)

## 1. Final verdict

**PASS — 10/10 models accepted and integrated.**

| # | Component | Catalog id | Sub-agent | Tris | GLB KB | Size X×Y×Z (mm) | Target (mm) | Bbox | Shots | QA | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Arduino Uno R3 | `arduino-uno-r3` | A01 | 17,606 | 664 | 69.87 × 53.43 × 15.00 | 68.6 × 53.4 × 15 | OK (+1.27 X) | 4 | PASS | **PASS** |
| 2 | ESP32 DevKit V1 | `esp32-devkit-v1` | A02 | 16,198 | 507 | 55.98 × 28.00 × 13.00 | 55 × 28 × 13 | OK (+0.98 X) | 4 | PASS | **PASS** |
| 3 | HC-SR04 ultrasonic | `hc-sr04` | A03 | 21,592 | 612 | 45.00 × 20.00 × 15.00 | 45 × 20 × 15 | exact | 4 | PASS | **PASS** |
| 4 | SG90 micro servo | `sg90-servo` | A04 | 17,192 | 538 | 32.50 × 13.34 × 29.85 | 32.5 × 12 × 30 | OK (+1.34 Y) | 4 | PASS | **PASS** |
| 5 | L298N motor driver | `l298n-module` | A05 | 27,048 | 715 | 43.00 × 43.00 × 27.00 | 43 × 43 × 27 | exact | 4 | PASS | **PASS** |
| 6 | TT gear motor + wheel | `tt-gear-motor` | A06 | 19,090 | 493 | 70.00 × 36.00 × 65.00 | 70 × 36 × 65* | exact | 4 | PASS | **PASS** |
| 7 | 0.96″ OLED I2C | `ssd1306-oled-i2c` | A07 | 12,167 | 452 | 27.00 × 28.05 × 5.75 | 27 × 27 × 4 | OK (+1.75 Z) | 4 | PASS | **PASS** |
| 8 | 16×2 LCD + I2C backpack | `lcd-16x2-i2c` | A08 | 11,414 | 508 | 80.00 × 36.00 × 12.00 | 80 × 36 × 12 | exact | 4 | PASS | **PASS** |
| 9 | DHT11 temp/humidity | `dht11` | A09 | 6,026 | 204 | 16.25 × 13.09 × 5.72 | 15 × 12 × 6 | OK (+1.25 X, +1.09 Y) | 4 | PASS | **PASS** |
| 10 | 5 V relay module | `relay-module-5v` | A10 | 11,880 | 400 | 50.00 × 26.00 × 17.85 | 50 × 26 × 19 | OK (−1.15 Z) | 4 | PASS | **PASS** |
| | **Total** | | | **160,213** | **5,092** | | | **10/10** | **40/40** | **10/10** | **10/10** |

\* `tt-gear-motor` catalog bbox was corrected from `[70, 26, 65]` to `[70, 36, 65]` during QA: a 22.5 mm gearbox plus a ~13 mm wheel mounted side by side cannot fit in 26 mm. The catalog comment documents the physical envelope.

All GLBs: glTF 2.0, 0 cameras, 0 lights, 0 textures/images, self-contained materials, base at Z = 0, bbox centred on X/Y. Total 160,213 triangles / 5,092 KB.

## 2. How the work was managed

1. **Market list first** — `iot-components-market.md` lists the ten components with Indian vendor evidence and indicative prices, plus ten further available components for the next wave. DHT11 was chosen over DHT22 because its physical housing matches the catalog bbox.
2. **Manager prepared the standard** — `assets/models3d/_lib/blender_kit.py` fixes units (mm helpers, 1 Blender unit = 1 cm, Y-up GLB), axes, a shared material helper, boolean holes, text, and a `finalize()` step that **exports the GLB, re-imports that GLB into an empty scene and renders four QA views from it** (so screenshots prove the exported file, not the source scene).
3. **Ten sub-agents, one component each** — each owned a separate `assets/models3d/<part-id>/` folder, wrote `generate.py`, rendered, inspected screenshots with an image reader, logged defects, fixed and re-rendered (2–5 inspected iterations each), then wrote `qa.md`.
4. **Concurrency capped at 5 (user request)** — the initial 10-way launch was cut back when the laptop began to hang. A06–A10 were interrupted and their orphan Blender processes killed; Wave 1 kept A01–A05, and Wave 2 (A06–A10) was launched one-by-one as slots freed. No more than five agents ran at once.
5. **Manager cross-verification** — the manager inspected all four renders of every part (contact sheet + per-part views), compared them with real-component references, and sent three models back for fixes:
   - **SG90** — top-face “9g” marking read mirrored in `top.png` → fixed to read left-to-right (iteration 5).
   - **L298N** — 12V/GND/5V and OUT1–OUT4 terminal/label order was reversed relative to Breadbox pin coordinates → swapped (iteration 4).
   - **TT gear motor** — first version had the wheel coaxial with the motor can (direct-drive); real TT gearmotors drive the wheel from the side of the gearbox through a right-angle output shaft → wheel moved to the XZ plane, axle along Y, on the +Y side of the gearbox, bbox corrected to `[70, 36, 65]` (2 more inspected iterations).
6. **Integration** — catalog `mechanical.model` set for the ten parts; `Scene3D.tsx` loads/caches the GLBs with `GLTFLoader`, clones geometry/materials per instance, keeps primitive fallback, and preserves selection highlight, ghost preview, click-to-select, wires and pin dots. `npm run models:sync` copies accepted GLBs to `apps/web/public/models/`.
7. **Supporting bug fix** — in-app testing a blank canvas with DHT11 exposed a pre-existing 500 in ERC when no controller board is present (`rulesC` undefined). `packages/verifiers/src/erc.ts` now guards the board-specific checks with `if (boardC && rulesC)`.

## 3. Manager cross-verification notes (real component vs model)

| Part | What matches the real part | Manager verdict / caveats |
|---|---|---|
| **Arduino Uno R3** | Teal PCB, silver USB-B + black DC barrel jack on left edge, 28-pin DIP ATmega328P in socket, 16 MHz crystal, reset button, ON/L/TX/RX LEDs, CH340, 1117 regulator, 2×3 ICSP, mounting holes, headers on both long edges, white pin labels + “UNO R3” silkscreen | **PASS**. Header pitch/positions follow Breadbox catalog dots (4.5 mm/3.0 mm grids) so pin dots and wires line up, not physical 2.54 mm; +1.27 mm X is USB/jack overhang; no counterfeit Arduino logo. |
| **ESP32 DevKit V1** | Black 30-pin PCB, silver ESP32-WROOM-32 shield with etched marking, copper meander antenna tail, micro-USB on −X, CP2102 QFN, EN/BOOT buttons, AMS1117-3.3, electrolytics, auto-reset transistors, red/blue LEDs, 2×15 gold headers at 2.54 mm, 30 pin labels | **PASS**. X is +0.98 mm from USB overhang; header rows at true 25.4 mm spacing; pin labels follow authentic 30-pin layout (D16/D17 used in place of RX2/TX2); underside plain. |
| **HC-SR04** | Deep blue PCB, two Ø16 × 12 mm brushed aluminium cans with recessed dark mesh caps (concentric rings + radial spokes), rolled rims, 16 MHz crystal, MSOP-8, trim pot, SMD passives, 4-pin header + VCC/Trig/Echo/GND labels, “HC-SR04” silkscreen, 4 plated holes | **PASS**. Exact bbox. Header pins spread to catalog dots instead of a 2.54 mm strip; underside plain; trim pot is a clone-style addition. |
| **SG90** | Two-tone blue case with seam, mounting tabs with through-holes, four top screws, gear boss + spline, white 4-arm horn with centre screw, brown/red/orange 3-wire lead and black 3-pin connector, “SG90 9g” marking on front and top | **PASS** after fixing top marking. Y is 13.34 mm (within tolerance) because a 20 mm horn + connector cannot fit 12 mm; horn is 15.2 mm across (real ~20 mm); lead is a short fan, not a 25 cm cable. |
| **L298N** | Red PCB, black anodised heatsink with 7 distinct vertical fins and through-gaps over the L298N IC, blue screw terminals with slotted silver screws and wire entries, 6-pin control header, 5V-enable jumper, 78M05 with tab, four flyback diodes, electrolytics, LEDs, silkscreen | **PASS** after terminal-order fix. Output is one 4-position terminal because Breadbox exposes OUT1–OUT4; header pitch follows catalog dots; terminals are simplified moulded blocks. |
| **TT gear motor + wheel** | Silver Ø18.5 motor can along −X, yellow 37 × 22.5 × 18.5 mm gearbox with ribs/screws/“TT 1:48”, wheel in XZ plane on the +Y side with white 6-spoke hub, Ø65 mm rubber tread, hub cap; right-angle output shaft matches real TT construction; white 2-pin header at M+/M− | **PASS** after orientation rework. Visible body is 60.9 mm inside the 70 mm X envelope; gearbox floats at the wheel hub height (supported by the wheel); tread is stylised shoulder blocks; real wheel is often yellow-hubbed. |
| **0.96″ OLED** | Blue 27 × 27 mm PCB, 4 plated corner holes, 4-pin header with GND/VCC/SCL/SDA labels, glossy black glass on silver bezel, crisp 128×64 pixel screen (“SSD1306 / I2C 0x3C”, “BREADBOX”, “24.6 C” + thermometer, bars), orange FPC ribbon with gold traces, SSD1306 IC + LDO + passives | **PASS**. Z is +1.75 mm because header pins stand above the glass; screen is fixed emissive pixel geometry (not a live texture); holes Ø2.5 mm (larger would breach the board edge). |
| **16×2 LCD + backpack** | Green 80 × 36 mm PCB, black metal bezel with recessed blue backlit window, readable 16×2 dot-matrix text (“BREADBOX 16x2” / “TEMP: 24.6C”), 16-pin header with pin numbers, 4-pin I2C header at catalog dots, PCF8574 backpack with chip, trim pot, jumper and SMD parts, corner holes | **PASS**. To keep the backpack visible in the elevated `back.png`, it is mounted on the rear top strip behind the bezel rather than underneath; bezel is 71 × 22 mm; text/pixels are flat emissive quads. |
| **DHT11** | Blue two-tone housing, 4×5 recessed vent grille with dark cavity and inner sensor hints, seam/base skirt, mounting ear with through-hole, “DHT11” + “AOSONG” marking, pin-1 cues, four gold pins at 2.54 mm pitch on the +Y edge | **PASS**. Overall bbox centred, so housing centre is shifted ~0.6 mm; pins are 1.4 mm stubs; “AOSONG” is stylistic; inner sensor parts are suggestive primitives. |
| **5 V relay** | Blue 50 × 26 mm PCB, blue Songle SRD-05VDC-SL-C relay with white label (“SONGLE”, “SRD-05VDC-SL-C”, “10A 250VAC”, “5VDC”), blue 3-position screw terminal with silver screws, 3-pin header, optocoupler, transistor, flyback diode, LEDs, resistors, silkscreen | **PASS**. Height 17.85 mm (realistic relay stack, within tolerance); header/terminal pitch 6 mm to match catalog dots; label text is flat decal geometry; relay exterior styling only. |

## 4. Verification evidence (commands run by manager)

| Gate | Command / method | Result |
|---|---|---|
| G1 market list | `docs/3d-models/iot-components-market.md` | 10 chosen + 10 next-wave components with vendor evidence |
| G2 delegation | 10 sub-agent sessions; concurrency capped at 5 after user request | 1 component per agent, non-overlapping folders, ≤5 active |
| G3 artifacts | scripted audit of all 10 folders + GLB JSON parse | 10/10 `generate.py`, `model.glb`, `stats.json`, `qa.md`, 4 shots; 0 cameras/lights/textures; 10/10 bbox OK |
| G4 visual QA | Manager inspected 40 renders + `contact-sheet.png` + per-part view sheets | 10/10 PASS; 3 follow-up fixes verified |
| G5 sync | `npm run models:sync` | `10/10 models synced to apps/web/public/models (5092 KB total)` |
| G6 catalog | `npm run catalog:validate` | `catalog ok: 29 parts, version 0.1.0` |
| G7 TypeScript | `npm run typecheck && npm run typecheck:web` | clean |
| G8 tests | `npx vitest run` | 19 files, 74 tests passed |
| G9 build | `npm run build:web` | built successfully; `apps/web/dist/models` contains all 10 GLBs |
| G10 in-app | Playwright/Chrome on `http://localhost:4311` — rover, plant waterer, weather station, ESP32 weather, line follower, DHT11 blank canvas, mobile 390×844 | All 10 GLBs requested with HTTP 200; zero console errors after the ERC guard; screenshots in `docs/3d-models/screenshots/` |
| G11 server | `GET /health` | `ok:true`, parts 29, templates 8, runtimes all true |

## 5. In-app integration evidence

- `apps/web/src/Scene3D.tsx` — `GLTFLoader` + promise cache (`loadPartModel`), per-instance cloned geometry/materials (`clonePartModel`), ghost/selection helpers that preserve self-lit screen materials, refreshed selection bounding box, primitive fallback on load error.
- `packages/catalog/src/parts.ts` — ten `mechanical.model: 'models/<part-id>.glb'` entries; `tt-gear-motor` bbox corrected to `[70, 36, 65]`.
- `apps/web/public/models/*.glb` — ten synced GLBs (5,092 KB total).
- `scripts/models-sync.mjs` (`npm run models:sync`) and `scripts/models-contact-sheet.py` — reproducible sync + contact sheet.
- Screenshots:
  - `docs/3d-models/screenshots/app-rover-desktop.png` — TT motors, L298N, Uno, HC-SR04, SG90 on the workbench.
  - `docs/3d-models/screenshots/app-plant-waterer-desktop.png` — relay and 16×2 LCD on the workbench.
  - `docs/3d-models/screenshots/app-rover-mobile.png` — mobile 390×844 render.
  - `docs/3d-models/screenshots/app-dht11-zoom.png` — DHT11 added to a blank project (inspector + GLB request).

## 6. Honest limitations

- Models are detailed **geometry + Principled materials**, not photogrammetry or texture-mapped GLBs. Fine details (PCB traces, silkscreen, labels) are geometry/flat decals; there are no image textures, which keeps GLBs self-contained and offline-friendly.
- Some header/terminal pitches follow Breadbox's catalog pin dots (Uno, L298N, relay, HC-SR04) rather than the physical 2.54 mm/5.08 mm pitch, so wires land on the model's pins. ESP32 uses true 2.54 mm headers.
- OLED/LCD content is fixed emissive pixel geometry, not a live render of the simulator framebuffer.
- `tt-gear-motor` catalog bbox was corrected to a physically possible envelope (`[70, 36, 65]`); the visible body is shorter than 70 mm to keep the 65 mm wheel inside the X envelope.
- 16×2 LCD backpack is mounted on the rear top strip so it is visible in the QA back view; a production revision could move it underneath and add an underside render.
- Total committed QA renders are ~49 MB (40 full-resolution PNGs + per-part view sheets + contact sheet). `apps/web/dist` remains gitignored; only the source GLBs in `apps/web/public/models` are committed.
- The model loader is client-side; if a GLB fails to load, the existing dimension-accurate primitive remains as fallback.
