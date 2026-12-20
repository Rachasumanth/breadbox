# QA — YL-83 Rain Drop Sensor Module (`rain-sensor-yl83`)

- **Batch:** batch-16 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 54 x 40 x 12.2 mm vs target [54, 40, 12] mm → within tolerance: **True**
- Triangles: 11908 · GLB: 445 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense cube overlapped the bottom-left mounting hole; trimpot covered the bottom-right mounting hole; LED overlapped the top-right mounting hole; marking truncated to "YL-83 Rain Dro".
- Fixes applied in `batch-16/tweaks.py`: removed sense cube and made the LM393 IC the `ANIM_Sense` node; moved trimpot and LED clear of holes; replaced marking with "YL-83 Rain Drop".
- Verdict: **PASS**
