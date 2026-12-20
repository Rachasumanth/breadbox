# QA — Electrolytic Capacitor 10µF 25V (`capacitor-10uf`)

- **Batch:** batch-20 · **Archetype:** `electrolytic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 11.09 x 11.09 x 10.73 mm vs target [13.2, 13.2, 10.8] mm → within tolerance: **True**
- Triangles: 1164 · GLB: 37 KB

## Sub-agent visual QA
- Defects found: no capacitance/voltage marking; white polarity stripe was sunk into the can.
- Fixes applied (batch-20/tweaks.py): seated stripe on the can surface; added `10µF 25V` marking on the front face.
- Verdict: **PASS**
