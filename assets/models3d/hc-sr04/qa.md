# HC-SR04 Ultrasonic Distance Sensor — 3D Model QA (`hc-sr04`)

**Sub-agent:** A03 · **Folder:** `assets/models3d/hc-sr04/` · **Verdict:** **PASS**

---

## 1. Reference facts (real component)

| Fact | Real HC-SR04 | This model |
|---|---|---|
| PCB | ~45 × 20 × 1.6 mm, deep royal-blue solder mask, rounded corners | 45.0 × 20.0 × 1.6 mm, `#0B2A90`, R 2.0 mm corners, 0.14 mm edge bevel |
| Transducers | 2 × Ø16 mm aluminium cans, ~12 mm tall, on front half | 2 × Ø16 mm (R 8.0 rim) × 12.0 mm, centres (−11, −2) and (+11, −2), Z 1.6 → 13.6 mm |
| Can face | Rolled silver rim, recessed dark mesh cap | Torus rolled rim, 0.98 mm recess, dark cavity, 7 concentric wire rings + 24 radial spokes + centre hub |
| Crystal | 16 MHz HC-49S oval metal can between the cans | Stadium prism 10.2 × 4.4 × 3.0 mm at (0, −0.2), flange + `16.000` marking, white corner brackets |
| Header | 4-pin 2.54 mm male header on +Y edge, pins ~15 mm total height | 4 pins at x = −17.7, −6.0, +6.0, +17.7 (y = 8.85), black bases, pins to Z = 15.0 mm |
| Pin labels | VCC, Trig, Echo, GND | White geometry silkscreen, 1.56 mm bold |
| Markings | "HC-SR04" + small descriptor | "HC-SR04" 2.20 mm bold + "Ultrasonic Sensor" 1.18 mm |
| Mounting holes | 4 corner holes (~3 mm) | Ø3.0 mm at (±20.5, ±7.2), through-cut with ENIG gold annular rings (R 1.68) |
| Other parts | IC, SMD passives, (sometimes trim pot) | MSOP-8 IC "78P153" at (−11.6, 8.2), 9 × 0603 passives, SOT-23, 7 vias, 9 trace segments, blue trim pot with brass slotted screw at (11.8, 8.35) |
| Catalog target bbox | 45 × 20 × 15 mm (±2.0) | **45.0 × 20.0 × 15.0 mm** (diff 0.00 / 0.00 / 0.00) |

All dimensions in mm. Blender +X right, +Y back, −Y front, +Z up, base on Z = 0, bbox centred on X/Y.

---

## 2. Iteration log

### Iteration 1 — first full build
**Inspected:** `iso.png`, `front.png` (first export), then `top.png`, `back.png` (after optimisation pass).

Defects found:
1. **Crystal warped** — the stadium outline points were ordered as a bow-tie (self-intersecting), so the HC-49S can rendered as a twisted blob and its `16.000` marking was obscured. *Blocking.*
2. **Title collided with pin labels** — `HC-SR04` (8.4 mm wide) ran straight into `Trig` and `Echo`, reading as one line `TrigHC-SR04Echo`. *Blocking.*
3. **Pin tips overshot bbox** — pin tip cone centred at Z = 14.90 with 0.55 depth gave max Z = 15.18 mm (bbox 45 × 20 × 15.18).
4. **Can groove ring rendered dashed** — ring was only 0.015 mm proud of the can wall, causing partial occlusion/z-fighting at grazing angles.
5. **Over budget** — GLB 1,233,936 B (1.18 MB) > 700 KB, 35,774 triangles > 35k, 209 nodes. Caused by unjoined parts, UV layers exported on every mesh, high torus/text resolution, and beveled boxes on tiny SMD/lead parts.

Changes made:
- Fixed `stadium_prism()` outline winding (CCW, non-self-intersecting).
- Pin tip moved to Z = 14.725 (top exactly 15.0).
- Groove ring enlarged to R 7.885 / depth 0.20 so it renders as a continuous dark line.
- Joined parts into 12 logical, named meshes (`PCB`, `Can_L`, `Can_R`, `Crystal_16MHz`, `Header_4Pin`, `IC_MSOP8`, `Trimpot`, `SOT23`, `SMD_Passives`, `PCB_Traces`, `Vias`, `Silkscreen`); removed all UV layers; lowered torus/text resolutions; removed bevels on small SMD bodies/caps, IC/SOT leads, trimpot legs; deeper PCB blue `#0B2A90`.
- Re-laid silkscreen: title 2.20 mm / max 7.25 mm wide, subtitle max 8.6 mm, pin labels 1.56 mm.

