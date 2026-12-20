# QA — Senseair S8 CO2 Sensor (`senseair-s8`)

- **Batch:** batch-16 · **Archetype:** `ndir_co2`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 51 x 33 x 15.9 mm vs target [51, 33, 15] mm → within tolerance: **True**
- Triangles: 8400 · GLB: 307 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense slab floated above the chamber and covered the vents; LED overlapped the top-right mounting hole; MCU overlapped the bottom-right mounting hole; marking touched the bottom-left hole ring and truncated to "SENSEAIR-S".
- Fixes applied in `batch-16/tweaks.py`: removed blue slab and made `NDIR_Chamber` the `ANIM_Sense` node; seated vents/slots; moved LED and MCU clear of holes; replaced marking with full "SENSEAIR-S8" clear of the ring.
- Verdict: **PASS**
