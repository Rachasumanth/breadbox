# QA — MH-Z19B NDIR CO2 Sensor (`mh-z19b`)

- **Batch:** batch-16 · **Archetype:** `ndir_co2`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 59 x 36 x 20.9 mm vs target [59, 36, 20] mm → within tolerance: **True**
- Triangles: 7516 · GLB: 274 KB

## Sub-agent visual QA
- Defects found: light-blue ANIM_Sense slab floated above the chamber and covered the vents; vent slots hovered slightly; LED overlapped the top-right mounting hole; MCU overlapped the bottom-right mounting hole; marking touched the bottom-left hole ring.
- Fixes applied in `batch-16/tweaks.py`: removed blue slab and made `NDIR_Chamber` the `ANIM_Sense` node; lowered vent slots flush to the lid; moved LED and MCU inboard clear of holes; shifted marking clear of the ring.
- Verdict: **PASS**
