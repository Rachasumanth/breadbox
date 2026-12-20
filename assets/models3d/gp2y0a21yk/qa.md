# QA — Sharp GP2Y0A21YK IR Distance Sensor (`gp2y0a21yk`)

- **Batch:** batch-17 · **Archetype:** `sharp_ir`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 29 x 13 x 15.01 mm vs target [29, 13, 15] mm → within tolerance: **True**
- Triangles: 2432 · GLB: 84 KB

## Sub-agent visual QA
- Defects found: model was a plain black brick with three pins lying on the top face; both lenses and ANIM_Sense were buried inside the case.
- Fixes applied in batch-17/tweaks.py (`_fix_sharp_ir`): rebuilt as GP2Y0A21-style Sharp IR sensor — black rounded case, front receiver lens (dark glass, bezel, slim cyan sense ring) and purple IR emitter lens, rear 3-pin white JST connector with metal pins, top GP2Y0A21 marking.
- Verdict: PASS
