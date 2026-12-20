# QA — US-100 Ultrasonic Distance Sensor (`us-100`)

- **Batch:** batch-17 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 46 x 20 x 16.2 mm vs target [46, 20, 16] mm → within tolerance: **True**
- Triangles: 10660 · GLB: 397 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense cube and trimpot overlapped corner mounting holes; 5-pin labels collided.
- Fixes applied in batch-17/tweaks.py (`_fix_us100`): moved/shrunk sense cube and moved trimpot inboard clear of holes; tightened pin labels.
- Verdict: PASS
