# QA — ADXL335 Analog 3-Axis Accelerometer (GY-61) (`adxl335`)

- **Batch:** batch-17 · **Archetype:** `gy521`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 24 x 16 x 9.2 mm vs target [24, 16, 9] mm → within tolerance: **True**
- Triangles: 9776 · GLB: 348 KB

## Sub-agent visual QA
- Defects found: chip marking hardcoded "MPU6050" and obscured by the white axis cross; 8-pin header overlapped the corner mounting holes.
- Fixes applied in batch-17/tweaks.py (`_fix_gy521`): relabeled chip as ADXL335, moved axis cross onto free PCB area left of chip, moved chip forward and rebuilt 8-pin header inboard with smaller corner holes.
- Verdict: PASS
