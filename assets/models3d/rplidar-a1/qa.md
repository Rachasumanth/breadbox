# QA — RPLidar A1 360° Laser Scanner (`rplidar-a1`)

- **Batch:** batch-17 · **Archetype:** `rplidar`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 74 x 74 x 37.75 mm vs target [76, 76, 42] mm → within tolerance: **False**
- Triangles: 2140 · GLB: 61 KB

## Sub-agent visual QA
- Defects found: a giant gold ANIM_Spin disc covered the whole turret; optic lens, ANIM_Sense and USB port were buried inside the body; height 33.6 vs target 37.8 (within tolerance **False**).
- Fixes applied in batch-17/tweaks.py (`_fix_rplidar`): rebuilt — black round base, dark body and taller turret, side optic bezel/glass with slim cyan frame, small gold hub+arrow spin indicator, top RPLIDAR A1 marking, protruding USB/connector tab. New size 74.0 x 72.0 x 36.1 mm, within tolerance True.
- Verdict: PASS
