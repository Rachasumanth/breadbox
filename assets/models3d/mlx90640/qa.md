# QA — MLX90640 32x24 Thermal Camera (`mlx90640`)

- **Batch:** batch-17 · **Archetype:** `thermal_camera`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 26 x 22 x 12.2 mm vs target [26, 22, 12] mm → within tolerance: **True**
- Triangles: 4944 · GLB: 222 KB

## Sub-agent visual QA
- Defects found: amber ANIM_Sense slab covered the IR pixel grid; pin labels were generic P1..P4; board had no marking.
- Fixes applied in batch-17/tweaks.py (`_fix_mlx90640`): replaced slab with slim amber frame around the sensor window, relabeled header VIN/GND/SCL/SDA, added MLX90640 marking.
- Verdict: PASS
