# QA — Tilt Ball Switch Module (KY-020) (`tilt-sw520d`)

- **Batch:** batch-17 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 30 x 16 x 10.2 mm vs target [30, 16, 10] mm → within tolerance: **True**
- Triangles: 9082 · GLB: 339 KB

## Sub-agent visual QA
- Defects found: trimpot overlapped the bottom-right mounting hole; blue ANIM_Sense cube overlapped the bottom-left hole and the marking text; pin labels collided (VCCGNDOUT).
- Fixes applied in batch-17/tweaks.py (`_fix_tilt_sw520d`): replaced the cube with a cylindrical SW-520D tilt switch (dark body, gold caps, slim glowing blue band) clear of holes; moved trimpot inboard; replaced truncated marking with crisp "SW-520D" at front edge; tightened pin labels.
- Verdict: PASS
