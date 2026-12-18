# QA — 65mm Rubber Wheel (`wheel-65mm-rubber`)

- **Batch:** batch-15 · **Archetype:** `wheel`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Spin_Y_Tyre`, `ANIM_Spin_Y_Tread_0..23`, `ANIM_Spin_Y_Hub`, `ANIM_Spin_Y_Spoke_0..5`, `ANIM_Spin_Y_Boss`, `ANIM_Spin_Y_Cap`, `ANIM_Spin_Y_AxleHole_-1`, `ANIM_Spin_Y_AxleHole_1` (36 nodes, all bound to the wheel spin pivot)
- **QA iterations:** 3 (baseline build → full rebuild via `tweaks.py` → final inspection)

## Stats (from re-imported GLB)
- Size: **65.0 × 14.02 × 65.0 mm** vs target [65, 14, 65] mm → diff [0.0, 0.02, 0.0] mm · within tolerance: **True**
- Triangles: **4696** · GLB: **177 KB** · objects: 36
- Materials: Wheel_AxleHole, Wheel_Cap, Wheel_Hub, Wheel_Rubber, Wheel_Tread
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Only the hub, spokes and cap carried `ANIM_Spin_Y_*`** — the tyre carcass and 24 tread lugs were static, so the rubber would stay frozen while the hub spun.
   → Renamed every rotating part to `ANIM_Spin_Y_*` (`Tyre`, `Tread_0..23`, `Hub`, `Spoke_0..5`, `Boss`, `Cap`, `AxleHole_*`), so the whole wheel rotates as one group around the Y pivot.
2. **Hub read as a solid white disc** — the six spokes were too wide and merged with the rim, hiding the spoke gaps.
   → Rebuilt the hub with a narrow white rim (r 20.2–23.9), six slimmer 4.2 mm spokes with open gaps between them, a centre boss and a silver cap with dark axle holes on both faces; the 6-spoke structure is now obvious in iso/front.
3. **Tread and tyre edges made the bbox 65.65 × 13.44 × 65.65 mm** (oversized and under-depth).
   → Resized the carcass and 24 lugs so lug tips sit exactly at r = 32.5 mm (Ø65.0) and added the full-width silver cap/axle holes to reach 14.02 mm depth.

## Final inspection
- Iso/front show a round black rubber tyre with 24 chunky tread lugs, a white 6-spoke hub with visible openings, centre boss and silver hub cap; top view shows the tread width and central cap.
- No clipping, floating parts or z-fighting; base touches Z=0 and wheel is centred X/Y.

## Limitations (honest)
- Tread lugs are simple beveled blocks around the circumference rather than moulded chevron grooves.
- Spin nodes use the `ANIM_Spin_Y_*` naming required by the batch/archetype contract (wheel in XZ plane, axle along Blender Y); all rotating parts share one pivot derived from the node set.
- Hub is open between spokes (no inner brake drum), which matches typical 65 mm robot wheels.

## Verdict: **PASS**
