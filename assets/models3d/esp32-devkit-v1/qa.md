# QA — ESP32 DevKit V1 (30-pin, ESP32-WROOM-32)

- **Catalog id:** `esp32-devkit-v1` (agent A02)
- **Folder:** `assets/models3d/esp32-devkit-v1/`
- **Generator:** `generate.py` (Blender 5.2.2 LTS headless, shared `_lib/blender_kit.py` unmodified)
- **Artifacts:** `model.glb`, `stats.json`, `shots/iso.png`, `shots/front.png`, `shots/top.png`, `shots/back.png`, `qa.md`

## 1. Reference facts (real DOIT ESP32 DevKit V1, 30-pin)

| Item | Real component | Model |
|---|---|---|
| Board | 55 × 28 mm black PCB (~1.6 mm thick), rounded corners, USB end at −X, antenna end at +X | 55.0 × 28.0 × 1.6 mm, r = 1.8 mm corners, bevel 0.12 mm |
| Module | ESP32-WROOM-32, 18 × 25.5 mm overall (shield can + PCB antenna tail) | 18.2 × 25.5 mm footprint: silver shield 18.2 × 17.4 × 3.0 mm + 6.8 mm dark antenna tail |
| Antenna | Meandered inverted-F copper trace on module tail, 3 sides castellated pads | 6-finger copper meander, feed line + ground stub, 21 gold castellation pads (7 per side) on 2.54 mm pitch |
| USB | Micro-USB B on −X short edge, slight overhang | Silver shell 8.0 × 5.6 × 3.0 mm, overhang 0.8 mm; cavity, tongue, 5 gold contacts, clip windows, 6 solder legs |
| USB-UART | CP2102 QFN-28, 5 × 5 mm, near USB | 5 × 5 × 0.9 mm black QFN, 28 silver pins, pin-1 dot, laser marking |
| Auto-reset | 2 × SOT-23 transistors + passives | 2 × SOT-23 (Q1, Q2) with 3 leads each + 3 passives |
| Buttons | 2 × SMD tact switches (EN, BOOT) | 4.0 × 3.4 mm black body, dark cover, Ø2.1 mm silver cap, 4 silver legs |
| Regulator | AMS1117-3.3 SOT-223 | 6.5 × 3.5 mm body, silver tab, 3 leads, "1117"/"3.3" markings |
| Caps | 2 × SMD aluminium electrolytic | Ø4.0 × 4.7 mm cans, plastic base, polarity band + side stripe |
| LEDs | Red power LED + blue user LED | Red + blue SMD LEDs with series resistors, emissive lenses |
| Headers | 2 × 15 male, 2.54 mm pitch, 25.4 mm row spacing, span 35.56 mm | 30 bases 2.5 × 2.5 × 2.55 mm, 30 gold pins 0.64 mm square, rows y = ±12.7, x = −17.78…+17.78, tips z = 13.0 mm |
| Silkscreen | Brand, pin labels, EN/BOOT, pin-1 mark | "ESP32" / "DEVKIT V1" / "WiFi + BLE", 30 pin labels, USB, CP2102, AMS1117-3.3, EN, BOOT, pin-1 triangle |
| 30-pin pinout | Bottom row: EN, VP, VN, D34, D35, D32, D33, D25, D26, D27, D14, D12, D13, GND, VIN. Top row: 3V3, GND, D15, D2, D4, (RX2, TX2), D5, D18, D19, D21, RX0, TX0, D22, D23 | Bottom row identical; top row uses the brief's D16/D17 in place of RX2/TX2 |

No Espressif logo or trademarked artwork is modelled; the shield text is generic part marking.

## 2. Iteration log (two inspected iterations, all four PNGs each time)

### Iteration 1 — first full build (16,198 tris, GLB 800,080 B, 306 objects)
Inspected `iso.png`, `front.png`, `top.png`, `back.png` plus 2× zoom crops of the USB/IC cluster and the module.

Confirmed correct: black rounded PCB; USB on −X edge; silver WROOM shield with antenna tail on +X; 2 × 15 gold-pin headers on 2.54 mm pitch spanning ±17.78 mm; 30 pin labels legible; "ESP32 / DEVKIT V1 / WiFi + BLE" brand block; CP2102, EN/BOOT buttons, AMS1117, 2 electrolytic caps, LEDs, passives all seated on the PCB with no floating or clipped parts; bbox 55.98 × 28.0 × 13.0 mm.

Defects recorded and fixed:

| # | Defect found in renders | Fix in `generate.py` |
|---|---|---|
| 1 | Electrolytic cap polarity marking misaligned: top dark bar ran along X (read like a "−" sign) while the side stripe sat on the −X face, hidden in the iso/front views | Side stripe moved to the −Y (front) face; top band rotated to run along Y from the stripe edge toward the can centre — reads as a real polarity band in iso, front and top views |
| 2 | "CP2102" silkscreen label touched the QFN-28 bottom pin row (zero clearance) | Label moved from y = +2.75 to y = +2.45 mm (≈ 0.35 mm clearance to pin ends) |
| 3 | GLB bloat: 306 separate nodes/meshes → 242 KB JSON chunk + 132 KB unused `TEXCOORD_0`; GLB 800 KB, close to the 900 KB cap | Added `merge_by_material()`: meshes merged per named material (24 objects) and unused UV layers stripped → GLB 518.8 KB, JSON 22.6 KB, identical geometry/triangles |

### Iteration 2 — final build (16,198 tris, GLB 518,828 B, 24 objects)
Re-ran the generator and re-inspected all four shots (rendered from the re-imported GLB) plus zoom crops of the cap cluster and module.

