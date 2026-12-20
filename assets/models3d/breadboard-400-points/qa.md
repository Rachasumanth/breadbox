# QA — Half-Size Breadboard 400 Points (`breadboard-400-points`)

- **Batch:** batch-20 · **Archetype:** `breadboard`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 170 x 55 x 10.09 mm vs target [170, 55, 10] mm → within tolerance: **True**
- Triangles: 4932 · GLB: 376 KB

## Sub-agent visual QA
- Defect found: archetype rendered only 16 columns (160 tie points + 32 rail holes), far short of a 400-point board and visibly sparse across the 170 mm body.
- Fix applied: rebuilt with 30 columns × 10 tie rows (300 holes) plus two power rails with 2×25 holes each (100), totalling exactly 400 points, with red/blue rail lines and a "BREADBOARD 400" channel marking.
- Verified on re-render: dense, plausible breadboard grid with center channel and power rails; no floating parts. Stats within budget (8448 tris, 745 KB), bbox within tolerance (170×55×10.25 mm). Verdict **PASS**.
