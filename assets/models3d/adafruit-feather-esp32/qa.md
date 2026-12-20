# QA — Adafruit Feather ESP32 (`adafruit-feather-esp32`)

- **Batch:** batch-19 · **Archetype:** `board_feather`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 51.32 x 23 x 10.2 mm vs target [51, 23, 10] mm → within tolerance: **True**
- Triangles: 19744 · GLB: 674 KB

## Sub-agent visual QA
- Defects found: "Feather ESP32" wordmark was buried under the ESP32 chip/shield; LiPo connector overlapped the top header; reset button and user switch overlapped the bottom header; status LEDs touched the top header; USB shell had no face opening.
- Fixes applied: moved LiPo connector to the left edge below USB, moved reset button and user switch clear of headers, nudged LEDs down, relocated wordmark to open silkscreen, added "ESP32-WROOM" shield marking and dark USB opening.
- Stats: 22,864 tris · 791 KB GLB · bbox within tolerance.
- Verdict: **PASS**
