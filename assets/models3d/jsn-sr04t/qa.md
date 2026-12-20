# QA — JSN-SR04T Waterproof Ultrasonic Sensor (`jsn-sr04t`)

- **Batch:** batch-17 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 46 x 30 x 20.2 mm vs target [46, 30, 20] mm → within tolerance: **True**
- Triangles: 11386 · GLB: 425 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense cube and trimpot overlapped corner mounting holes; green LED sat on the top-right hole ring; 5-pin labels collided.
- Fixes applied in batch-17/tweaks.py (`_fix_jsn_sr04t`): moved/shrunk sense cube inboard, moved trimpot and LED clear of holes, tightened pin labels.
- Verdict: PASS
