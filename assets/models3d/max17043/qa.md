# QA — MAX17043 LiPo Fuel Gauge (`max17043`)

- **Batch:** batch-17 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 26 x 20 x 8.3 mm vs target [26, 20, 8] mm → within tolerance: **True**
- Triangles: 7070 · GLB: 265 KB

## Sub-agent visual QA
- **Defects:** blue `ANIM_Sense` box swallowed the generic sensor can; status LED sat inside the bottom-right mounting-hole ring; module had no battery connector for a fuel gauge.
- **Fixes:** rebuilt as a MAX17043 LiPo fuel gauge — labelled `MAX17043` IC with slim cyan sense frame, 2-pin white JST battery connector with `B+ B-` labels, SMD resistor; moved LED clear of the hole.
- **Verdict:** PASS (11294 tris · 420 KB · 26 × 20 × 8.5 mm, within tolerance)
