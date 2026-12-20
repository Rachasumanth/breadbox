# QA — MCP2515 CAN Bus Module (TJA1050) (`mcp2515-can`)

- **Batch:** batch-19 · **Archetype:** `dip_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 66 x 35 x 15.2 mm vs target [66, 35, 15] mm → within tolerance: **True**
- Triangles: 14908 · GLB: 532 KB

## Sub-agent visual QA
- Defects found: built from generic `dip_module` with two identical oversized DIP chips both labelled "MCP2515"; purple ANIM_Sense slab floated across the middle of the board; generic P1–P4 header; LED on the bottom-left hole ring; no CAN transceiver or bus terminal.
- Fixes applied: rebuilt as a proper MCP2515 CAN module: MCP2515 DIP-18 controller with legs, SOIC-8 TJA1050 transceiver, crystal, 120Ω resistor, 7-pin SPI header (VCC/GND/CS/SO/SI/SCK/INT), 2-pole blue CAN screw terminal (H/L labels), "MCP2515 CAN" marking, subtle sense strip, relocated LED and corner holes (tweaks.py `_fix_mcp2515`).
- Budget: 17,368 tris · 644 KB · bboxWithinTolerance true.
- Verdict: PASS.
