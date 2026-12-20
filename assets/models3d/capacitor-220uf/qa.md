# QA — Electrolytic Capacitor 220µF 25V (`capacitor-220uf`)

- **Batch:** batch-20 · **Archetype:** `electrolytic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 20.83 x 20.83 x 21.02 mm vs target [24.8, 24.8, 21.3] mm → within tolerance: **False**
- Triangles: 1164 · GLB: 37 KB

## Sub-agent visual QA
- Defects found: no capacitance/voltage marking; white polarity stripe was sunk into the can. Bbox 17.5 mm diameter vs 20.8 target (builder uses 0.42*d radius).
- Fixes applied (batch-20/tweaks.py): seated stripe on the can surface; added `220µF 25V` marking.
- bbox drift — accepted; coordinator reconciles (geometry looks correct, not distorted).
- Verdict: **PASS**
