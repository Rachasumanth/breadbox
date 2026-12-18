# QA — `lcd-16x2-i2c` (16×2 character LCD with I2C PCF8574 backpack)

**Agent:** A08 (Wave 2) · **Folder:** `assets/models3d/lcd-16x2-i2c/` · **Date:** 18 Dec 2026
**Verdict:** **PASS**

---

## 1. Reference facts (real component)

- **Module:** 16×2 character LCD (HD44780-compatible 1602), 80 × 36 mm green PCB, 1.6 mm thick, 4 × ~3.2 mm corner mounting holes, ~3–4 mm black metal bezel (~71 × 24 mm) with recessed viewing window (~64 × 17 mm) and a thin silver trim; blue backlight with 5×8 dot-matrix characters in a 16-column × 2-row grid.
- **Parallel interface:** 16-pin male header, 2.54 mm pitch (VSS, VDD, V0, RS, RW, E, D0–D7, A, K); pins ~11.5 mm long above the PCB.
- **I2C backpack:** blue PCB carrying a **PCF8574T** (SOIC-16, 8-bit I2C I/O expander, default address 0x27/0x3F), blue 6.6 mm trim potentiometer with brass cross-slot screw (LCD contrast V0), 3-pin address jumper (A0–A2) with black shunt, 4-pin I2C header (GND, VCC, SDA, SCL), backlight transistor (SOT-23), SMD resistors/capacitors and a power LED.
- **Breadbox pin dots:** GND (−24, 18), VCC (−16, 18), SDA (−8, 18), SCL (0, 18) — the 4-pin I2C header is placed at x = −24, −16, −8, 0 (y = 16.55, just inside the +Y edge) so the pins line up with the dots.

### Layout decisions (and the one deliberate deviation)

The kit's `back.png` QA camera is an elevated rear three-quarter view (az 218°, el 24°); it can only see the top side of the part, never the underside. The backpack is therefore mounted **on the rear third of the PCB top face** (y 7.95…17.85) so it is genuinely visible in `back.png`, and the bezel is pushed to the front. This is the reason for the only deviation from the brief:

| Item | Brief | Built | Note |
|---|---|---|---|
| PCB | 80 × 36 × 1.6 | 80 × 36 × 1.6 | exact |
| Bezel | ~71 × 24, centre y ≈ −1 | 71 × 22, centre y = −6.95 | shifted forward so the backpack fits on the rear top; height 3.8 mm |
| Window | ~64 × 17 | 64 × 16.2 | recessed 0.95 mm |
| Active area / text | 16×2 dot matrix | 56.8 × 12.0, 5×8 dots, 16×2 grid | `BREADBOX 16x2` / `TEMP: 24.6C` |
| 16-pin header | 2.54 mm, x ≈ −19…+19, +Y edge | x = −19.05…+19.05, y = 6.55 (between bezel and backpack) | 2.4 mm black strip, pins to z = 12, labels 1–16 |
| I2C 4-pin header | near dots (−24, −16, −8, 0) | x = −24, −16, −8, 0, y = 16.55, z = 12 | single 4-pin strip, labels GND/VCC/SDA/SCL |
| Backpack PCB | ~38 × 20 × 1.6 | 38 × 9.9 × 1.6 on rear top | depth limited by 36 mm PCB minus bezel/header; all listed parts present |

---

## 2. Iteration log (all renders inspected with the image reader)

