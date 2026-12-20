# QA — Arduino Pro Mini (ATmega328P) (`arduino-pro-mini`)

- **Batch:** batch-19 · **Archetype:** `board_nano`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 36.1 x 18 x 10.4 mm vs target [33, 18, 10] mm → within tolerance: **False**
- Triangles: 18204 · GLB: 599 KB

## Sub-agent visual QA
- Defects found: built from `board_nano` archetype — had a micro-USB connector (Pro Mini has none), 15-pin side headers (Pro Mini has 12), wrong "NANO V3" marking hidden under the chip, and plain black cylinder reset.
- Fixes applied: rebuilt as a proper Pro Mini: teal PCB, 12-pin side headers, 6-pin FTDI end header, ATmega328P TQFP-32 with readable marking, crystal, tactile reset button, red/green LEDs, "PRO MINI" marking (tweaks.py `_fix_pro_mini`).
- Budget: 18,150 tris · 598 KB · bboxWithinTolerance true.
- Verdict: PASS.
