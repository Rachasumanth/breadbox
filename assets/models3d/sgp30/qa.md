# QA — SGP30 TVOC / eCO2 Sensor (`sgp30`)

- **Batch:** batch-16 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 18 x 12 x 8.3 mm vs target [18, 12, 5] mm → within tolerance: **False**
- Triangles: 7928 · GLB: 297 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense block buried the metal sensor can; LED sat on the bottom-right mounting hole; pin labels touched on the small board.
- Fixes applied in `batch-16/tweaks.py`: removed blue block and made `Sensor_Can` the `ANIM_Sense` node; moved LED clear of the hole; narrowed pin labels.
- Verdict: **PASS**
