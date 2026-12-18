# QA — `sg90-servo` (TowerPro SG90 9g micro servo)

**Agent:** A04 (3D modelling specialist) · **Folder:** `assets/models3d/sg90-servo/` · **Status:** **PASS**

| Artifact | Path |
|---|---|
| Generator | `assets/models3d/sg90-servo/generate.py` |
| GLB (re-imported for QA renders) | `assets/models3d/sg90-servo/model.glb` |
| Stats | `assets/models3d/sg90-servo/stats.json` |
| QA renders (from re-imported GLB) | `assets/models3d/sg90-servo/shots/{iso,front,top,back}.png` |
| This report | `assets/models3d/sg90-servo/qa.md` |

Run command:

```bash
blender -b --python assets/models3d/sg90-servo/generate.py 2>&1 | grep -E "FINALIZE_STATS|Error|Traceback|Saved"
```

---

## 1. Reference facts (real TowerPro SG90, commonly cited specs)

- **Class:** 9 g micro hobby servo, plastic gear train, analogue control, ~180° travel.
- **Case:** translucent blue plastic, two clam-shell halves with a seam around mid-height; four small Phillips case screws on the top cover; snap-fit latches at the seam.
- **Body:** ~22.8 × 12.2 × 22.5 mm (W × D × H); with mounting tabs ~32.5 mm across. Tabs are ~2.5 mm thick, sit near the top of the case, each with one through-hole for an M2 screw (real hole ≈ 2 mm dia; brief asked for ≈ 2 mm radius).
- **Top:** raised circular gear boss over the output gear, white/cream 21-tooth output spline with brass bushing; white plastic 4-arm cross horn (~20 mm across, ~4 mm wide arms, rounded ends with small holes near the tips) pushed onto the spline and held by a small silver centre screw.
- **Electronics/lead:** 3-wire lead — **brown = GND, red = VCC (4.8–6 V), orange = signal** — ending in a black 3-pin, 2.54 mm pitch DuPont-style female connector (~7.5 × 2.5 × 5 mm) with three silver pins. Lead exits the bottom of the rear (+Y) face through a strain-relief grommet.
- **Typical uses:** Breadbox IoT kit actuator (SIG / VCC / GND pin dots).

---

## 2. Design decisions for the Breadbox bbox

Target bbox: **32.5 (X) × 12 (Y) × 30 (Z) mm**, tolerance ±2.0 mm, base Z = 0, bbox centred on X/Y.

A physically complete SG90 (12.2 mm deep body + 20 mm horn + DuPont connector behind it) cannot fit a 12 mm Y bbox. The model resolves this as follows:

| Item | Real / brief | Model | Why |
|---|---|---|---|
| Body W × D × H | 22.8 × 12.2 × 22.5 | 22.8 × 9.55 × 22.5 | depth trimmed for the Y budget |
| Mounting tabs | 5 × 12 × 2.5, reach x = ±16.25 | 5.45 × 9.55 × 2.5, x = ±16.25, hole r = 1.75 | X span exact (32.5); tabs flush with body depth |
| Output shaft | offset from body centre | (0, 0) at bbox centre | brief: “x = 0, near centre”; frees Y budget |
| Gear boss | ~9 mm dia | 7.1 mm dia (2 steps) + shoulder ring + brass bushing | fits behind shaft without overhanging the case |
| Spline | white, ~21 teeth | 21-tooth fluted prism, r 1.97–2.22, brass bushing ring | |
| Horn | 4-arm, ~20 mm across, 4 mm arms | 4-arm X-pose (45°), 15.2 mm across, 3.5 mm arms, hollow rounded tips + holes, hub + collar + silver centre screw | a cross of tip radius R and half-width hw always spans ≥ (R+hw)/√2 in Y; 45° X-pose minimises it |
| Lead | 25 cm ribbon, flat exit | short 3-wire lead from a grommet at bottom-back-left, stacked vertically, fanning into the connector rear entries | Y budget leaves only ~1.2 mm between body and connector |
| Connector | 7.5 × 2.5 × 5, 3 pins | 7.6 × 1.72 × 5.0, 3 × 2.54 mm-pitch silver pins (tips y ≈ +6.7, z = 2.5), latch bump, side ribs, entry collars, pin windows | sits on Z = 0 directly behind the body near the Breadbox dots |
| Markings | “SG90” / “9g” | white mesh text on front and back faces, moulded light-blue “9g” on top reading left-to-right along +X | geometry only, no textures |

