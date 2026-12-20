# QA — Digispark ATtiny85 Board (`digispark-attiny85`)

- **Batch:** batch-19 · **Archetype:** `board_digispark`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 26.4 x 19 x 7.51 mm vs target [26, 19, 9] mm → within tolerance: **True**
- Triangles: 9126 · GLB: 335 KB

## Sub-agent visual QA
- Defects found: the 5 I/O header pins were modeled flat at Z=0 and hidden under the PCB (invisible); USB-A plug had a stray white pad on top and no face opening.
- Fixes applied: rebuilt a visible 1x6 low-poly header along the right edge clear of corner holes, removed the stray pad, added a dark USB-A opening with gold contacts.
- Stats: 8,938 tris · 347 KB GLB · bbox within tolerance.
- Verdict: **PASS**
