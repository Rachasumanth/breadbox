# QA — `ssd1306-oled-i2c` (0.96″ OLED I2C display, SSD1306 128×64)

**Agent:** A07 (Wave 2) · **Folder:** `assets/models3d/ssd1306-oled-i2c/` · **Toolkit:** `assets/models3d/_lib/blender_kit.py` (Blender 5.2.2 LTS, EEVEE, headless)
**Verdict:** **PASS** (after 2 inspected iterations; all four QA shots rendered from the re-imported GLB)

---

## 1. Reference facts (common blue 0.96″ I2C OLED module)

| Feature | Real part | Model |
|---|---|---|
| PCB | Blue, 27 × 27 mm, ~1.6 mm thick, rounded corners | 27 × 27 × 1.6 mm, corner radius 1.5 mm, blue `PCB_Blue` (#1544B8) |
| Mounting holes | 4 corner holes with plated (HASL) rings | Ø2.5 mm through-holes at (±11.45, ±11.45) mm with silver rings (outer Ø3.24 mm) |
| Header | 4-pin 2.54 mm male header along +Y edge, pins at x = −9, −3, +3, +9 | Pins at x = −9, −3, +3, +9, y = 13.6 mm, 0.64 mm square, silver, tops at z = 5.75 mm; black plastic strip 20.3 × 2.0 × 1.8 mm (slight +Y overhang, like real module) |
| Pin order / labels | GND, VCC, SCL, SDA (white silkscreen) | GND / VCC / SCL / SDA at y = 11.95 mm, white `Silkscreen_White`, pin-1 triangle mark |
| Display glass | ~26 × 14 mm dark glass panel on thin bezel, centred around y ≈ −1 | 26 × 14 × 1.4 mm glossy black glass (`Glass_Black`), centred (0, −1), sitting on 26.6 × 14.6 × 0.55 mm silver bezel frame (`Bezel_Silver`) |
| Active area | 128 × 64 monochrome pixels, ~24 × 12 mm | 24 × 12 mm, 0.1875 mm pixel pitch, 366 emissive quads on a 128×64 grid |
| Screen content | — (graphics chosen for Breadbox demo) | Status bar "SSD1306" / "I2C 0x3C", 2× title **BREADBOX** (white), 2× readout **24.6 C** (cyan) + thermometer icon, separators, "128x64 OLED" + 8-bar signal graph |
| FPC ribbon | Orange/brown polyimide ribbon with fine gold traces, folding from glass edge down to PCB | 12 mm wide × 0.17 mm swept ribbon, 10 gold traces at 1 mm pitch, S-fold from glass top edge (y ≈ 5.05) down to PCB landing at y ≈ 9.0 |
| Electronics | SSD1306 driver IC, 3.3 V LDO, SMD caps/resistors, traces/vias | `U1_SSD1306` 3.0 × 3.6 × 0.9 mm black package with 12 silver leads + pin-1 dot; `U2_LDO_3V3` SOT-23-5; 6 × 0603 caps/resistors; 8 PCB traces + 4 gold vias |
| Silkscreen | "0.96 OLED", "I2C 128x64", "3.3V LOGIC", pin labels | Present as extruded white meshes, 0.08 mm proud of PCB |

**Axes / units:** helper mm; +X right, +Y back, −Y front, +Z up; PCB base on Z = 0; bbox centred on X, Y (board spans −13.5…+13.5 in both axes).

---

## 2. Iteration log

### Iteration 0 — inspection of interrupted previous attempt (baseline)
Read the existing `generate.py` and the 3 existing shots (`iso`, `top`, `front`; `back.png`, `stats.json`, `qa.md` missing). Parsed `model.glb` JSON.

Defects found:
1. **BLOCKER — PCB exported with no material.** The boolean hole cutters (`K.hole`) added an empty material slot and remapped the board faces to it; `model.glb` contained a `PCB` mesh with `material: None`, and `PCB_Blue` was absent from the GLB. All renders showed a **white board**, making the white silkscreen invisible.
2. **Budget — GLB 801 KB > 700 KB.** Silkscreen text meshes converted from default-resolution curves (resolution 12) used ~390 KB of the 736 KB binary buffer (e.g. `Silk_Volt` 2,604 tris / 98 KB for 9 characters).
3. **Screen polish:** "24.6 C" ended at x ≈ +2.25 mm with the thermometer icon close to the "C"; title row touched the thermometer stem row.
4. **Missing deliverables:** no `stats.json`, no `shots/back.png`, no `qa.md`; GLB unverified.
5. **Visual checks that were OK:** header position/pins, holes, glass/bezel, pixel canvas legibility, ribbon fold, component layout.

### Iteration 1 — material, budget, and ribbon fixes (re-run, all 4 shots inspected)
Changes in `generate.py`:
- **PCB material fix:** after `finish(pcb, M_PCB, bevel=0.12)`, clear `pcb.data.materials`, append `M_PCB`, and force `poly.material_index = 0` on every polygon. Hole cutters reduced to 20 verts; mounting-hole rings joined into one `MH_Rings` mesh (24 verts each, outer radius 1.62 mm, inner 1.28 mm).
- **GLB budget:** new `silk()` helper builds curve text with `resolution_u = 2`, extrude 0.04 mm, bold offset 0.018 mm; all silkscreen texts + pin-1 mark joined into a single `Silkscreen` mesh.
- **Materials:** `PCB_Blue` deepened to #1544B8, coat 0.25 → 0.12, roughness 0.45; `FPC_Gold` brightened to #F0C050; ribbon traces widened 0.17 → 0.20 mm and raised slightly so they read on the orange ribbon.
- **Screen:** temperature readout shifted 18 → 15 cols, thermometer cx 99 → 102.

Result: PCB is now blue, white silkscreen is crisp and readable; GLB **462,528 B (451.7 KB)**, **12,167 triangles**, `PCB_Blue` present in materials, `back.png` and `stats.json` produced, bbox within tolerance.

Defects still visible after inspecting all four new shots:
- `GND` label overlapped the left mounting-hole ring; `SDA` label touched the right ring (top + iso views).
- `BREADBOX` bottom row (row 28) touched the thermometer stem top (row 28) in the top view.

### Iteration 2 — silkscreen / canvas polish (re-run, all 4 shots inspected)
Changes:
- Pin labels resized 1.5 → 1.4 mm and shifted inward: GND x −8.75 → −8.0, SDA x 8.75 → 8.0 (VCC/SCL unchanged at ±2.85); pin-1 triangle nudged 0.05 mm left/up.
- `BREADBOX` moved up one pixel row (15 → 14), giving a clean 1-pixel gap to the thermometer.

Result: all four pin labels clear the hole rings; title and thermometer separated; no new artifacts. All four shots (`iso`, `top`, `front`, `back`) inspected: no blocking defects.

---

## 3. Final checklist (against manager checklist + brief)

- [x] Blue PCB, 27 × 27 × 1.6 mm, rounded corners, beveled edges (verified blue in GLB + all renders)
- [x] Four corner mounting holes with silver plated rings
- [x] 4-pin 2.54 mm male header along +Y edge, x = −9, −3, +3, +9, y = 13.6 mm (Breadbox pin dots x = ±9/±3, y = 14, z = 0 line up)
- [x] Black header plastic base with pin separators; silver pins, smooth/chamfered
- [x] White pin labels GND, VCC, SCL, SDA — all legible in top view, clear of hole rings
- [x] Dark glossy glass panel ~26 × 14 mm, 1.4 mm thick, centred at y = −1, on thin silver bezel frame
- [x] Crisp 128×64-style emissive pixel matrix: "BREADBOX" (white), "24.6 C" (cyan), "SSD1306" / "I2C 0x3C" status bar, thermometer icon, "128x64 OLED", signal bars — legible in top and iso
- [x] Orange/brown FPC ribbon with fine gold traces folding from glass edge to PCB (fold clearly visible in iso and back)
- [x] Black SSD1306 driver IC with leads + pin-1 dot, 3.3 V LDO, SMD caps/resistors, PCB traces + vias
- [x] White silkscreen "0.96 OLED", "I2C 128x64", "3.3V LOGIC"
- [x] Named materials: PCB_Blue, PCB_Trace, Glass_Black, OLED_Pixel_Cyan/White/Dim, Bezel_Silver, FPC_Polyimide, FPC_Gold, Header_Plastic, Pin_Silver, Silkscreen_White, IC_Epoxy_Black, SMD_Cap_Tan, SMD_Terminal_Silver (15 materials)
- [x] No cameras, lights, images, animations or external textures in the GLB
- [x] Every GLB primitive has a material; every mesh imports cleanly on re-import
- [x] Base on Z = 0; bbox within ±2.0 mm of [27, 27, 4] (actual diff +0.0, +1.05, +1.75)

---

## 4. Final stats (from `stats.json`, measured on re-imported `model.glb`)

| Metric | Value | Budget / target | Status |
|---|---|---|---|
| Size (mm) | **27.00 × 28.05 × 5.75** | 27 × 27 × 4, ±2.0 mm | PASS (diff 0.00 / +1.05 / +1.75 mm) |
| Bbox min / max (mm) | min [−13.5, −13.5, 0.0] · max [13.5, 14.55, 5.75] | base Z = 0, centred X/Y | PASS |
| Triangles | **12,167** | 8k–40k (hard cap 60k) | PASS |
| GLB size | **462,528 B = 451.7 KB** | ≤ 700 KB | PASS |
| Objects / meshes | 70 / 70 | — | — |
| Materials | 15 named, 0 unmaterialed primitives | named Principled materials | PASS |
| Cameras / lights / images | 0 / 0 / 0 | none | PASS |
| GLB version | 2, declared length matches file size | loads after re-import | PASS |

**Renders (all from the re-imported GLB):** `shots/iso.png` (1200×900), `shots/front.png`, `shots/top.png`, `shots/back.png` (1100×800).
**Reproduce:** `blender -b --python assets/models3d/ssd1306-oled-i2c/generate.py`

---

## 5. Honest limitations

1. **Mounting-hole radius:** brief said "~2.2 mm radius"; modelled at **1.25 mm radius (Ø2.5 mm)** because a 2.2 mm radius at ±11.45 mm would cut through the 27 mm board edge. Ø2.5 mm visually matches the real 0.96″ module.
2. **Height 5.75 mm vs 4 mm target (+1.75 mm):** caused by the male header pins standing 2.35 mm above the 3.4 mm plastic strip. Within the ±2.0 mm tolerance but close to the limit.
3. **+Y bbox +1.05 mm:** black header plastic intentionally overhangs the +Y PCB edge by 1.05 mm (real modules do this); board itself is exactly 27 × 27 mm and centred.
4. **Screen is a fixed graphic:** 366 emissive quads forming a designed 128×64 layout (status bar, title, temperature, icon, bars). It is not a texture and cannot display arbitrary content; glyph set is limited to the characters used. Pixels sit 0.022 mm above an opaque glossy glass slab rather than behind a transparent cover.
5. **Silkscreen glyphs** use reduced curve resolution (`resolution_u = 2`) to meet the GLB budget — slightly faceted at extreme close-up, clean at QA/typical viewport scale.
6. **Header pins** are solid bars passing into the plastic strip; underside solder joints and any back-side silkscreen/pads are not modelled (underside is hidden by the ground plane in all QA views).
7. **Ribbon traces** are simplified straight gold strips along the swept fold (10 traces at 1 mm pitch), not a routed flex-circuit netlist.
8. `front.png` looks into the glass at a grazing angle, so the pixel art appears vertically compressed there — the top/iso shots are the reference for screen legibility.