### Iteration 2 — optimised build
**Inspected:** all four PNGs (`iso`, `front`, `top`, `back`).

Result: bbox now 45.0 × 20.0 × 15.0 mm, 21,440 tris, GLB 622,488 B, crystal clean, title clear of labels.

Remaining defects found:
1. **Crystal brackets clipped the crystal** — bracket arms extended inward to x = ±2.03, overlapping the crystal flange/can shoulders (R 2.475) at the top brackets. *Minor but visible on close inspection.*
2. **`16.000` crystal marking low contrast** — light grey ink and small (0.82 mm) on bright metal.
3. **Side passives too close** to the bracket vertical arms (0.16 mm gap after bracket fix needed).

Changes made:
- Crystal flange shortened to 10.4 mm, crystal moved to y = −0.20; brackets moved to corners (±2.95, −0.20 ± 5.55) with 0.75 mm arms (clear of the can/flange by ≥ 0.16 mm).
- Side passives moved outboard to x = ±3.6.
- Crystal marking enlarged to 0.90 mm, resolution 2, ink darkened to `#262B30`.
- Subtitle nudged to y = 6.02 and title to y = 7.52 for clearance above brackets (subtitle y 5.61–6.43, title y 6.73–8.31, gap 0.30 mm).
- Crystal-bottom trace start adjusted to y = −5.42.

### Iteration 3 — final build
**Inspected:** all four PNGs (`iso`, `front`, `top`, `back`).

Result: no blocking or visible minor defects. Crystal reads as a clean oval HC-49S can with legible `16.000` marking, brackets frame it without contact, title/labels have clear spacing, cans have continuous groove lines, bbox exact, budgets met.

---

## 3. Final checklist (manager checklist for HC-SR04)

| Item | Result | Evidence |
|---|---|---|
| Deep blue PCB, 45 × 20 × 1.6 mm, rounded corners, base Z = 0 | PASS | `top.png`, `iso.png`; bbox Z min 0.0, X/Y ±22.5 / ±10.0 |
| Two large silver cans Ø16 mm × 12 mm, front half, x ≈ ±11, y ≈ −2 | PASS | rim outer R 8.0 tangent to y = −10; tops Z 13.6; `front.png` |
| Dark mesh caps recessed with visible fine grille | PASS | 0.98 mm recess, 7 wire rings + 24 radial spokes + hub; `iso.png`, `top.png` |
| Silver rolled rims + brushed-metal walls | PASS | Torus rim (R 7.3 / r 0.7), base bead, machined groove; `iso.png`, `front.png` |
| 16 MHz crystal between cans | PASS | HC-49S oval can with flange and `16.000`; `top.png`, `front.png` |
| Small IC, SMD passives, trim pot / inductor | PASS | MSOP-8 `78P153`, 9 × 0603, SOT-23, blue trimpot with brass slotted screw; `top.png` |
| 4-pin male header on +Y edge, pins to ~15 mm | PASS | x = −17.7, −6.0, +6.0, +17.7, y = 8.85, Z top 15.0; `back.png`, `top.png` |
| White labels VCC, Trig, Echo, GND next to pins | PASS | All legible in `top.png`, no overlap with rings/bases/title |
| White "HC-SR04" large + "Ultrasonic Sensor" small | PASS | `top.png`; measured bounds title x ±3.63, subtitle x ±4.23 |
| 4 mounting holes, 3 mm, near corners, outside can footprint | PASS | Ø3.0 at (±20.5, ±7.2); clearance to can edge ≥ 1.3 mm, to header base ≥ 0.02 mm, to labels ≥ 0.09 mm |
| Named materials | PASS | 23 named Principled materials (see stats) |
| Bevels / smooth cylinders | PASS | PCB edge bevel, 48-seg can walls, 56-seg rims, smooth shading by angle |
| No cameras / lights / external textures in GLB | PASS | GLB JSON: 0 cameras, 0 lights, 0 images, 0 textures; only `KHR_materials_clearcoat` |
| bbox 45 × 20 × 15 mm ± 2 mm | PASS | 45.0 × 20.0 × 15.0 mm, diff [0.0, 0.0, 0.0] |
| Triangles 8k–35k | PASS | 21,592 |
| GLB ≤ 700 KB | PASS | 627,052 B (612.4 KB) |
| Re-import renders from exported GLB | PASS | `finalize()` re-imports `model.glb`; shots in `shots/` |

