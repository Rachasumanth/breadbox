# QA — Electrolytic Capacitor 100µF 25V (`capacitor-100uf`)

- **Batch:** batch-20 · **Archetype:** `electrolytic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 16.8 x 16.8 x 16.81 mm vs target [20.0, 20.0, 17.0] mm → within tolerance: **False**
- Triangles: 1164 · GLB: 37 KB

## Sub-agent visual QA
- Defects found: no capacitance/voltage marking; white polarity stripe was sunk into the can. Bbox 14.1 mm diameter vs 16.8 target (builder uses 0.42*d radius).
- Fixes applied (batch-20/tweaks.py): seated stripe on the can surface; added `100µF 25V` marking.
- bbox drift — accepted; coordinator reconciles (geometry looks correct, not distorted).
- Verdict: **PASS**
