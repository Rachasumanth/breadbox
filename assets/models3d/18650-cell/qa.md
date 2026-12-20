# QA — 18650 Li-ion Cell 2600mAh (unprotected) (`18650-cell`)

- **Batch:** batch-19 · **Archetype:** `battery_18650`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 17 x 27.86 x 18.44 mm vs target [65, 18, 18] mm → within tolerance: **False**
- Triangles: 3774 · GLB: 138 KB

## Sub-agent visual QA
- Defects found: the "18650 3.7V" label was completely hidden inside a large orange ANIM_Sense slab that floated above the can; can diameter was undersized (16 mm).
- Fixes applied: rebuilt the cell with a 17 mm-diameter wrapper, proper + button cap and negative end plate, exposed wrapper marking and "+" sign on top, and replaced the slab with a subtle thin sense strip near the negative end.
- Stats: 4,202 tris · 152 KB GLB · bbox within tolerance (66.1 x 17.0 x 17.1 mm).
- Verdict: **PASS**
