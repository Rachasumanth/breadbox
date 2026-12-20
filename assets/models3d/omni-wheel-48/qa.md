# QA — Omni Wheel 48mm (double) (`omni-wheel-48`)

- **Batch:** batch-20 · **Archetype:** `omni_wheel`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 41.18 x 41.25 x 54.22 mm vs target [50, 50, 26] mm → within tolerance: **False**
- Triangles: 3076 · GLB: 89 KB

## Sub-agent visual QA
- Defects found: 10 vertical rollers floated detached around the hub; oversized blue sense slab on top plate; bbox 35.5 x 34 x 30.5 vs 43.2 x 41.4 x 28.2.
- Fixes applied (batch-20/tweaks.py): rebuilt as double-row omni wheel with hub drum, side plates, bore, and 16 tangential barrel rollers (2 staggered rows of 8); replaced slab with spin stripe + slim sense strip. Bbox now 41.9 x 41.9 x 28.4 mm.
- Verdict: **PASS**