Pin mapping follows Breadbox's dots: **orange (SIG) → −X pin (−2.54)**, **red (VCC) → centre pin (0)**, **brown (GND) → +X pin (+2.54)**.

---

## 3. Iteration log (inspected PNG iterations)

### Iteration 1 — first build
- **Result:** `BUILD_BBOX size = [32.50, 16.98, 29.83]`, GLB 676,612 B, 21,600 tris.
- **Inspected:** `iso.png`, `front.png`, `top.png` (back render was lost when the environment restarted; re-run detached).
- **Defects found:**
  1. **Horn arm missing / broken geometry (blocking):** top and iso views showed only 3 arms. Debug showed `Servo_Horn` bbox `x −7.71…6.42, y −8.49…8.11`; boolean cuts on the *joined* overlapping shells deleted the outer half of the 34° arm. Cause: `EXACT` boolean applied to a join of interpenetrating boxes/cylinders.
  2. **Bbox Y = 16.98 mm (blocking, +4.98 vs target):** my trig only used the arm centreline (`R·sinθ + hw·cosθ`) and ignored that a rotated “+” cross has its *other* arm near the Y axis (true Y half-extent `max(R·sinθ + hw·cosθ, R·cosθ + hw·sinθ)`); minimum is at 45°: `(R+hw)/√2`.
  3. **Horn hub oversized:** r = 3.55 hub + 2.25 collar + 1.45 screw read chunky in top/front.
  4. **GLB weight near cap:** 676 KB (text meshes 1804 tris each, heavy bevelled rings: `Gear_Boss_Ring` 1152 tris, `Spline_Bushing` 960 tris).
  5. Tab root gussets slightly blocky in front view.

### Iteration 2 — clean horn + bbox fix
- **Changes:**
  - Arm holes are now cut in each arm **box before joining** (clean manifolds); rounded tips are hollow rings (`K.ring`, outer = arm half-width, inner = hole radius) sharing the hole axis; no boolean after join.
  - Horn changed to a symmetric **X-pose at 45°**, trimmed to **15.2 mm across** (R = 7.6, hw = 1.75, holes r = 0.62 at r = 5.85); shaft moved to **(0, 0)**; gear boss 7.1 mm dia.
  - Body depth 9.55 mm, tabs flush with body; hub r = 3.0, collar 1.9, screw 1.30.
  - Text replaced by a local low-res (`resolution_u = 3`) mesh text helper; rings rebuilt with fewer segments and no bevel (text/ring tri counts roughly halved).
  - Connector/cable chain tightened (grommet 0.42 protrusion, connector 1.72 mm thick, pins 0.42).
- **Result:** `size = [32.50, 13.34, 29.85]` (diff 0.00 / +1.34 / −0.15, **within tolerance**), 15,400 tris, GLB 507,872 B.
- **Inspected:** all four PNGs.
- **Defects found:**
  1. **Wires/grommet invisible in back view (blocking):** the 5 mm-tall connector sat directly behind the centred grommet and completely occluded the 1.2 mm wire fan from the elevated back camera; the connector looked glued to the back face with no cable.
  2. **Wires barely visible in top view:** only a tiny red/orange sliver between body and connector (partly under the horn).
  3. No other visual defects (horn, body, tabs, screws, markings, boss, spline all clean).

### Iteration 3 — offset grommet (wrong side)
- **Changes:** grommet moved to the back-**right** (`x = +5.4`) with the three wires stacked vertically and fanning into the pins without intersection.
- **Result:** 17,192 tris, GLB 550,952 B, bbox unchanged.
- **Inspected:** `back.png`, `top.png` (+ iso/front unchanged).
- **Defects found:**
  1. **Grommet still hidden in back view (blocking):** the QA back camera sits at az 218° (back-**left**), so a grommet on the +X side projects behind the connector; only a small red/orange sliver peeked past the connector's edge. (Top view improved slightly.)

### Iteration 4 — geometry final (grommet on back-left, lanes reordered)
- **Changes:**
  - Grommet moved to `x = −5.4` (raw), so it is unobstructed from the back-left QA camera.
  - Vertical wire stack reordered **orange (top, z = 2.52) → red (middle, 1.80) → brown (bottom, 1.10)**, ending at pins −2.54 (SIG), 0 (VCC), +2.54 (GND). Top wire always terminates at the nearest pin, so the tubes never intersect; verified numerically on the sampled Catmull-Rom curves: min pair distance **0.615 mm** > wire diameter 0.60 mm.
  - Connector rear entry collars, latch, ribs, pin windows and pins follow the connector.
