# QA Report — Arduino Uno R3 (`arduino-uno-r3`)

**Sub-agent:** A01 (3D modelling specialist)
**Folder:** `assets/models3d/arduino-uno-r3/`
**Generator:** `generate.py` (Blender 5.2.2 LTS headless, shared `assets/models3d/_lib/blender_kit.py`)
**Run command:** `blender -b --python assets/models3d/arduino-uno-r3/generate.py`

---

## 1. Reference facts (Arduino Uno R3, A000066)

| Fact | Value used in model |
|---|---|
| PCB outline | 68.6 × 53.4 mm, 1.6 mm thick, teal / blue-green solder mask, rounded corners (R 2.6 mm) |
| Mounting holes | 4 × 3.2 mm diameter near corners |
| MCU | ATmega328P, 28-pin narrow DIP (0.3″) seated in a 28-pin DIP socket, notch + pin-1 dot, silver legs |
| Clock | 16 MHz HC-49S crystal can + two SMD load caps |
| Left edge (−X) | Silver USB-B connector (~16 × 11 × 11 mm) and black DC barrel jack (~9 × 11 × 11 mm), both overhanging the PCB edge slightly |
| USB-UART | CH340 square IC (QFP-style, 14 visible legs) |
| Power | SOT-223 “1117” regulator, two electrolytic capacitors (silver cans, polarity mark/stripe) |
| User I/O | Reset tactile button (silver cover / black plunger), LEDs ON (green), L (orange), TX / RX (yellow) |
| Headers | 2.54 mm-class black plastic strips along both long edges with square silver pins; 2×3 ICSP near right edge |
| Silkscreen | Digital 0–13 (PWM `~` on 3, 5, 6, 9, 10, 11), A0–A5, GND/GND/VIN/5V/3V3, “UNO R3”, group labels, IC markings (generic branding, no counterfeit logo) |
| Overall bbox target | 68.6 × 53.4 × 15.0 mm (±2.0 mm) |

**Catalog pin-dot alignment** (`packages/catalog/src/parts.ts`, read-only reference):

- Digital D0–D13: `x = -30 + i·4.5`, `y = +21` → x = −30 … +28.5 (14 positions)
- Analog A0–A5: `x = -30 + i·4.5`, `y = -21` → x = −30 … −7.5 (6 positions)
- Power GND2, GND1, VIN, 5V, 3V3: `x = 17, 20, 23, 26, 29`, `y = -21` (5 positions)

Header pins in the GLB sit at exactly these (x, y) coordinates (verified in exported GLB: digital pins x −30.5…29.0 incl. collars, y centre +21; analog/power y centre −21; pin tops at z = 15.0 mm).

---

## 2. Iteration log (defect → fix)

### Iteration 1 — first build (v1)
- Built full model with kit primitives (`K.box` / `K.cyl` / `K.text`), default font resolution.
- **Defects found:**
  1. **Over triangle budget:** 63,880 tris (limit 45,000).
  2. **Over GLB budget:** 2,341,732 bytes = 2,287 KB (limit 900 KB). Breakdown: `Silkscreen_Labels` alone 21,112 tris / 820 KB (default font `resolution_u = 12`), plus 2-segment bevels on every micro part (`ATmega_Legs` 6,048 tris, header pins/collars 5,400 tris, socket contacts, CH340 legs, SMD caps).
  3. Primitive UV layers exported as `TEXCOORD_0` on every mesh (unused, wasted bytes).
- Renders `iso.png` / `front.png` inspected (run interrupted by environment restart before `top`/`back`): design/layout read correctly, so the geometry approach was kept.
- **Fix:** rewrote helpers inside `generate.py` (not the shared kit): configurable bevel segments (1 for small parts, 2 only for hero bodies), bevel-free micro parts (legs, contacts, collars, SMD end caps, tabs), font curve `resolution_u` 2 (3 for hero text) with `FRONT` fill (hidden underside open), UV layers stripped before export.

### Iteration 2 — optimized build (v2)
- Stats: 17,110 tris, 663 KB, 47 objects, bbox 69.87 × 53.43 × 15.0 mm. Budgets met.
- All four renders inspected (iso, front, top, back) + zoom crops.
- **Defects found:**
  1. **Power labels collide** (top view): at 3.0 mm pitch and 1.55 mm text the labels read `GNDGNDVIN 5V 3V3` with no gap.
  2. **USB-B tongue was silver metal**, making the port read like a USB-A slot in the back view; real USB-B has a light plastic tongue inside a dark cavity.
  3. **Traces ended abruptly in open solder mask** (stubs before the ICSP base, DIP socket edges and mid-board) instead of running under components or terminating on vias.
