# QA — ZE08-CH2O Formaldehyde Module (`ze08-ch2o`)

- **Batch:** batch-16 · **Archetype:** `cell_sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 37 x 22 x 13.2 mm vs target [37, 22, 13] mm → within tolerance: **True**
- Triangles: 8652 · GLB: 316 KB

## Sub-agent visual QA
- Defects found: orange ANIM_Sense slab floated on top of the cell; trimpot overlapped the top-right mounting hole; LED sat on the bottom-right mounting hole; cell buried the P1/P2 header labels; marking truncated to "ZE08-CH2".
- Fixes applied in `batch-16/tweaks.py`: removed orange slab and made `Cell_Body` the `ANIM_Sense` node, seated the dark cell hole on the lid; shifted cell forward clear of header labels; moved trimpot inboard; moved LED clear; replaced marking with "ZE08-CH2O".
- Verdict: **PASS**