| # | Change | Stats | Defects found on inspection → action |
|---|---|---|---|
| 0 | **Inherited baseline** (existing `generate.py`, re-run to regenerate shots/stats) | 32,738 tris · 1,319,620 B · 147 objs · bbox 80×36×12 | **GLB 1.32 MB > 900 KB budget** (Blender font meshes 566 KB, 6-face pixel boxes 224 KB, 121 KB JSON from 147 objects); LCD blue pale/washed; "PCF8574" and pin labels barely legible; 4-pin header as 4 separate blocks; bezel 71×21, window 64×15.2; backpack crowded. → rewrite. |
| 1 | Rewrote `generate.py`: stroke font as flat top quads, pixel quads top-only, small parts joined per material, backpack re-laid out (4-pin header strip, 5 resistors, caps, LED, trim pot, jumper, SOIC-16), silkscreen added top-right ("1602A", "I2C 0x27", 4 gold vias + traces) | 5,518 tris · 270,132 B · 30 objs | **Below 10k triangle floor**; "1602 LCD" overlapped the top-left mounting hole/PCB edge; active area still pale periwinkle (sampled `#5d72d8`); pins and chip legs plain unbevelled blocks; no unlit dot grid. → fix. |
| 2 | Added full 16×2 unlit 5×8 dot grid (1,280 quads), bevelled pins, gull-wing SOIC legs (shoulder + foot), R4/R5, deeper LCD materials (`LCD_ActiveBlue #04195c`, `LCD_BacklightBlue #030f38`, glass alpha 0.05/coat 0.6, brighter pixels), left silkscreen moved below the hole | 11,190 tris · 514,488 B · 32 objs | Top-left hole read as a **filled grey disc** in iso (silver barrels filled the opening at 26° elevation); "1602 LCD" still only ~0.4 mm from PCB/backpack edges; window 15.4 mm shy of brief. → fix. |
| 3 | Removed hole barrels (boolean-cut PCB wall + dark liner = open hole), window 64×16.2, active 56.8×12.0, row pitch 5.25, "1602 LCD" 1.66 mm | 10,550 tris · 494,656 B · 31 objs | Zoomed crops: backpack **"I2C" / "0x27" cramped** (0.09 mm gap) and "I2C" touching the backpack top edge; R4/R5 read as one block. → fix. |
| 4 | Respaced backpack "I2C" (1.28 mm) / "0x27" (0.95 mm); soft bevels on SMD bodies (R1–R5, C1–C2, Q1, LED) | 11,414 tris · 520,296 B · 31 objs | R4/R5 only 0.1 mm apart → still read as one tall component. → fix. |
| 5 | **Final:** R4/R5 separated (y 16.68 / 14.88, 2.9 mm long) | **11,414 tris · 520,292 B · 31 objs** | All four renders + zoom crops re-inspected: no blocking defects. |

---

## 3. Final checklist

**Manager checklist (LCD):**
- [x] Green PCB, rounded corners, bevelled edge, 4 corner mounting holes (Ø 3.2 mm cut, silver annular ring, open dark hole)
- [x] Black metal bezel 71 × 22 × 3.8 mm with recessed window, side retention tabs, thin silver trim around the window, glass gloss plane
- [x] 16 × 2 character grid with readable characters: row 1 `BREADBOX 16x2`, row 2 `TEMP: 24.6C`, 5×8 dot matrix, 346 lit pixels over a full unlit 16×2 dot grid
- [x] Deep-blue backlight + darker active-area mask frame; emissive white/cyan pixels
- [x] 16-pin header (2.54 mm pitch, x −19.05…+19.05, pins to z = 12 mm) with bevelled pins, black strip, white labels 1…16
- [x] 4-pin I2C header strip at the +Y edge, pins at x = −24, −16, −8, 0 (matches Breadbox dots), white GND / VCC / SDA / SCL labels
- [x] Blue PCF8574 backpack visible in `back.png`: SOIC-16 `PCF8574` chip with gull-wing legs + pin-1 dot, blue trim pot + brass cross-slot screw, 3-pin jumper + black shunt, SMD resistors R1–R5, SOT-23 transistor, 2 tan caps, red LED, 4 gold corner pads, "I2C / 0x27" marking
- [x] White silkscreen: "1602 LCD", "16x2 I2C", "5V", "1602A", "I2C 0x27", pin labels, traces + 4 vias

**Brief extras:**
- [x] Named materials: `PCB_Green`, `Bezel_BlackMetal`, `LCD_BacklightBlue`, `LCD_ActiveBlue`, `LCD_PixelGlow`, `Metal_Silver`, `Backpack_BluePCB`, `Chip_Black`, `Brass_Screw`, `Silkscreen_White` (+ 11 supporting: `LCD_DotOff`, `LCD_DarkMask`, `LCD_Glass`, `Pot_Blue`, `Plastic_Black`, `Gold_Pad`, `SMD_Cap_Tan`, `LED_Red`, `PCB_Trace`, `Silkscreen_Grey`, `Hole_Dark`)
- [x] Bevels on PCB, bezel, header strips, chip, trim pot, jumper, SMD bodies; smooth-shaded cylinders (screw, pads)
- [x] Text reads correctly in top/front/iso views (not mirrored); upside-down in `back.png` as expected for a rear view

