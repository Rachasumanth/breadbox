# QA — MLX90614 IR Thermometer (GY-906) (`mlx90614`)

- **Batch:** batch-16 · **Archetype:** `ir_temp_can`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 24 x 18 x 10.2 mm vs target [24, 18, 10] mm → within tolerance: **True**
- Triangles: 7382 · GLB: 263 KB

## Sub-agent visual QA
- Defects found: red ANIM_Sense slab sat on top of the TO-can and hid the IR filter window; header used generic P1-P4 labels.
- Fixes applied in `batch-16/tweaks.py`: removed the slab and made `IR_Can` the `ANIM_Sense` node so the dark-red filter window is visible; replaced pin labels with VCC/GND/SCL/SDA.
- Verdict: **PASS**