- **Fix:** (1) power label text resized to 1.3 mm and outer GNDs nudged; (2) new `USB_Tongue` off-white plastic material for the tongue; (3) traces extended underneath the DIP socket / ICSP base and 4 exposed silver via pads added at the remaining open ends (joined into `PCB_Traces`).

### Iteration 3 — detail fixes (v3)
- Stats: 17,606 tris, 679,608 bytes (663.7 KB), 47 objects, 20 materials.
- All four renders inspected + zoom crops (power labels, left connector area, MCU/ICSP, USB/jack in back view).
- **Result:** USB-B now clearly reads as USB-B (black cavity, white tongue, silver shell); barrel jack reads with recessed socket, dark sleeve and silver centre pin; traces terminate under parts or on via pads; MCU/socket/legs/notch clean.
- **Remaining defect:** power labels at 1.3 mm still touched (`GNDGND`) at 3.0 mm pitch.
- **Fix:** rotated power labels 90° (reading bottom-to-top) at 1.5 mm, centred above each power pin at y = −17.7.

### Iteration 4 — final (v4)
- Stats: 17,606 tris, 679,608 bytes (663.7 KB), 47 objects, 20 materials, bbox 69.87 × 53.43 × 15.0 mm.
- All four renders inspected (iso, front, top, back) + zoom crops of power labels and top-right branding area.
- Power labels now read cleanly `GND GND VIN 5V 3V3` with clear spacing, no collisions with header or passives. No blocking defects remain.

---

## 3. Final checklist (manager review list for Uno)

| Check | Status | Notes |
|---|---|---|
| Teal / blue-green PCB, rounded corners, 68.6 × 53.4 mm, base Z = 0 | PASS | `PCB_Teal` #0B7C85, R 2.6 mm, 1.6 mm thick, 4 × 3.2 mm mounting holes cut through |
| Silver USB-B on left edge, slight overhang | PASS | 16.0 × 11.4 × 10.8 mm stepped brushed-metal shell, cut receptacle opening, black cavity, white tongue, two latch holes; overhang 1.25 mm |
| Black DC barrel jack beside USB | PASS | 11 × 9 × 11 mm, cut circular socket, dark metal sleeve, silver centre pin, top slot, rear tab |
| 28-pin DIP ATmega328P seated in DIP socket | PASS | Notched socket + notched IC body, pin-1 dot, 28 silver legs with shoulders + 28 socket contacts, “ATMEGA328P / AU 2345” marking |
| 16 MHz crystal + two load caps | PASS | Brushed HC-49S-style can, “16.000” marking, 2 vertical tan load caps beside it |
| Reset button, LEDs ON / L / TX / RX | PASS | Black base, silver cover with 4 tabs, black plunger; 4 SMD LEDs with emissive green/orange/yellow lenses and silkscreen labels |
| USB-UART chip (CH340 square IC) | PASS | 6 × 6 mm QFP-style epoxy body, 14 silver legs, pin-1 dot, “CH340” marking |
| Voltage regulator + electrolytic caps | PASS | “1117” SOT-223 (body, tab, 3 legs), 2 silver electrolytic cans with polarity stripe + top mark |
| Headers aligned to catalog pin dots | PASS | Digital 14 @ y = +21, x −30…+28.5; analog 6 @ y = −21, x −30…−7.5; power 5 @ y = −21, x 17…29; plastic 2.7 mm tall, pins reach z = 15.0 mm |
| 2×3 ICSP header near right edge | PASS | Black 2×3 base at (29.3, 6.5), 6 square silver pins, “ICSP” label |
| White silkscreen labels & branding | PASS | 0–13 (with `~` PWM marks), A0–A5, GND/GND/VIN/5V/3V3, “UNO R3” (bold, generic), “DIGITAL (PWM~)”, “ANALOG IN”, “POWER”, “ICSP”, “RESET”, “ON”, “L”, “TX”, “RX”, “7-12V”; no counterfeit logo |
| SMD passives & extra realism | PASS | 16 SMD caps/resistors, LM358 SOIC-8, 7 PCB trace routes + 4 via pads |
| Distinct named materials, bevels, smooth cylinders | PASS | 20 named Principled materials; chamfered/bevelled bodies; angle-smoothed cylinders |
| No z-fighting / clipping / floating parts | PASS | No z-fighting or visible intersections in any view; all parts seated on PCB/IC tops |
| Budgets | PASS | 17,606 tris (12k–45k), 679,608 bytes = 663.7 KB (≤ 900 KB), 47 mesh objects |
| GLB hygiene | PASS | No cameras, no lights, no animations, no UVs; only `POSITION` + `NORMAL`; 47 nodes / 47 meshes / 20 materials; re-imported by `finalize()` to render QA shots |
| Bbox within tolerance | PASS | 69.87 × 53.43 × 15.0 mm vs 68.6 × 53.4 × 15.0 → diff +1.27 / +0.03 / 0.00 mm (all ≤ ±2.0) |