---

## 4. Final stats (`stats.json`)

| Metric | Value |
|---|---|
| Part ID | `hc-sr04` |
| GLB size | 627,052 bytes (612.4 KB) |
| Triangles | 21,592 |
| Objects / meshes | 12 |
| Materials | 23 |
| Bbox min (mm) | [−22.5, −10.0, 0.0] |
| Bbox max (mm) | [22.5, 10.0, 15.0] |
| Size (mm) | **45.0 × 20.0 × 15.0** |
| Expected (mm) | [45, 20, 15] |
| Diff (mm) | [0.0, 0.0, 0.0] — within ±2.0: **true** |

Materials: `Aluminium_Brushed`, `Aluminium_Groove`, `Aluminium_RolledRim`, `Crystal_MarkingInk`, `ENIG_Gold`, `IC_EpoxyBlack`, `IC_LaserMarking`, `Mesh_Dark`, `Mesh_GrilleWire`, `Metal_CrystalCan`, `Metal_CrystalFlange`, `Metal_SilverPin`, `PCB_RoyalBlue`, `PCB_Trace`, `Plastic_Black`, `SMD_CeramicTan`, `SMD_ResistorBlack`, `Silkscreen_White`, `Solder_Tin`, `Trimpot_Blue`, `Trimpot_BrassScrew`, `Trimpot_SlotDark`, `Via_DarkHole`.

Scene nodes: `PCB`, `PCB_Traces`, `Can_L`, `Can_R`, `Crystal_16MHz`, `Header_4Pin`, `IC_MSOP8`, `Trimpot`, `SOT23`, `SMD_Passives`, `Vias`, `Silkscreen`.

---

## 5. Honest limitations

- **Header spread:** pins sit at x = −17.7, −6.0, +6.0, +17.7 (0.3 mm inboard of the −18 / −6 / +6 / +18 Breadbox pin dots) with individual 2.2 mm black insulator bases. A real HC-SR04 uses a single 4-pin 2.54 mm-pitch strip; the spread was chosen deliberately so Breadbox pin dots and wires line up.
- **No image/procedural textures:** "brushed" aluminium is a smooth metallic Principled material (roughness 0.30) plus rolled rim / base bead / groove geometry. The transducer mesh is a geometric grille (concentric wire rings + radial spokes over a recessed dark disc), not a woven cloth mesh.
- **Silkscreen and traces are geometry:** text uses Blender's built-in font rather than the real board's font; trace routing and via placement are decorative and not electrically accurate.
- **IC identity is generic:** an MSOP-8 package marked `78P153`; real HC-SR04 revisions vary (EM78P153, MAX232/TL074 charge-pump/op-amp front ends, etc.). The trim pot is a plausible clone-style addition (brief allowed "maybe").
- **Mounting holes slightly inboard in Y:** centres at (±20.5, ±7.2) so their ENIG rings clear the header insulators and can rims; diameter is 3.0 mm. In the top QA shot the studio ground shows through the open holes as light discs (correct for real through-holes).
- **Underside not detailed:** PCB bottom is plain blue (no bottom silkscreen, traces or solder joints); the QA views do not show it.
- **GLB extension:** `KHR_materials_clearcoat` is used for the PCB/trimpot coat (supported by Three.js GLTFLoader).
- **Render-only artifacts:** the light-grey ground plane visible around the part and the soft shadows are from the shared QA studio, not part of the GLB.

---

## 6. Files

- `generate.py` — build script (Blender 5.2.2, `blender_kit`)
- `model.glb` — exported model (612.4 KB, Y-up)
- `stats.json` — finalize stats
- `shots/iso.png`, `shots/front.png`, `shots/top.png`, `shots/back.png` — renders from the re-imported GLB
- `qa.md` — this report
