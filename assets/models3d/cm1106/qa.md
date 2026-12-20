# QA — CM1106 NDIR CO2 Sensor (`cm1106`)

- **Batch:** batch-16 · **Archetype:** `ndir_co2`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 57 x 32 x 16.9 mm vs target [57, 32, 16] mm → within tolerance: **True**
- Triangles: 7730 · GLB: 281 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense slab floated above the chamber and covered the vents; LED overlapped the top-right mounting hole; MCU overlapped the bottom-right mounting hole; marking touched the bottom-left hole ring.
- Fixes applied in `batch-16/tweaks.py`: removed blue slab and made `NDIR_Chamber` the `ANIM_Sense` node; seated vents/slots; moved LED and MCU clear of holes/chamber; shifted marking clear of the ring.
- Verdict: **PASS**
