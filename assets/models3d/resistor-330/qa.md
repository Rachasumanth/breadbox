# QA — Resistor 330Ω (1/4W) (`resistor-330`)

- **Batch:** batch-20 · **Archetype:** `resistor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 9.8 x 3.2 x 3.2 mm vs target [10, 4, 4] mm → within tolerance: **True**
- Triangles: 1620 · GLB: 45 KB

## Sub-agent visual QA
- Defects found: bands read red-red-brown (220Ω) instead of orange-orange-brown (330Ω).
- Fixes applied (batch-20/tweaks.py): recoloured bands to orange/orange/brown/gold.
- Verdict: **PASS**
