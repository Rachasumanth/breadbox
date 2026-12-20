# QA — 12 V Peristaltic Dosing Pump (`peristaltic-pump-12v`)

- **Batch:** batch-18 · **Archetype:** `pump_peristaltic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 66.31 x 28 x 32.04 mm vs target [70, 35, 45] mm → within tolerance: **False**
- Triangles: 1860 · GLB: 62 KB

## Sub-agent visual QA
- Defects: pump head was a long barrel with radial tube stubs; cyan ANIM_Sense slab sat on top; spin mark was buried inside the head; no visible tube routing.
- Fixes: rebuilt with silver motor, round black pump head with hub and visible gold spin mark, white silicone tube wrapping over the head, slim cyan sense band, mounting feet, leads and `12V` marking.
- Verdict: **PASS**
