# QA — VL53L1X Long-Range ToF Distance Sensor (`vl53l1x`)

- **Batch:** batch-17 · **Archetype:** `tof`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 18 x 14 x 8.3 mm vs target [18, 14, 6] mm → within tolerance: **True**
- Triangles: 7752 · GLB: 286 KB

## Sub-agent visual QA
- Defects found: marking was hardcoded "VL53L0X" (wrong part); large cyan ANIM_Sense slab covered both optical lenses.
- Fixes applied in batch-17/tweaks.py (`_fix_tof`): replaced marking with VL53L1X; replaced slab with slim cyan rings around the two lens apertures.
- Verdict: PASS
