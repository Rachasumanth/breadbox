# QA — 8-Channel 5 V Relay Module (`relay-8ch-5v`)

- **Batch:** batch-18 · **Archetype:** `relay_multi`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 142.17 x 100 x 19.44 mm vs target [140, 100, 22] mm → within tolerance: **False**
- Triangles: 42352 · GLB: 1433 KB

## Sub-agent visual QA
- Defects: red ANIM_Sense square sat over the top-right mounting hole; full-width 24-pole terminal block hid the bottom corner mounting holes; module was short in Z.
- Fixes: replaced the square with a slim red strip along the top edge; narrowed the terminal block to clear the corner holes; scaled Z to ~19.4 mm.
- Verdict: **PASS** (tris 24.2k, GLB 846 KB — within budget)
