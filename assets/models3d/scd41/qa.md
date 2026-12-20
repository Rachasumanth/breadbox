# QA — SCD41 CO2 Sensor Breakout (`scd41`)

- **Batch:** batch-16 · **Archetype:** `ndir_co2`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 26 x 22 x 8.9 mm vs target [26, 22, 8] mm → within tolerance: **True**
- Triangles: 7538 · GLB: 274 KB

## Sub-agent visual QA
- Defects found: blue ANIM_Sense slab floated above the chamber and covered the vents; LED overlapped the top-right mounting hole; MCU overlapped the bottom-right mounting hole; marking touched the bottom-left hole ring; header labels clipped by chamber edge.
- Fixes applied in `batch-16/tweaks.py`: removed blue slab and made `NDIR_Chamber` the `ANIM_Sense` node; seated vents/slots; moved LED to clear board area; moved MCU clear of hole and chamber; shifted marking and pin labels.
- Verdict: **PASS**
