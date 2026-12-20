# QA — SCD30 CO2 / RH / Temp Module (`scd30`)

- **Batch:** batch-16 · **Archetype:** `ndir_co2`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 46 x 26 x 14.9 mm vs target [46, 26, 14] mm → within tolerance: **True**
- Triangles: 8436 · GLB: 307 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense slab floated above the chamber and covered the vents; LED overlapped the top-right mounting hole; MCU overlapped the bottom-right mounting hole; marking touched the bottom-left hole ring.
- Fixes applied in `batch-16/tweaks.py`: removed blue slab and made `NDIR_Chamber` the `ANIM_Sense` node; lowered vent slots flush to the lid; moved LED and MCU inboard clear of holes; shifted marking clear of the ring.
- Verdict: **PASS**
