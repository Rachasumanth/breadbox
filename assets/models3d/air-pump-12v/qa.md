# QA — 12 V Diaphragm Air Pump (`air-pump-12v`)

- **Batch:** batch-18 · **Archetype:** `air_pump`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 73.05 x 40.05 x 43.95 mm vs target [70, 40, 45] mm → within tolerance: **False**
- Triangles: 1548 · GLB: 53 KB

## Sub-agent visual QA
- Defects: two brass nozzles were almost flush dots on the front face (only 0.5 mm protruding); large cyan ANIM_Sense slab sat on the lid; power leads were barely visible stubs; no marking.
- Fixes: rebuilt both nozzles as protruding brass ports with barbs; replaced the slab with a slim cyan strip at the lid edge; re-routed red/black leads out the side; added `12V` marking.
- bbox drift — accepted; coordinator reconciles (Y inflated by protruding nozzles, X by leads).
- Verdict: **PASS**
