# QA — SSR-25DA Solid State Relay 25A (`ssr-25da`)

- **Batch:** batch-18 · **Archetype:** `ssr_relay`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 57 x 44 x 28.2 mm vs target [57, 44, 30] mm → within tolerance: **True**
- Triangles: 3892 · GLB: 139 KB

## Sub-agent visual QA
- Defects: label plate, `SSR-25DA` marking and terminal blocks were buried inside the body (only screw tops poked out); large red ANIM_Sense slab covered the top face.
- Fixes: rebuilt the white top label with `SSR-25DA` and `3-32VDC 24-380VAC` markings, 4 brass terminal blocks with slotted screws on top, and a slim red sense strip at the front edge.
- Verdict: **PASS**
