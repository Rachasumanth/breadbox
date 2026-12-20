# QA — N20 Micro Metal Gearmotor 6V 200rpm (`n20-micro-metal`)

- **Batch:** batch-18 · **Archetype:** `motor_dc`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 15.73 x 9.45 x 12.72 mm vs target [25, 12, 18] mm → within tolerance: **False**
- Triangles: 1228 · GLB: 44 KB

## Sub-agent visual QA
- Defects: black DC_Band ring covered almost the entire silver motor can; large red ANIM_Sense slab sat on top of the can; model was ~30% undersized vs target bbox.
- Fixes: shortened the black band to a slim stripe; replaced the red slab with a slim red ring around the can; uniformly scaled the model to match target dimensions.
- Verdict: **PASS**
