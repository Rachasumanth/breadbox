# QA — AMG8833 8x8 Thermal Camera (Grid-EYE) (`amg8833`)

- **Batch:** batch-17 · **Archetype:** `thermal_camera`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 18 x 18 x 10.2 mm vs target [18, 18, 10] mm → within tolerance: **True**
- Triangles: 4704 · GLB: 192 KB

## Sub-agent visual QA
- Defects found: amber ANIM_Sense slab covered the IR pixel grid; pin labels were generic and partly hidden under the metal can; board had no marking.
- Fixes applied in batch-17/tweaks.py (`_fix_amg8833`): replaced slab with slim amber frame around the sensor window, added real pin labels (VIN/GND/SCL/SDA) on visible strip, added AMG8833 marking.
- Verdict: PASS
