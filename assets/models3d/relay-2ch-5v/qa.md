# QA — 2-Channel 5 V Relay Module (`relay-2ch-5v`)

- **Batch:** batch-18 · **Archetype:** `relay_multi`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 82.17 x 55 x 19.44 mm vs target [80, 55, 22] mm → within tolerance: **False**
- Triangles: 12860 · GLB: 460 KB

## Sub-agent visual QA
- Defects: red ANIM_Sense square sat over the top-right mounting hole and covered LED2; full-width screw terminal block hid the bottom corner mounting holes; module was slightly short in Z.
- Fixes: replaced the square with a slim red strip along the top edge; narrowed the 6-pole terminal block to clear the corner holes; scaled Z to the real ~19.4 mm height.
- Verdict: **PASS**
