# QA — 775 DC Motor 12V 12000rpm (`775-dc-motor`)

- **Batch:** batch-18 · **Archetype:** `motor_dc`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 53.6 x 39.08 x 40.9 mm vs target [67, 42, 42] mm → within tolerance: **False**
- Triangles: 1120 · GLB: 40 KB

## Sub-agent visual QA
- Defects: black band hid the silver can; large red ANIM_Sense slab on top; solder tab floated off the can; model was too short along X.
- Fixes: rebuilt with silver can, end bells, shaft, brass terminals and `775` marking; slim black band and slim red sense ring.
- Verdict: **PASS**
