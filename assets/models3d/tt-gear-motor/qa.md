# QA — TT Yellow Gear Motor with 65 mm Wheel

- **Catalog id:** `tt-gear-motor` (agent A06, Wave 2)
- **Folder:** `assets/models3d/tt-gear-motor/`
- **Generator:** `generate.py` (Blender 5.2.2 LTS headless, shared `_lib/blender_kit.py` unmodified)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/front.png`, `shots/top.png`, `shots/back.png`, `qa.md`
- **Run command:** `blender -b --python assets/models3d/tt-gear-motor/generate.py 2>&1 | grep -E "FINALIZE_STATS|Error|Traceback|Saved"`

## 0. Manager QA follow-up — orientation correction (this revision)

The first accepted-looking build had the wheel **coaxial with the motor can** (wheel in the YZ plane, axle along X),
which reads as a direct-drive motor and is wrong for a real TT gearmotor. Per the manager's QA follow-up and the
reference dimension sheets (Xem Studio / Adafruit), the assembly was rebuilt to the real **right-angle** layout:

- Motor can + yellow gearbox run along **X** (motor can toward −X, yellow gearbox toward +X).
- The output shaft exits the **+Y side face** of the gearbox, perpendicular to the motor can; the Ø65 mm wheel
  lies in the **XZ plane** with its axle along **Y**, mounted on the +Y side of the gearbox.
- Gearbox width along Y is 22.5 mm; wheel thickness is 12.8 mm; side-by-side envelope is **Y = 36.0 mm**.
- Catalog target corrected from the physically impossible `[70, 26, 65]` to **`[70, 36, 65]` mm**;
  `finalize()` now uses `expected_bbox_mm=[70, 36, 65], tolerance_mm=2.5`.
- Measured bbox: **70.00 × 36.00 × 65.00 mm**, diff `[0.00, 0.00, 0.00]`, `bboxWithinTolerance: true`.
  (The old `bboxNote` / physical-target fields are no longer needed and were removed from `stats.json`.)

## 1. Reference facts

Checked against the Xem Studio TT gearmotor sheet (CC BY 4.0, captured 18 Dec 2026), the Adafruit 3777 TT-motor
dimension diagram (`cdn-shop.adafruit.com/product-files/3777/3777_diagram.jpg`), the BC Robotics TT gearmotor +
wheel photo (`bc-robotics.com/wp-content/uploads/2022/04/tt-gearmotor-with-wheel.jpg`) and supplier listings
(Adafruit, BC Robotics, GeeksValley, Einstronic).

| Item | Real TT gear motor + 65 mm wheel | This model |
|---|---|---|
| Gearbox | Yellow plastic, **37 × 22.5 × 18.5 mm** (X × Y × Z), rounded corners, moulded ribs/panels, 1:48 reduction | **37.0 × 22.5 × 18.5 mm** (x −12.0…+25.0, y −18.0…+4.5 including front panel/screws, z 21.5…40.0), bevel 1.6 mm; raised front panel frame + plate, 3 top + 3 bottom ribs, motor collar + seam ring |
| Motor can | 130-size brushed DC motor, **Ø18.5 × 33 mm**, coaxial with the gearbox along X, silver can, white end bell with 2 brass solder tabs | Ø18.5 mm (r 9.25) can coaxial with the gearbox at y = −6.25, z = 30.75; 19.4 mm visible can (x −32.6…−13.2) plus 2.8 mm yellow collar and 2.2 mm white end bell (≈23 mm visible; the rest of the 33 mm motor is inside the gearbox). Rolled seam ring, 2 dark vent slots, white nylon end bell, dark inner end cap, brass pin, 2 brass terminal tabs |
| Output shaft | Ø5.5 mm double-D shaft exits the **side** of the gearbox (perpendicular to the motor can); wheel presses straight onto it | Bearing boss Ø11.2 + shade boss Ø8.4 + brass bushing + Ø4.0 steel axle on the **+Y** gearbox side face at x = +2.5, z = 32.5, running along Y into the wheel hub |
| Marking | Moulded "TT" and ratio "1:48" on the yellow case | Dark-ink "TT" (4.6 mm), "1:48" (2.2 mm) and underline bar on the front (−Y) panel, reading left-to-right, not mirrored. (The +Y side is covered by the wheel, so no marking is wasted there.) |
| Screws | Case screws; brief asks 4–6 silver heads | **6** silver Phillips heads on yellow bosses: 4 on the front (−Y) face, 2 on the far (+X) end face |
| Wheel | **Ø65 mm** rubber tyre on a 6-spoke plastic hub, ~13 mm wide (brief: 12–14 mm); brief specifies a **white** hub | **Ø65.0 × 12.8 mm** wheel in the **XZ plane**, axle along **Y**, centre **x = +2.5, y = +11.4, z = 32.5** (tyre y 5.0…17.8): black rubber carcass ring (r 26.6…31.5) + 48 tread positions (lugs to r 32.5), white rim ring (r 21.6…27.4, 10.0 mm wide), dished 6-spoke hub (6 outer + 6 inner spokes), hub tube r 7.5 |
| Hub cap | Wheel press-fits on the double-D shaft; brief asks for a silver/white axle hub cap | White hub flange (r 9.0) + silver washer (r 5.6) + silver hex nut (r 4.4) + steel axle tip (r 1.8, reaches y = +18.0) |
| Leads / connection | Two leads (+ red, − black) from the end-bell tabs; 2-pin breadboard connection | Red + black leads (r 0.62 mm) from the brass tabs down to the base plane, running to a white 2-pin header at the Breadbox pin dots **M+ (0, −10, 0) / M− (8, −10, 0)**: housing x −1.7…+9.7, y −12.0…−7.4, z 0…4.6; sockets/pins at x = 0 and 8, z = 2.3 |
| Materials | Yellow plastic, white plastic, black rubber, silver steel, dark plastic, brass, red/black wire | 17 named Principled materials: Gearbox Yellow, Gearbox Yellow Shade, Gearbox Seam, Marking Ink, Wheel White Plastic, Connector White Nylon, Tyre Rubber Black, Rubber Tread, Motor Can Steel, Motor Cap Steel, Motor End Cap Dark, Brass Terminal, Bushing Brass, Steel Axle, Screw Silver, Wire Red, Wire Black |

### Layout and the 70 mm envelope

- **X:** motor end at x = −35.0, gearbox x −12.0…+25.0 (37 mm), wheel x −30.0…+35.0 → total **70.0 mm**.
- **Y:** gearbox core y −17.0…+4.5 with front panel/screws out to y = −18.0; 0.5 mm clearance gap; wheel
  tyre y +5.0…+17.8; hub cap out to y = +18.0 → total **36.0 mm**, centred.
- **Z:** wheel bottom lugs at z = 0.0, wheel top lugs at z = 65.0; gearbox/motor body sits at z 20.95…40.43
  (it hangs above the ground plane, supported by the wheel, exactly like the real part).
- **Why the visible motor+gearbox body is 60.9 mm, not 70 mm:** a real 70 mm body plus a Ø65 mm wheel mounted
  side-by-side is ~85–90 mm long overall. With the catalog envelope fixed at X = 70 mm and the wheel centre at
  x ≈ +2.5 (so the round Ø65 wheel fits flush with the +X edge), the body has to share the 70 mm envelope. The
  model keeps the real 37 mm gearbox and the real Ø18.5 mm motor (33 mm long, ~10 mm seated inside the gearbox,
  ~23 mm visible), with the wheel overhanging the gearbox's far end by ~9 mm — the same visual relationship as
  the real product, compressed into 70 mm. Pushing the body to a full 70 mm inside this envelope would force the
  output boss into the motor-side corner of the gearbox side face (it would hang off the edge).

## 2. Iteration log (orientation rework)

### Iteration 1 — full rework to the right-angle layout (19,090 tris, GLB 505,164 B, 17 objects)

Rewrote the wheel in the XZ plane (spokes, tread lugs, rim, hub cap rotated onto the Y axle), rebuilt the yellow
gearbox to 37 × 22.5 × 18.5 mm with a +Y-side bearing boss, the motor as a Ø18.5 mm can on the same X axis, and
the connector/wires unchanged at the pin dots. First run: **bbox 70.0 × 36.0 × 65.0 mm, diff [0, 0, 0],
`bboxWithinTolerance: true`**, 19,090 tris, 505,164 B.

Inspected all four fresh PNGs plus 12 zoom crops (gearbox panel, motor end, wheel, connector, top gap, end bell,
hub, etc.). Confirmed correct:

- Right-angle layout reads immediately as a TT gearmotor: motor can → yellow gearbox → wheel on the +Y side, with
  the wheel in the XZ plane, round (72-segment ring), Ø65 mm, 12.8 mm wide, 6 dished white spokes, hub cap.
- Wheel clears the gearbox: 0.5 mm axial gap between the gearbox +Y face (y = 4.5) and the tyre inner face
  (y = 5.0); the Ø11.2 boss sits fully on the flat part of the gearbox side face and never reaches wheel geometry
  (rim starts at y = 6.4, hub tube at y = 7.0, rim inner radius 21.6).
- Front view shows the classic composition: silver motor can on the left, yellow "TT / 1:48" gearbox with 4 screws,
  big white 6-spoke wheel behind; back view shows the wheel face, hub cap, motor end bell and brass tabs; top view
  shows the side-by-side gearbox + wheel layout with the boss bridging to the wheel; iso view reads cleanly.
- Connector sits on the base plane at M+ (0, −10, 0) / M− (8, −10, 0); red/black wires enter its left side and
  do not poke through the housing; tread lugs crisp; no floating or intersecting parts found.

Defects recorded in the Iteration-1 renders:

| # | Defect found in renders | Fix in `generate.py` |
|---|---|---|
| D1 | The underline bar under "1:48" was coplanar with the front panel plate face (bar front y = −17.90 = plate face y = −17.90), so it was invisible / z-fighting in `front.png` and `iso.png` | Bar moved to y = −17.86 with 0.14 mm thickness → front face at y = −17.93, 0.03 mm proud of the plate; clearly visible as a dark underline in both views |
| D2 | The brass rear pin was coplanar with the dark end-cap front face (both at x = −35.0), producing a gold crescent z-fight artefact in `back.png` | Dark cap front moved to x = −34.94 (centre −34.69, depth 0.5); brass pin spans x −35.0…−34.86 (0.06 mm proud of the cap); now renders as a clean brass disc, still sets X min = −35.0 |

### Iteration 2 — fixes applied, re-run and inspected (final)

Re-ran the generator: identical geometry counts and bbox (**19,090 tris, 505,164 B, 17 objects, 70.0 × 36.0 ×
65.0 mm, diff [0, 0, 0]**). Inspected all four new PNGs and 3× zoom crops of the front panel and the motor end bell:

- `front.png`: "TT", "1:48" and the underline bar are crisp and readable; 4 front screws and 2 end-screw heads
  peeking at the right edge; wheel behind reads round with 6 spokes.
- `iso.png`: underline bar now visible; gearbox ribs, panel, collar/seam, motor can, wheel and connector clean.
- `top.png`: wheel bar with tread blocks above the ribbed gearbox top; boss peeking between gearbox and tyre;
  motor end bell and seam ring clean.
- `back.png`: wheel face, hub cap (flange, washer, hex nut, axle tip), white end bell with clean brass pin on the
  dark cap and two brass tabs feeding the red/black wires; yellow gearbox peeking behind the wheel.
- GLB re-parsed from disk: 17 nodes / 17 meshes / 17 single-primitive meshes, 17 materials, POSITION + NORMAL only,
  0 cameras / images / textures / animations / skins. World-space bbox from the node transforms + accessor
  min/max: glTF (Y-up) X −3.5…+3.5, Y 0…+6.5, Z −1.8…+1.8 (cm) → Blender-space X −35…+35, Y −18…+18,
  Z 0…65 mm, size 70.0 × 36.0 × 65.0 mm.

No blocking defects remain.

## 3. Final checklist

| Check | Result |
|---|---|
| Motor can + gearbox along X, motor toward −X, gearbox toward +X | PASS (motor x −35…−12, gearbox x −12…+25, wheel x −30…+35) |
| Wheel in XZ plane, axle along Y, on the +Y side of the gearbox | PASS (wheel centre x = +2.5, y = +11.4, z = 32.5; spans y 5.0…18.0) |
| Wheel thickness 12–14 mm, tyre Ø65 mm, wheel centre x ≈ +2.5, z = 32.5 | PASS (12.8 mm wide, Ø65.0 mm, centre x = +2.5, z = 32.5) |
| Gearbox 37 × 22.5 × 18.5 mm, rounded edges | PASS (37.0 × 22.5 × 18.5 mm incl. front panel/screws; core 21.5 mm + 1.0 mm front detail; bevel 1.6 mm) |
| Gearbox detail: ribs, panels, 4–6 silver screws, bearing boss at axle exit, "TT" / "1:48" | PASS (3 top + 3 bottom ribs, raised front panel, 4 front + 2 end Phillips screws, +Y boss/bushing/axle, crisp "TT / 1:48" + bar) |
| Motor can Ø18.5 mm, white end bell, dark cap, brass tabs | PASS (Ø18.5 can, seam ring, 2 vents, white nylon end bell, dark inner cap + brass pin, 2 brass terminal tabs) |
| White 6-spoke dished wheel hub, black rubber tread | PASS (white rim + 6 outer + 6 inner spokes + hub tube; black carcass + 48 tread positions) |
| Wheel must be round and not intersect the gearbox | PASS (72-segment ring; 0.5 mm gap; boss r 5.6 clears rim/hub; only bushing/axle enter the hub bore) |
| 2-pin connector / wires near M+ (0, −10, 0) / M− (8, −10, 0) | PASS (white 2-pin housing x −1.7…+9.7, y −12.0…−7.4, z 0…4.6; sockets/pins at x = 0 and 8; red/black leads from motor tabs, no poke-through) |
| Named materials (yellow, white, rubber, silver, dark, brass/steel, red/black wire, screws) | PASS (17 named Principled materials; clearcoat on yellow plastic via `KHR_materials_clearcoat`) |
| Bevel edges, smooth cylinders | PASS (all major bodies beveled; 48–72 segment wheel/motor cylinders; tread blocks intentionally un-bevelled, see limitations) |
| No cameras / lights / textures / images in GLB | PASS (verified from GLB JSON: 0 / 0 / 0 / 0) |
| Base at Z = 0, bbox centred X/Y | PASS (min Z = 0.0; X −35.0…+35.0; Y −18.0…+18.0) |
| Budgets: 12k–45k tris, GLB ≤ 900 KB (hard) | PASS (**19,090 tris**, **505,164 B = 493.3 KiB**) |
| Bbox vs. updated target 70 × 36 × 65 mm, ±2.5 mm | PASS (diff 0.00 / 0.00 / 0.00 mm → `bboxWithinTolerance: true`) |

## 4. Final stats (from `stats.json`, measured on the re-imported GLB)

| Metric | Value |
|---|---|
| Size (X × Y × Z) | **70.00 × 36.00 × 65.00 mm** |
| Bbox min / max (mm) | [−35.00, −18.00, 0.00] / [35.00, 18.00, 65.00] |
| Expected bbox | [70.0, 36.0, 65.0] mm, tolerance ±2.5 mm |
| Bbox diff | [0.00, 0.00, 0.00] mm → **within tolerance = true** |
| Triangles | **19,090** (budget 12,000–45,000) |
| GLB size | **505,164 bytes (493.3 KiB / 505.2 KB)** (budget ≤ 900 KB) |
| GLB layout | JSON 16,124 B + BIN 489,012 B; 17 nodes / 17 meshes / 17 primitives |
| Meshes / objects | 17 (one merged mesh per material: `TT_<Material>`) |
| Materials | 17 named Principled materials |
| Vertex attributes | POSITION + NORMAL only (no TEXCOORD, no colours) |
| Textures / images / cameras / lights / animations | 0 / 0 / 0 / 0 / 0 |
| Renders | `shots/iso.png` (1200×900), `front.png`, `top.png`, `back.png` (1100×800), rendered from the re-imported GLB |

## 5. Honest limitations

- **Visible body length is 60.9 mm inside the 70 mm X envelope.** A real 70 mm body + Ø65 mm wheel side-by-side
  would be ~85–90 mm overall; with the catalog X = 70 mm and wheel centre x ≈ +2.5 (round wheel flush with the
  +X edge), the body shares the envelope. Gearbox (37 mm) and motor (Ø18.5 × 33 mm, ~10 mm inside the gearbox,
  ~23 mm visible) are real sizes, and the wheel overhangs the gearbox far end by ~9 mm as on the real product.
- **Output boss position on the gearbox side.** The boss/shaft sits at x = +2.5 (14.5 mm from the gearbox's
  motor-side edge, 22.5 mm from the far edge). The real shaft is closer to the far end (~14 mm from the far edge);
  matching that exactly would require the gearbox to sit at x −20.5…+16.5 with only 14.5 mm of visible motor, or
  moving the wheel centre to ~x +11 (which would break the 70 mm bbox). The chosen split keeps the manager's
  wheel centre and a balanced motor/gearbox look; the boss is hidden behind the gearbox/wheel in all four QA views.
- **Gearbox width 22.5 mm includes the front panel and screw heads** (core box 21.5 mm) so the overall Y stays
  exactly 36.0 mm centred.
- **White hub per brief.** Many real TT wheels have a yellow hub; the model uses the brief's white hub/spokes
  with a black tyre. The hub cap (flange + washer + hex nut + axle tip) is a stylised interpretation; a real
  wheel press-fits onto the Ø5.5 mm double-D shaft without a nut.
- **Tread pattern is stylised.** Straight full-width ribs alternating with split shoulder blocks (48 positions,
  72 blocks), not the chevron pattern of the reference photo. The 72 tiny blocks are un-bevelled to save ~2.3k
  tris; they still read as crisp moulded rubber. Wheel width is 12.8 mm (brief 12–14 mm; some real tyres are wider).
- **Motor end bell is a blend of variants:** white nylon ring + dark inner cap + brass pin + two brass tabs
  (the brief asked for a dark end cap and white plastic end-cap detail; real motors are usually all-white or
  all-black end bells). The motor can is modelled only where visible; the ~10 mm seated in the gearbox is omitted.
- **Body floats above the base plane** (lowest body point z ≈ 20.95 mm): the wheel touches Z = 0 and supports the
  motor, as on a real rover; the connector sits on Z = 0 under the gearbox front, with the leads running along
  the ground.
- **Wires are fixed geometry** from the brass tabs to the white 2-pin header at the catalog pin dots; the header
  is not a separate rigged part. Real motors usually ship with bare tabs or loose 200 mm leads.
- **Text is dark-ink geometry** (extruded 0.10 mm, sitting 0.04 mm proud of the panel plate) on the front panel
  only; the +Y side is hidden by the wheel, so it carries no marking.
- **Shading:** EEVEE shows slight ray-tracing grain on the white plastic in shadowed areas of the QA renders
  (render artefact, not geometry). The GLB uses `KHR_materials_clearcoat` for the yellow plastic coat (supported
  by three.js `GLTFLoader`).
- **No underside detail** (gearbox bottom mirrors the ribbed top); not visible in the four QA views.

## 6. Verdict

**PASS** — the model now shows the real TT right-angle gearmotor: silver Ø18.5 mm motor can toward −X, yellow
37 × 22.5 × 18.5 mm gearbox toward +X with bearing boss on its +Y side, and the Ø65 mm white-hub / black-tread
wheel in the XZ plane mounted on that side shaft. Bbox is exactly **70.0 × 36.0 × 65.0 mm** (diff [0, 0, 0],
within tolerance), GLB is **505,164 B (493 KiB)** with **19,090 triangles** in 17 material-merged meshes, no
cameras/lights/textures, all four QA renders clean after two inspected iterations.
