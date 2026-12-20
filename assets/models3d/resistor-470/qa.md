# QA — Resistor 470Ω (1/4W) (`resistor-470`)

- **Batch:** batch-20 · **Archetype:** `resistor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 9.8 x 3.2 x 3.2 mm vs target [10, 4, 4] mm → within tolerance: **True**
- Triangles: 1620 · GLB: 45 KB

## Sub-agent visual QA
- Defects found: bands read red-red-brown (220Ω) instead of yellow-violet-brown (470Ω).
- Fixes applied (batch-20/tweaks.py): recoloured bands to yellow/violet/brown/gold.
- Verdict: **PASS**
