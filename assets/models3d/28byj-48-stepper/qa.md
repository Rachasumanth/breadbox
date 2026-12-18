# QA — 28BYJ-48 Geared Stepper Motor (`28byj-48-stepper`)

- **Batch:** batch-09 · **Archetype:** `stepper_28byj`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Spin_Z_Gear`, `ANIM_Spin_Z_GearHub`, `ANIM_Spin_Z_Shaft`, `ANIM_Spin_Z_Tooth_0` … `ANIM_Spin_Z_Tooth_11` (all rotate together around Z)
- **QA iterations:** 3 (initial build → full rebuild tweak → mounting-hole/bbox fix)

## Stats (from re-imported GLB)
- Size: **33 × 28.98 × 27 mm** vs target [33, 30, 27] mm → diff [0.0, -1.02, 0.0] mm · within tolerance: **True**
- Triangles: **9172** · GLB: **312 KB** · objects: 41
- Materials: Hole_Dark, Ink_#2A2F36, JST_Slot, JST_White, Metal_Silver, Stepper_Blue, Stepper_HoleRing, Stepper_Seam, Stepper_Shaft, Stepper_Steel
- No cameras, lights, images or textures.

## Defects found → fixes
1. **5-pin connector was buried inside the blue body** — only the corner of a white box and 2 of 5 pins showed; it read as a loose block on the ground.
   → Rebuilt as a proper white 5-pin JST connector on a blue boss at the front of the housing, with 5 dark socket openings + metal contacts and a latch, clearly visible in iso/top/front.
2. **Mounting tabs read as detached blue cubes** buried in the shell, and had no screw holes.
   → Rebuilt two mounting ears on ±X (`x = ±14.25`, 4.5 × 9.0 × 3.4 mm) with gussets, steel-rimmed screw holes; overall width is exactly 33 mm.
3. **Gear was a static white cube** and only the shaft carried `ANIM_Spin_Z`; shaft was also 1.4 mm too tall.
   → Replaced with a 12-tooth white gear + hub + shaft, all named `ANIM_Spin_Z_*` so gear and shaft spin together; total height trimmed to exactly 27.0 mm.
4. **Mounting-hole rings poked past the tab edge** in iteration 2 (width 34.3 mm), then the holes were half-covered by the shell.
   → Final pass moved holes to `x = ±14.9` with 1.25 mm radius / 1.58 mm steel ring; width returns to 33.0 mm and both holes are fully visible circles on the ears in top view.
5. **No part marking.**
   → Added dark `28BYJ-48` silk marking on the steel top cap, readable in top/iso views.

## Final inspection
- Blue cylindrical stepper with seam band and bottom lip, steel top plate, white 12-tooth gear and shaft on top, two blue mounting ears with steel-rimmed holes, and a protruding white 5-socket connector with latch.
- No clipping, floating parts or hidden features; base on Z=0, centred X/Y.

## Limitations (honest)
- Connector has no 5-wire harness or colour-coded leads; the 28BYJ-48 gearbox internals are hidden inside the shell.
- Output shaft is a plain round cylinder rather than a D-flat shaft.
- Depth is 28.98 mm vs 30 mm nominal (the connector does not protrude the full 2 mm beyond the nominal 30 mm envelope); well within tolerance.

## Verdict: **PASS**