---

## 4. Final stats (`stats.json`)

| Metric | Value |
|---|---|
| Part ID | `arduino-uno-r3` |
| Size (mm) | **69.87 × 53.43 × 15.00** |
| Expected bbox (mm) | 68.6 × 53.4 × 15.0 |
| bbox diff (mm) | +1.27 / +0.03 / 0.00 |
| bbox within ±2.0 mm | **true** |
| Triangles | **17,606** (budget 12,000–45,000) |
| GLB size | **679,608 bytes = 663.7 KB** (budget ≤ 900 KB) |
| Objects / meshes / nodes | 47 / 47 / 47 |
| Materials | 20 (`PCB_Teal`, `PCB_Trace`, `Metal_Silver`, `Metal_Brushed`, `Metal_Dark`, `Plastic_Black`, `Socket_Black`, `IC_Epoxy`, `IC_Marking`, `Silkscreen_White`, `USB_Interior`, `USB_Tongue`, `Cap_Tan`, `Resistor_Black`, `Electrolytic_Base`, `Electrolytic_Can`, `LED_Body`, `LED_Green`, `LED_Orange`, `LED_Yellow`) |
| Cameras / lights in GLB | none |
| Renders | `shots/iso.png` (1200×900), `shots/front.png`, `shots/top.png`, `shots/back.png` (1100×800) |

---

## 5. Remaining honest limitations

1. **Header pitch follows the Breadbox catalog, not a physical Uno.** Digital/analog pins are on a 4.5 mm grid and power pins on a 3.0 mm grid (per brief and `parts.ts`), with headers spanning nearly the full board edges, whereas a real Uno R3 uses 2.54 mm pitch headers with gaps between them.
2. **Header style is a hybrid.** Plastic strips are 2.7 mm tall with ≈ 10.7 mm exposed square pins (plus silver collars) to reach the 15 mm catalog height; real Uno R3 female headers are ~8.5 mm tall insulated sockets with no exposed pins.
3. **X bbox is +1.27 mm over the nominal 68.6 mm** because the USB-B and DC jack overhang the 68.6 mm PCB by 1.25 mm on the −X edge (as briefed). The PCB itself is 68.6 × 53.4 and centred on the origin so the pins stay exactly on catalog coordinates; the overall bbox centre is therefore 0.6 mm toward −X. Well inside the ±2.0 mm tolerance.
4. **Placement is adapted, not a 1:1 physical clone.** Power header is on the bottom-right (catalog position, real Uno has it bottom-left), the big “UNO R3” text sits between the DIP and the digital header, and the ON/L LEDs sit in the upper-middle-left because the top-left corner is occupied by the catalog-aligned digital header. Component mix is representative (LM358 + passives instead of the full Uno BOM; CH340 square IC as briefed rather than ATmega16U2).
5. **Silkscreen is mesh text, not artwork.** Glyphs use font curve resolution 2–3 with open (FRONT-filled) undersides to stay in the triangle/GLB budget; they are crisp at QA render resolution but not vector-perfect at extreme close-up. No textures or copper-layer artwork.
6. **Traces are representative.** Seven top-layer trace routes + four exposed vias for visual realism, not the full Uno routing. Bottom side of the PCB is plain (no underside passives or through-hole solder joints).
7. **Connectors are external shells only.** USB-B and DC jack have correct outer silhouettes, receptacle openings and centre pin/tongue, but no internal electrical contacts or shield solder legs. IC markings and pin-1 dots are simplified.
8. **Static LEDs.** The four LED lenses are emissive materials at fixed strength (no animation/state).

---

## 6. Verdict

**PASS** — the GLB reads unmistakably as an Arduino Uno R3 at a glance in all four QA views, meets every part-specific checklist item, stays within triangle (17.6k / 45k) and GLB size (664 KB / 900 KB) budgets, and its bounding box is within ±2.0 mm of the catalog target with header pins exactly on Breadbox’s pin-dot coordinates.
