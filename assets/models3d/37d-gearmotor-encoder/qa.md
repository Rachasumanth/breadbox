# QA — 37D mm Gearmotor + Encoder 12V 150rpm (`37d-gearmotor-encoder`)

- **Batch:** batch-18 · **Archetype:** `motor_dc`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 59.7 x 34.11 x 35.9 mm vs target [70, 37, 37] mm → within tolerance: **False**
- Triangles: 1544 · GLB: 54 KB

## Sub-agent visual QA
- Defects: black band hid the silver motor can; large red ANIM_Sense slab on top; no gearbox on the encoder variant; encoder disc floated detached at the rear; solder tab floated off the can.
- Fixes: rebuilt the model with silver can, front gearbox, output shaft, rear encoder PCB/disc, top 6-pin connector and `37D` marking; slim black band and slim red sense ring.
- Verdict: **PASS**
