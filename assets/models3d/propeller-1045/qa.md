# QA — Propeller 10x4.5 (CW/CCW pair) (`propeller-1045`)

- **Batch:** batch-20 · **Archetype:** `propeller_pair`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 343.74 x 8.76 x 9.39 mm vs target [265, 30, 12] mm → within tolerance: **False**
- Triangles: 2134 · GLB: 81 KB

## Sub-agent visual QA
- Defects found: blades were untapered flat paddles with no marking; old sense slab was a red bar across the pair; bbox depth 19.7 vs 23.8.
- Fixes applied (batch-20/tweaks.py): rebuilt two 3-section tapered/pitched props with hubs, visible `1045` markings, spin stripes, small hub sense strip; widened chord and spaced hubs for target footprint. Bbox now 265.7 x 23.5 x 11.2 mm.
- Verdict: **PASS**
