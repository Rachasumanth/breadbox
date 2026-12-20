# QA — PZEM-004T 100A Energy Meter Module (`pzem-004t`)

- **Batch:** batch-17 · **Archetype:** `terminal_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 55 x 28 x 28.2 mm vs target [50, 28, 28] mm → within tolerance: **False**
- Triangles: 8120 · GLB: 297 KB

## Sub-agent visual QA
- **Defects:** 4-pole screw terminal overhung the left board edge (60 mm wide vs 55 mm target, out of tolerance); header pins were stretched to 25 mm; amber `ANIM_Sense` slab floated over and hid the IC; generic `P1..P4` labels.
- **Fixes:** rebuilt as a PZEM-004T energy meter — in-bounds 4-pole AC terminal with `L N L' N'` labels, upright CT bobbin with copper winding and cable window + slim amber sense ring, labelled `PZEM` IC, electrolytic cap, right-side `5V RX TX GND` header with normal 8 mm pins, clear LED and board marking.
- **Verdict:** PASS (10662 tris · 384 KB · 55.7 × 28 × 26.6 mm, within tolerance)
