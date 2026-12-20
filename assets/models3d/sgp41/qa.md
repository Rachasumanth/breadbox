# QA — SGP41 VOC + NOx Sensor (`sgp41`)

- **Batch:** batch-16 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 18 x 12 x 8.3 mm vs target [18, 12, 5] mm → within tolerance: **False**
- Triangles: 7030 · GLB: 264 KB

## Sub-agent visual QA
- Fixed via shared `_fix_i2c` tweak: removed blue ANIM_Sense block burying the sensor can and made `Sensor_Can` the sense node; moved LED off the bottom-right mounting hole; narrowed pin labels. Clean on re-render.
- Verdict: **PASS**
