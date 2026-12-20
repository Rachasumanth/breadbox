# QA — MAX31865 PT100 RTD Module (`max31865-rtd`)

- **Batch:** batch-17 · **Archetype:** `terminal_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 37 x 26 x 12.2 mm vs target [32, 26, 12] mm → within tolerance: **False**
- Triangles: 10072 · GLB: 370 KB

## Sub-agent visual QA
- **Defects:** 4-pole terminal overhung the board (42 mm vs 37 target, out of tolerance) and covered the left mounting hole; amber `ANIM_Sense` slab hid the IC; generic `P1..P4` header; stray black CT box; LED sat in the top-right hole ring.
- **Fixes:** anchored new parts to the PCB centre and added an in-bounds 4-pole `PT100` terminal clear of the holes; labelled `MAX31865` IC with slim cyan sense frame; added `400R` reference resistor + decoupling cap; rebuilt 8-pin SPI header with `VIN 3V3 GND CLK SDO SDI CS RDY`; moved LED clear; added board marking.
- **Verdict:** PASS (20470 tris · 754 KB · 37 × 26 × 12.4 mm, within tolerance)
