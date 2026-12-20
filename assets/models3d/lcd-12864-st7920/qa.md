# QA — Graphic LCD 128x64 (ST7920) (`lcd-12864-st7920`)

- **Batch:** batch-18 · **Archetype:** `lcd_graphic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Screen, Sense

## Stats (from re-imported GLB)
- Size: 80 x 50 x 14.4 mm vs target [80.0, 50.0, 14.2] mm → within tolerance: **True**
- Triangles: 16084 · GLB: 596 KB

## Sub-agent visual QA
- Defects: green ANIM_Sense slab covered the LCD active area, frame overlapped the top corner mounting holes, contrast trim pot covered a mounting hole, header had only 4 unlabelled pins instead of the 7-pin SPI header, and labels were generic P1–P4.
- Fix: rebuilt in tweaks.py — metal-bezel 128x64 ST7920 LCD with green ANIM_Screen clear of holes, 7-pin SPI header (VCC/GND/DIN/CLK/CS/DC/RST) with labels, ST7920 driver IC and trim pot on the bottom strip, "ST7920 128x64" marking and slim green sense strip.
- Verdict: **PASS**
