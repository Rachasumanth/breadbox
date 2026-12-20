# QA — INA3221 3-Channel Current Monitor (`ina3221`)

- **Batch:** batch-17 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 26 x 20 x 8.3 mm vs target [26, 20, 8] mm → within tolerance: **True**
- Triangles: 7240 · GLB: 272 KB

## Sub-agent visual QA
- **Defects:** blue `ANIM_Sense` box swallowed the generic sensor can; status LED sat inside the bottom-right mounting-hole ring; module lacked any 3-channel current-monitor features.
- **Fixes:** rebuilt as an INA3221 3-channel monitor — labelled IC with slim cyan sense frame, three R100 shunts with `CH1 CH2 CH3` labels; moved LED clear of the hole.
- **Verdict:** PASS (16468 tris · 607 KB · 26 × 20 × 8.5 mm, within tolerance)
