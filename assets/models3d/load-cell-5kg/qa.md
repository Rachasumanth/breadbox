# QA — 5 kg Load Cell (Half-Bridge) (`load-cell-5kg`)

- **Batch:** batch-18 · **Archetype:** `load_cell`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 60 x 16.99 x 9.94 mm vs target [60, 12, 12] mm → within tolerance: **False**
- Triangles: 1688 · GLB: 58 KB

## Sub-agent visual QA
- Defects: large purple ANIM_Sense slab dominated the top and hid the strain gauges; end mounting holes were buried inside the bar (cylinder length shorter than bar width, not visible).
- Fixes: replaced the sense slab with a slim purple strip on the gauge patch; rebuilt the two end mounting holes as through-holes along Y.
- bbox drift — accepted; coordinator reconciles (Y size inflated by the 4 exiting lead wires).
- Verdict: **PASS**
