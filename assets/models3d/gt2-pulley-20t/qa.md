# QA — GT2 Pulley 20 Tooth (6.3mm bore) (`gt2-pulley-20t`)

- **Batch:** batch-20 · **Archetype:** `gt2_pulley`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 16.4 x 16.31 x 18.12 mm vs target [16, 16, 16] mm → within tolerance: **True**
- Triangles: 1728 · GLB: 79 KB

## Sub-agent visual QA
- Defects found: teeth were buried inside the drum; bore cylinder poked out like a chimney above the flange; sense slab capped the top; bbox height 20.4 vs 18.1.
- Fixes applied (batch-20/tweaks.py): rebuilt 20T GT2 pulley with exposed teeth between flanges, top hub with 2 grub screws, true 6.3 mm through-bore with dark lining, spin marker + slim sense strip. Bbox now 16.4 x 16.4 x 18.0 mm.
- Verdict: **PASS**
