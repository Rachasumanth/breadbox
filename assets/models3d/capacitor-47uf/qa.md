# QA — Electrolytic Capacitor 47µF 25V (`capacitor-47uf`)

- **Batch:** batch-20 · **Archetype:** `electrolytic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 14.2 x 14.2 x 14.07 mm vs target [16.9, 16.9, 14.2] mm → within tolerance: **False**
- Triangles: 1164 · GLB: 37 KB

## Sub-agent visual QA
- Defects found: no capacitance/voltage marking; white polarity stripe was sunk into the can.
- Fixes applied (batch-20/tweaks.py): seated stripe on the can surface; added `47µF 25V` marking on the front face.
- Verdict: **PASS**
