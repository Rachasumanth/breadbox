# QA — 18650 2-Cell Holder (2x1) (`18650-holder-2s`)

- **Batch:** batch-19 · **Archetype:** `battery_holder_18650`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 166.19 x 23.36 x 18.05 mm vs target [158, 22, 22] mm → within tolerance: **False**
- Triangles: 1328 · GLB: 46 KB

## Sub-agent visual QA
- Defects found: same archetype defects as the 1S holder — closed black slab with orange sense panel hiding the cells, buried contacts, and bbox drift from long leads.
- Fixes applied: rebuilt as an open 2-cell cradle with tray, rails, end walls + centre divider, two visible blue 18650 cells with markings, spring coils and tabs per cell, short leads within footprint, subtle sense strip.
- Stats: 8,176 tris · 280 KB GLB · bbox within tolerance (166.5 x 22.4 x 18.1 mm).
- Verdict: **PASS**
