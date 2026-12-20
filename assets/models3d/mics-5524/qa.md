# QA — MiCS-5524 VOC / Hydrogen Sensor (`mics-5524`)

- **Batch:** batch-16 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 30 x 20 x 12.2 mm vs target [30, 20, 12] mm → within tolerance: **True**
- Triangles: 7522 · GLB: 280 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense cube overlapped the lower-left mounting hole; trimpot covered the lower-right mounting hole; "5524" marking was partly hidden under the IC.
- Fixes applied in `batch-16/tweaks.py`: removed the separate sense cube and renamed `Sensor_IC` to `ANIM_Sense`; moved trimpot inboard clear of the hole/ring; moved marking to the clear lower-left.
- Verdict: **PASS**