**Artifact / budget gates:**
- [x] `generate.py`, `model.glb`, `stats.json`, `shots/{iso,front,top,back}.png`, `qa.md` all present
- [x] GLB re-imported by `finalize()` and rendered from the re-imported file (screenshots prove the GLB contents)
- [x] No cameras, lights, textures, images, skins or animations in the GLB (`extensionsUsed`: `KHR_materials_clearcoat`, `KHR_materials_emissive_strength` only)
- [x] GLB magic/version/length valid (glTF 2.0, declared length == file size)
- [x] Only files inside `assets/models3d/lcd-16x2-i2c/` were written; no shared helpers, catalog, app files or git commands touched

---

## 4. Final stats (from `stats.json`)

| Metric | Value | Target | Status |
|---|---|---|---|
| Size (X × Y × Z) | **80.0 × 36.0 × 12.0 mm** | 80 × 36 × 12 mm | exact (diff 0.00, 0.00, 0.00 mm) |
| Bbox min / max | (−40, −18, 0) / (40, 18, 12) mm | base Z = 0, centred X/Y | PASS (tolerance ±2.0 mm) |
| Triangles | **11,414** | 10,000 – 45,000 | PASS |
| GLB size | **520,292 B (508.1 KB)** | ≤ 900 KB | PASS |
| Objects / meshes | 31 / 31 | — | — |
| Materials | 21 named Principled materials | — | — |
| Renders | `shots/iso.png`, `front.png`, `top.png`, `back.png` | all four | PASS |

---

## 5. Honest limitations

1. **Bezel is 71 × 22 mm at y = −6.95, not 71 × 24 mm at y ≈ −1**, and the **backpack is 38 × 9.9 mm on the rear top** rather than ~38 × 20 mm under the PCB. This is a deliberate trade-off: the shared kit's rear QA camera is elevated and cannot see the underside, so putting the backpack underneath would make it invisible in `back.png`. On a real I2C 1602 the backpack sits on the back of the LCD PCB and the 16-pin header is hidden beneath it; here the 16-pin header sits in the gap between bezel and backpack so both are visible.
2. **16-pin header is at y = 6.55 mm** (between bezel and backpack), not y ≈ 15.5 mm as in the brief, for the same reason.
3. **Text and dot pixels are flat top-facing quads** (zero thickness) to keep the GLB small. They read correctly from every QA angle (including the 10° front view) but would be invisible from strictly underneath or at a grazing side angle. Silkscreen uses a custom 3×5 stroke font, not a real font face.
4. **No decals or tiny part markings** (e.g. resistor values, pin-1 triangle on the header, trim-pot part number, HD44780 controller COB under the bezel) — geometry and colours only, no textures.
5. The **LCD glass is a single semi-transparent gloss plane** (alpha 0.05, coat 0.6); there is no real refraction or parallax between glass and pixels.
6. The **backlight is uniform emissive** (no gradient, no glow spill onto the bezel), and the **unlit dot grid** is a stylised darker-blue approximation of a real 1602's faint unlit dots.
7. **Mounting-hole positions** are at (±37.3, ±14.5) mm; the real 1602 hole grid is often slightly wider in Y (≈ ±15.5).
8. Pin lengths are uniform 12 mm above the PCB for both headers (real headers are ~11.5 mm); pins are square (0.64 mm) with small bevels rather than chamfered square posts.
9. `generate.py` uses private helpers from `blender_kit` (`K._finish_primitive`, `K._apply_modifier`, `K._shade_smooth_by_angle`, `K._register`) to build the rounded PCB and bevel the bezel window — the same pattern as the inherited script; if the shared kit changes those internals the script may need updating.
10. The backpack is denser than a real 38 × 20 mm board (parts scaled/packed to fit 9.9 mm depth); R4/R5 and the caps are compact.

---

## 6. Verdict

**PASS** — all four QA screenshots inspected over five build iterations; every manager-checklist item is present and legible, bbox is exact (0.00 mm diff), 11,414 triangles and 520 KB GLB are inside budget, and the GLB contains no cameras or lights. Limitations above are documented design compromises, not blocking defects.