- **Result:** `size = [32.50, 13.34, 29.85]`, **17,192 tris**, **GLB 551,180 B (538.3 KiB)** (after iteration 5 re-run), `bboxWithinTolerance: true`.
- **Inspected:** all four PNGs.
- **Findings:** grommet + orange/red/brown wires now clearly visible in `back.png` curving into the connector; connector + 3 pins visible in `top.png` and `back.png`; iso/front unchanged and clean. No blocking defects remain.

### Iteration 5 — manager QA follow-up: top-face marking orientation
- **Reported defect (manager QA):** in `shots/top.png` the top-face moulded marking read rotated/backwards ("06DS" / reversed "9g"); front-face "SG90 9g" was fine.
- **Cause:** `Marking_9g_Top` was placed with `rot=(0, 0, 90)`, so the text ran along +Y (bottom-to-top in the top view) and read as a rotated/backwards glyph from above.
- **Fix:** `Marking_9g_Top` is now unrotated (`rot=(0, 0, 0)`), size 2.0 mm, at raw `(-6.9, BODY_YC, BODY_TOP + 0.035)` — it reads left-to-right along +X between the two left top screws, clear of the screws, boss and edges. No other geometry changed.
- **Result:** `size = [32.50, 13.34, 29.85]` (unchanged), **17,192 tris** (unchanged), **GLB 551,180 B (538.3 KiB)**, `bboxWithinTolerance: true`.
- **Re-inspected:** `top.png` — top-face "9g" now reads correctly left-to-right (upright "9" then "g", same reading direction as the front marking); `iso.png` — top "9g" sits neatly left of the gear boss and reads correctly from the iso angle; no new clipping or overlaps. `front.png` / `back.png` re-rendered by the same run and unchanged.

---

## 4. Final checklist (manager's SG90 checklist + brief)

| Item | Status | Evidence |
|---|---|---|
| Blue translucent-looking body | ✅ | Two-tone clear-coated blue shells (lighter top / deeper bottom) + dark seam band read as glossy moulded plastic (opaque, see limitations) |
| Case seam line | ✅ | Recessed dark-blue band at z ≈ 10.9 mm + 4 snap-fit latches on the sides (visible in iso/front) |
| Four corner case screws | ✅ | 4 silver Phillips screws in dark recesses on the top cover, rotated slots |
| Two mounting tabs at top of body | ✅ | z 16.0–18.5, 2.5 thick, reach x = ±16.25; root gussets under tabs |
| Round screw holes through tabs | ✅ | r = 1.75 mm through-holes + dark chamfer rings; ground visible through holes in top view |
| Raised top gear housing | ✅ | 2-step boss at (0, 0), shoulder ring, brass bushing |
| Silver/white output spline | ✅ | 21-tooth fluted white spline between bushing and horn hub |
| White 4-arm horn, cross shape, rounded ends, tip holes | ✅ | X-pose at 45°, 4 arms, hollow rounded tips, 4 tip holes, hub + collar |
| Silver centre screw on horn | ✅ | Pan-head silver screw with cross slot; Z max = 29.85 mm |
| 3-wire lead brown / red / orange | ✅ | Three smooth tube meshes with separate named materials, visible in back/top views |
| Wire exit on bottom-back edge | ✅ | Dark-blue grommet with 3 crimp sleeves at bottom-back-left |
| Black 3-pin DuPont connector ~7.5 × 2.5 × 5 mm | ✅ (1.72 mm thick) | 7.6 × 1.72 × 5.0 shell, latch bump, grip ribs, 3 entry collars, 3 pin windows |
| 3 silver pins | ✅ | 3 square silver pins at 2.54 mm pitch, tips at y ≈ +6.7 mm (final coords), z = 2.5 |
| “SG90” / “9g” marking | ✅ | White “SG90” + “9g” on front, “SG90” on back (reads correctly, not mirrored), moulded “9g” on top reading left-to-right along +X (fixed in iteration 5; verified in `top.png`) |
| Bevels, smooth cylinders | ✅ | All shells/tabs/connector beveled; cylinders 16–48 segments, angle-based smoothing |
| Named materials | ✅ | 18 `SG90_*` Principled materials (blue case ×4, white horn, white spline, silver, brass, slot, brown/red/orange wire, black connector, rib, recess, grommet, markings ×2) |
| No cameras / lights / textures | ✅ | GLB JSON: 65 mesh nodes, 0 cameras, 0 images/textures, only optional `KHR_materials_clearcoat` |
| Bbox within ±2 mm of 32.5 × 12 × 30 | ✅ | 32.50 × 13.34 × 29.85 → diff 0.00 / +1.34 / −0.15 |
| Triangles 8k–35k | ✅ | 17,192 |
| GLB ≤ 700 KB | ✅ | 551,180 bytes = 538.3 KiB (551.2 KB decimal) |
| Base on Z = 0, bbox centred X/Y | ✅ | bboxMin [−16.25, −6.67, 0.00], bboxMax [16.25, 6.67, 29.85] |

