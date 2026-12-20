# QA — Nokia 5110 LCD 84x48 (PCD8544) (`pcd8544-nokia5110`)

- **Batch:** batch-18 · **Archetype:** `lcd_graphic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Screen, Sense

## Stats (from re-imported GLB)
- Size: 45 x 43 x 11.4 mm vs target [45.0, 43.0, 11.2] mm → within tolerance: **True**
- Triangles: 13986 · GLB: 517 KB

## Sub-agent visual QA
- Defects: green ANIM_Sense slab covered the LCD active area, frame overlapped the top corner mounting holes, contrast trim pot covered a mounting hole, header had only 4 unlabelled pins instead of the 7-pin SPI header, and labels were generic P1–P4.
- Fix: rebuilt in tweaks.py — metal-bezel Nokia 5110 LCD with green ANIM_Screen clear of holes, 7-pin SPI header (VCC/GND/DIN/CLK/CS/DC/RST) with labels, PCD8544 driver IC and trim pot on the bottom strip, "NOKIA 5110" marking and slim green sense strip.
- Verdict: **PASS**
