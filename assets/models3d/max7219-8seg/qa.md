# QA — MAX7219 8-Digit 7-Segment Module (`max7219-8seg`)

- **Batch:** batch-18 · **Archetype:** `display_7seg`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Screen

## Stats (from re-imported GLB)
- Size: 80 x 32 x 12.4 mm vs target [80.0, 32.0, 12.2] mm → within tolerance: **True**
- Triangles: 13762 · GLB: 496 KB

## Sub-agent visual QA
- Defects: blank dark slab (static digits were hidden under the opaque screen plane), wrong "TM1637" marking, and a 4-pin I2C header (VCC/GND/DIO/CLK) instead of the MAX7219 SPI interface.
- Fix: rebuilt in tweaks.py — 8 red seven-segment digits with decimal points above the ANIM_Screen plane, 5-pin SPI header (VCC/GND/DIN/CS/CLK) with labels, and "MAX7219" marking.
- Verdict: **PASS**
