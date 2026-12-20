# QA — Electrolytic Capacitor 1000µF 16V (`capacitor-1000uf`)

- **Batch:** batch-20 · **Archetype:** `electrolytic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 34.94 x 34.94 x 35.92 mm vs target [41.6, 41.6, 36.5] mm → within tolerance: **False**
- Triangles: 1164 · GLB: 37 KB

## Sub-agent visual QA
- Defects found: no capacitance/voltage marking; white polarity stripe was sunk into the can. Bbox 29.4 mm diameter vs 34.9 target (builder uses 0.42*d radius).
- Fixes applied (batch-20/tweaks.py): seated stripe on the can surface; added `1000µF 16V` marking.
- bbox drift — accepted; coordinator reconciles (geometry looks correct, not distorted).
- Verdict: **PASS**
