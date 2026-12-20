# QA — MAX6675 K-Type Thermocouple Module (`max6675-thermocouple`)

- **Batch:** batch-17 · **Archetype:** `terminal_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 32 x 26 x 12.2 mm vs target [32, 26, 12] mm → within tolerance: **True**
- Triangles: 8592 · GLB: 317 KB

## Sub-agent visual QA
- **Defects:** amber `ANIM_Sense` slab floated over the IC; generic `P1..P4` header; stray black CT box; LED overlapped the top-right mounting-hole ring; no board marking.
- **Fixes:** replaced slab with slim cyan frame around the `MAX6675` IC; rebuilt 5-pin SPI header with `GND VCC SCK CS SO`; swapped stray box for an electrolytic cap; moved LED clear; added `MAX6675` board marking.
- **Verdict:** PASS (13264 tris · 487 KB · 32 × 26 × 12.4 mm, within tolerance)
