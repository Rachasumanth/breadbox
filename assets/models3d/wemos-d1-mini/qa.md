# QA — Wemos D1 Mini (ESP8266) (`wemos-d1-mini`)

- **Batch:** batch-19 · **Archetype:** `board_nodemcu`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 36.1 x 26 x 10.4 mm vs target [34, 26, 10] mm → within tolerance: **True**
- Triangles: 21676 · GLB: 730 KB

## Sub-agent visual QA
- Defects found: NodeMCU archetype gave 15-pin headers, "NodeMCU" wordmark overlapping the bottom header, "ESP8266" shield label, and a status LED sitting on the shield edge.
- Fixes applied: rebuilt 2x8 low-poly headers, relabeled shield "ESP-12F", added "WEMOS D1 mini" wordmark in the clear strip below the shield, moved LED clear of the shield, added micro-USB opening.
- Stats: 12,708 tris · 489 KB GLB · bbox within tolerance.
- Verdict: **PASS**
