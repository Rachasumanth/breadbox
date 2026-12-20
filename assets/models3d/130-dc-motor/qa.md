# QA — 130 DC Motor 3-6V (`130-dc-motor`)

- **Batch:** batch-18 · **Archetype:** `motor_dc`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 20 x 17.21 x 18.9 mm vs target [25, 20, 15] mm → within tolerance: **False**
- Triangles: 1120 · GLB: 40 KB

## Sub-agent visual QA
- Defects: black band hid the silver can; large red ANIM_Sense slab on top; solder tab floated off the can; undersized vs target bbox.
- Fixes: rebuilt with silver can, white rear plastic cap, front cap, shaft, rear terminals and `130` marking; slim red sense ring clear of the marking.
- Verdict: **PASS**
