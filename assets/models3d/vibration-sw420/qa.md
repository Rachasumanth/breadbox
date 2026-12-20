# QA — Vibration Sensor Module (SW-420) (`vibration-sw420`)

- **Batch:** batch-17 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 32 x 16 x 10.2 mm vs target [32, 16, 10] mm → within tolerance: **True**
- Triangles: 10734 · GLB: 400 KB

## Sub-agent visual QA
- Defects found: trimpot overlapped the bottom-right mounting hole; blue ANIM_Sense cube overlapped the bottom-left hole and the marking text; pin labels collided.
- Fixes applied in batch-17/tweaks.py (`_fix_vibration_sw420`): replaced the cube with a cylindrical SW-420 switch (dark body, gold caps, slim glowing blue band) clear of holes; moved trimpot inboard; replaced truncated marking with crisp "SW-420"; tightened pin labels.
- Verdict: PASS
