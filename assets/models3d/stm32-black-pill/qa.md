# QA — STM32 Black Pill (STM32F411CE) (`stm32-black-pill`)

- **Batch:** batch-19 · **Archetype:** `board_stm32pill`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 55.31 x 22 x 11.8 mm vs target [54, 22, 12] mm → within tolerance: **True**
- Triangles: 21140 · GLB: 686 KB

## Sub-agent visual QA
- Clean on first render: black PCB, dual 20-pin headers, STM32F411CE chip, metal micro-USB shell, crystal, BOOT jumpers, reset button, green LED, corner holes, readable marking; no overlaps.
- Fixes applied: added dark micro-USB opening on the connector face (tweaks.py `_fix_pill`).
- Budget: 21,248 tris · 690 KB · bboxWithinTolerance true.
- Verdict: PASS.
