# QA — Arduino Leonardo (ATmega32U4) (`arduino-leonardo`)

- **Batch:** batch-19 · **Archetype:** `board_uno_r4`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED, Screen

## Stats (from re-imported GLB)
- Size: 77.25 x 53 x 15.4 mm vs target [75, 53, 15] mm → within tolerance: **True**
- Triangles: 20568 · GLB: 692 KB

## Sub-agent visual QA
- Defects found: board carried UNO R4 WiFi markings, an ESP32-S3 shield and an LED-matrix slab instead of the Leonardo's ATmega32U4 layout.
- Fixes applied: replaced marking with "ARDUINO LEONARDO", swapped RA4M1 for an ATmega32U4 TQFP with crystal and 2x3 ICSP header, removed ESP32 shield and LED matrix, added USB-B shell opening.
- Stats: 21,632 tris · 734 KB GLB · bbox within tolerance.
- Verdict: **PASS**
