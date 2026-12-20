# QA — Teensy 4.1 (600 MHz Cortex-M7) (`teensy-4-1`)

- **Batch:** batch-19 · **Archetype:** `board_teensy`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 61.44 x 21 x 9.8 mm vs target [61, 21, 10] mm → within tolerance: **True**
- Triangles: 23256 · GLB: 736 KB

## Sub-agent visual QA
- Defects found: board had no identifying marking and the micro-USB shell lacked a front opening.
- Fixes applied: added "TEENSY 4.1" silkscreen wordmark and a dark micro-USB opening on the -X face.
- Stats: 24,298 tris · 777 KB GLB · bbox within tolerance.
- Verdict: **PASS**
