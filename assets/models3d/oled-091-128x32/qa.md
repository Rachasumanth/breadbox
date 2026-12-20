# QA — OLED 0.91" 128x32 I2C (`oled-091-128x32`)

- **Batch:** batch-18 · **Archetype:** `oled_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Screen, Sense

## Stats (from re-imported GLB)
- Size: 38 x 12.2 x 7.8 mm vs target [38.0, 12.2, 7.6] mm → within tolerance: **True**
- Triangles: 10384 · GLB: 392 KB

## Sub-agent visual QA
- Defects: light-blue ANIM_Sense slab covered the OLED active area, the header labels were hidden under the glass, and the header sat over the glass edge.
- Fix: rebuilt in tweaks.py as a narrow 0.91" OLED module — PCB with dark glass panel on the left, 4-pin I2C header (GND/VCC/SCL/SDA) on a clear right-hand bay, SSD1306 driver chip, "0.91 OLED" marking, green LED and slim blue sense strip.
- Verdict: **PASS**
