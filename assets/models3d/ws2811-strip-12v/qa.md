# QA — WS2811 Addressable Strip 12V (1m) (`ws2811-strip-12v`)

- **Batch:** batch-19 · **Archetype:** `display_tft`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Screen

## Stats (from re-imported GLB)
- Size: 300 x 16 x 8.2 mm vs target [300, 16, 8] mm → within tolerance: **True**
- Triangles: 13046 · GLB: 485 KB

## Sub-agent visual QA
- Defects found: model was built with the wrong `display_tft` archetype — a black TFT frame/glass slab covered almost the whole strip, with a TFT header and tiny screen instead of LEDs.
- Fixes applied: deleted the TFT geometry and rebuilt as a proper 12V WS2811 strip: black PCB, 22 white 5050-style packages with colored emissive lenses (`ANIM_LED_RGB_0..21`), cut-line silkscreen every 3 LEDs, 12V/DIN/GND gold solder pads with labels, and vertical "WS2811 12V" marking (tweaks.py `_fix_ws2811_strip`).
- Budget: 8,654 tris · 332 KB · bboxWithinTolerance true (height 6.2 vs 8.2 mm, within 2.5 mm tolerance).
- Verdict: PASS.
