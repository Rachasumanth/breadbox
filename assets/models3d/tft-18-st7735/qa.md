# QA — TFT 1.8" 160x128 (ST7735) SPI (`tft-18-st7735`)

- **Batch:** batch-18 · **Archetype:** `display_tft`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Screen

## Stats (from re-imported GLB)
- Size: 55 x 35 x 12.4 mm vs target [55.0, 35.0, 12.2] mm → within tolerance: **True**
- Triangles: 13192 · GLB: 490 KB

## Sub-agent visual QA
- Defects: wrong board marking ("ILI9341 240x320" instead of ST7735 128x160) and the display frame overlapped the PCB corner mounting holes.
- Fix: in tweaks.py rebuilt the frame/screen (34 x 24 mm) clear of the mounting holes and replaced the marking with "ST7735 128x160".
- Verdict: **PASS**
