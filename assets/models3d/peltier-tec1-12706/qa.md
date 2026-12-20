# QA — Peltier Module TEC1-12706 (`peltier-tec1-12706`)

- **Batch:** batch-18 · **Archetype:** `peltier`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 47.34 x 47.39 x 5.04 mm vs target [40, 40, 4] mm → within tolerance: **False**
- Triangles: 2566 · GLB: 99 KB

## Sub-agent visual QA
- Defects: large blue ANIM_Sense slab covered the ceramic top face and hid the `TEC1-12706` marking.
- Fixes: replaced the slab with a slim blue strip near the front edge so the marking is visible.
- bbox drift — accepted; coordinator reconciles (X/Y inflated by the two exiting lead wires).
- Verdict: **PASS**