---

## 5. Final stats (`stats.json`, from re-imported GLB)

| Metric | Value |
|---|---|
| Part ID | `sg90-servo` |
| Size (mm) | **32.50 × 13.34 × 29.85** (expected 32.5 × 12 × 30) |
| Bbox diff (mm) | 0.00 / +1.34 / −0.15 → within ±2.0 ✅ |
| Bbox min / max (mm) | [−16.25, −6.67, 0.00] / [16.25, 6.67, 29.85] |
| Triangles | **17,192** |
| Vertices | 13,456 |
| Mesh objects / nodes | 65 / 65 |
| Materials | 18 (all `SG90_*`) |
| GLB size | 551,180 bytes (538.3 KiB) |
| Cameras / lights / textures | none |
| Renders | `shots/iso.png`, `shots/front.png`, `shots/top.png`, `shots/back.png` (1200×900 iso, 1100×800 others) |
| GLB validation | header/declared length OK, glTF 2.0, re-imported by `finalize()` renders without errors |

---

## 6. Honest limitations

1. **Y size is 13.34 mm, not 12.0 mm** (+1.34 mm, inside the ±2 mm gate). Fitting the connector and a 4-arm horn into 12 mm was geometrically impossible without shrinking them.
2. **Scaled-down features vs a real SG90:** body depth 9.55 mm (real 12.2), tabs 9.55 mm deep (real ~12.2), horn 15.2 mm across with 3.5 mm arms (real ~20 mm, ~4 mm), gear boss 7.1 mm dia (real ~9 mm), DuPont shell 1.72 mm thick (real ~2.5 mm), tab holes 3.5 mm dia (brief said ~2 mm radius / 4 mm dia — reduced for wall thickness on the 5.25 mm tab). Output shaft is at the bbox centre instead of the real offset.
3. **Lead is a stub, not a 25 cm cable:** only ~1 mm of wire is visible in the gap between the body and the connector; wires exit the grommet stacked vertically (orange/red/brown top-to-bottom) and fan into the connector. This was chosen over crossing/tangling tubes.
4. **Connector/pin-dot alignment:** connector is centred at x = 0, width 7.6 mm, pins at x = −2.54 / 0 / +2.54, tips y ≈ +6.7 mm, z = 2.5 mm. Breadbox dots at (−8, 6, 0), (0, 6, 0), (8, 6, 0) sit beside/behind the connector rather than on the pins (a real 3-pin DuPont is only 7.6 mm wide).
5. **Not truly translucent:** the case is opaque blue with clearcoat and two-tone shells (no alpha/transmission), avoiding GLB blend-sorting artefacts; no internal gears/motor are modelled.
6. **Horn pose is symmetric 45° X-pose** (not an arbitrary angle) because that is the only orientation that minimises Y footprint; only the 4-arm horn is modelled (no single-arm/2-arm accessories).
7. **Markings are simplified:** “SG90” / “9g” only; no “TowerPro” logo or microtext; text is mesh geometry, not a texture; back marking reads correctly.
8. **Wires are hidden in the iso and front shots** because the connector sits behind the body; they are verified in `back.png` and `top.png`.
9. **Boolean-free horn join:** the horn is a union of touching (not welded) shells (arm boxes + hollow tip rings + hub) — visually seamless, but not a single watertight manifold.

---

## 7. Verdict

**PASS** — all four QA renders inspected across five build iterations (four after the final geometry rework), including the manager-QA follow-up that re-oriented the top-face “9g” marking so it reads left-to-right in `top.png`; all blocking defects fixed, bbox within ±2 mm, triangle and GLB budgets met, no cameras/lights/textures, and the model reads as a blue TowerPro SG90 with tabs, top screws, gear boss, spline, white 4-arm horn with centre screw, 3-wire lead and black 3-pin connector.
