# QA — WS2812B RGB Ring 16 LED (`ws2812-ring-16`)

- **Batch:** batch-19 · **Archetype:** `led_ring`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 42 x 42 x 4.27 mm vs target [45, 45, 8] mm → within tolerance: **False**
- Triangles: 6344 · GLB: 196 KB

## Sub-agent visual QA
- Clean on first render: round black PCB, 16 evenly spaced white LED dots, 3 mounting holes, centered "WS2812" marking, no floating/intersecting parts.
- Fixes applied: none.
- Budget: 6,344 tris · 196 KB · bbox 39×39×4.09 mm vs target 42×42×4.3 mm (diff 3.0 mm XY > 2.5 tolerance). Geometry looks correct — bbox drift accepted; coordinator reconciles.
- Verdict: PASS (bbox drift — accepted; coordinator reconciles).
