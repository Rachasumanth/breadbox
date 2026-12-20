# QA — 10-Segment LED Bar Graph Module (`led-bar-graph-10`)

- **Batch:** batch-19 · **Archetype:** `led_bar_graph`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 52 x 15 x 12.2 mm vs target [52, 15, 12] mm → within tolerance: **True**
- Triangles: 5708 · GLB: 213 KB

## Sub-agent visual QA
- Defects found: segments rendered as 10 giant tall bars (domino-like) instead of a compact bar-graph array; ANIM_Sense slab poked out as green slivers between the bars.
- Fixes applied: rebuilt as a dark 10-segment housing with flat emissive green/yellow/red segments; replaced buried sense slab with a thin subtle emissive strip along the front edge (tweaks.py `_fix_led_bar_graph`).
- Budget: 5,816 tris · 215 KB · bboxWithinTolerance true.
- Verdict: PASS.