- Cap polarity band/stripe aligned and clearly visible in `iso.png` and `top.png`.
- "CP2102" silkscreen now sits cleanly below the QFN pins.
- Module shield marking, antenna meander, castellations, pin labels and header geometry unchanged and clean.
- No new clipping, floating parts, mirrored text, or z-fighting found. No blocking defects remain.

## 3. Final checklist

| Check | Result |
|---|---|
| Black PCB, 55 × 28 mm, rounded corners, bevel | PASS |
| Silver RF shield (~3 mm tall) toward +X with darker antenna tail to +X board edge | PASS (18.2 × 17.4 × 3.0 mm shield + 6.8 mm tail, 1.0 mm from board edge) |
| Subtle "ESP32-WROOM-32" marking on shield | PASS (+ "Wi-Fi + BLE", "2.4GHz 3.3V", etched frame) |
| Module castellated edge pads | PASS (21 pads, 3 sides, 2.54 mm pitch) |
| Micro-USB on −X short edge, silver shell, slight overhang | PASS |
| CP2102 QFN with pins near USB | PASS |
| Two SMD buttons labelled EN and BOOT | PASS |
| AMS1117-3.3 SOT-223 with tab | PASS |
| Two electrolytic caps | PASS |
| Auto-reset transistors (2 × SOT-23) | PASS |
| Pin-1 marking | PASS (white triangle beside pin 1 / 3V3) |
| 2 × 15 male headers, 2.54 mm pitch, y ≈ ±12, span x ≈ −17.8…+17.8, pins up | PASS (rows y = ±12.7 for true 25.4 mm spacing; span ±17.78 mm; tips z = 13.0 mm) |
| White silkscreen "ESP32" / "DEVKIT V1" / "WiFi" + 30 pin labels | PASS |
| Named materials (24), bevels, smooth cylinders | PASS |
| No Espressif logo | PASS |
| No cameras / lights / textures / images in GLB | PASS (verified from GLB JSON) |
| Base at Z = 0, bbox centred X/Y | PASS (min Z = 0.0, Y = −14.0…+14.0, X = −28.48…+27.5) |
| Budgets: 12k–45k tris, GLB ≤ 900 KB | PASS (16,198 tris, 518,828 B) |
| Bbox within ±2.0 mm of 55 × 28 × 13 mm | PASS (diff +0.98 / 0.00 / 0.00 mm) |

## 4. Final stats (from `stats.json`, measured on the re-imported GLB)

| Metric | Value |
|---|---|
| Size (X × Y × Z) | **55.98 × 28.00 × 13.00 mm** |
| Bbox min / max (mm) | [−28.48, −14.00, 0.00] / [27.50, 14.00, 13.00] |
| Expected bbox | [55.0, 28.0, 13.0] mm, tolerance ±2.0 mm |
| Bbox diff | [+0.98, 0.00, 0.00] mm → **within tolerance = true** |
| Triangles | **16,198** (budget 12,000–45,000) |
| GLB size | **518,828 bytes (506.7 KB)** (budget ≤ 900 KB) |
| Meshes / objects | 24 (one merged mesh per material) |
| Materials | 24 named Principled materials |
| Textures / images / cameras / lights | 0 / 0 / 0 / 0 |
| Renders | `shots/iso.png`, `front.png`, `top.png`, `back.png` (1200×900 / 1100×800) |

## 5. Honest limitations

- **X size is 55.98 mm, not 55.00 mm**: the PCB is exactly 55.0 mm; the extra 0.98 mm is the deliberate Micro-USB front overhang (0.8 mm shell + cavity/contacts). Within the ±2 mm tolerance.
- **Module footprint interpretation**: the brief's "shield ~18 × 25.5 mm" is modelled as the real WROOM-32 module footprint (18.2 × 25.5 mm total = 18.2 × 17.4 mm shield + 6.8 mm antenna tail), not a 25.5 mm-wide shield. This matches real DOIT DevKit V1 proportions and leaves room for the pin labels.
- **Header row spacing is y = ±12.7 mm** (25.4 mm, real breadboard spacing) rather than ±12.0 mm, so the 2.5 mm header bases still clear the 28 mm board edge.
- **Pin label set**: the brief's label list mixes 30-pin and 36-pin DevKit labels (31 unique names for 30 pins). The authentic 30-pin layout is used with the brief's D16/D17 in place of RX2/TX2, so **D0 is not printed** (no slot left on a 15-pin row). RX2/TX2 are also absent.
- **Text is flat** (zero-extrude filled decals sitting ~0.02 mm above the surface) rather than raised ink. Pin labels use low curve resolution so glyph curves look slightly angular at extreme zoom; all text is clearly legible in the top and iso shots.
- **Underside is plain**: no bottom silkscreen, traces, or through-hole solder fillets; header pins stop flush at the PCB top surface. Not visible in the QA views.
- **Simplifications**: header pins are beveled square prisms without solder fillets; castellations are protruding gold pads rather than half-round plated notches; the Micro-USB receptacle is a simplified shell + cavity + tongue + 5 contact strips; electrolytic caps have a flat side stripe; no crystal or ESD chip is modelled (not present on the real board either, but passives are illustrative rather than a trace-exact netlist copy).
- **No photographic reference was fetched** during this run; layout follows the brief and standard DOIT DevKit V1 30-pin knowledge. Some passive/component positions are plausible rather than pixel-exact to a specific board revision.

## 6. Verdict

**PASS** — silhouette, component placement, colours, markings and header geometry read immediately as a DOIT ESP32 DevKit V1 30-pin; all budget, bbox and artifact gates pass; remaining items are documented minor simplifications.
