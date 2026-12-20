# QA — MiCS-6814 3-Channel Gas Sensor (`mics-6814`)

- **Batch:** batch-16 · **Archetype:** `cell_sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 51 x 26 x 16.2 mm vs target [51, 26, 16] mm → within tolerance: **True**
- Triangles: 8870 · GLB: 323 KB

## Sub-agent visual QA
- Defects found: orange ANIM_Sense slab floated on top of the metal cell; trimpot overlapped the top-right mounting hole; LED sat on the bottom-right mounting hole; marking truncated to "MICS-681".
- Fixes applied in `batch-16/tweaks.py`: removed orange slab and made `Cell_Body` the `ANIM_Sense` node, seated the dark cell hole on the lid; moved trimpot inboard; moved LED to clear board area; replaced marking with "MiCS-6814".
- Verdict: **PASS**
