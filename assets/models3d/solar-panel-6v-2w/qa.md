# QA — Solar Panel 6V 2W (110x80) (`solar-panel-6v-2w`)

- **Batch:** batch-19 · **Archetype:** `solar_panel`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 110 x 80 x 4.15 mm vs target [110, 80, 5] mm → within tolerance: **True**
- Triangles: 3380 · GLB: 118 KB

## Sub-agent visual QA
- Defects found: cells were undersized with very wide white gaps (read as tiles rather than a PV panel); no busbars; hidden wires buried inside the frame; bright blue sense bar on the cell field.
- Fixes applied: rebuilt 6x4 larger pseudo-square cells with thin 1.6 mm gaps and twin silver busbars per cell, removed buried wires, moved a small thin sense strip onto the bottom white backsheet margin.
- Stats: 3,492 tris · 175 KB GLB · bbox within tolerance (110.0 x 80.0 x 4.0 mm).
- Verdict: **PASS**
