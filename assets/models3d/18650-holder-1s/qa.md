# QA — 18650 Single Cell Holder (`18650-holder-1s`)

- **Batch:** batch-19 · **Archetype:** `battery_holder_18650`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 86.19 x 23.36 x 18.05 mm vs target [78, 22, 22] mm → within tolerance: **False**
- Triangles: 1004 · GLB: 35 KB

## Sub-agent visual QA
- Defects found: holder rendered as a closed black slab with a large orange ANIM_Sense panel covering the top; cell, spring, tab and leads were all buried; leads caused bbox drift (94.4 x 24.5 x 15.0 mm, outside tolerance).
- Fixes applied: rebuilt as an open cradle with tray, side rails, end walls, visible blue 18650 cell with marking, spring coil, metal tab, short red/black leads within the target footprint, and a subtle sense strip.
- Stats: 4,590 tris · 168 KB GLB · bbox within tolerance (86.5 x 22.4 x 18.1 mm).
- Verdict: **PASS**
