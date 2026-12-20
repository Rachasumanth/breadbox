# QA — IP5306 Power Bank Module 2A (`ip5306-powerbank-module`)

- **Batch:** batch-19 · **Archetype:** `powerbank_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 66.46 x 28 x 8.6 mm vs target [66, 28, 10] mm → within tolerance: **True**
- Triangles: 7840 · GLB: 293 KB

## Sub-agent visual QA
- Defects found: large orange ANIM_Sense slab sat on top of the inductor and covered the "IP5306" wordmark; USB-A output was mid-board instead of at the edge with no opening; micro-USB was a plain dark block; wordmark sat under the inductor.
- Fixes applied: moved USB-A flush to the right board edge with a dark port opening, replaced micro-USB with a metal shell + opening, removed the slab sense node for a thin strip along the bottom edge, relocated "IP5306 2A" wordmark to the open left-bottom area.
- Stats: 8,450 tris · 315 KB GLB · bbox within tolerance (66.8 x 28.0 x 8.6 mm).
- Verdict: **PASS**
