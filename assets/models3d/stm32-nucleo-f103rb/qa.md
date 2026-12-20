# QA — STM32 Nucleo-64 (F103RB) (`stm32-nucleo-f103rb`)

- **Batch:** batch-19 · **Archetype:** `board_nucleo`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 70 x 60 x 18.4 mm vs target [70, 60, 18] mm → within tolerance: **True**
- Triangles: 37970 · GLB: 1212 KB

## Sub-agent visual QA
- Defects found: ST-LINK box touched the top header base, white programmer/jumper block intersected the ST-LINK box, USB sat slightly inset from the edge with no opening.
- Fixes applied: shifted ST-LINK + USB 1.5 mm left (USB now flush with board edge), replaced the oversized white block with a compact ST-LINK jumper block + two caps clear of headers, added dark USB opening.
- Stats: 26,486 tris · 878 KB GLB (under 900 KB budget) · bbox within tolerance.
- Verdict: **PASS**
