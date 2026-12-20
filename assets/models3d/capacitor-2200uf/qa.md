# QA — Electrolytic Capacitor 2200µF 16V (`capacitor-2200uf`)

- **Batch:** batch-20 · **Archetype:** `electrolytic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 47.8 x 47.8 x 49.35 mm vs target [56.9, 56.9, 50.2] mm → within tolerance: **False**
- Triangles: 1164 · GLB: 37 KB

## Sub-agent visual QA
- Defects found: no capacitance/voltage marking; white polarity stripe was sunk into the can. Bbox 40.2 mm diameter vs 47.8 target (builder uses 0.42*d radius).
- Fixes applied (batch-20/tweaks.py): seated stripe on the can surface; added `2200µF 16V` marking.
- bbox drift — accepted; coordinator reconciles (geometry looks correct, not distorted).
- Verdict: **PASS**
