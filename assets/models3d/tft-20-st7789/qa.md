# QA — IPS TFT 2.0" 320x240 (ST7789) (`tft-20-st7789`)

- **Batch:** batch-18 · **Archetype:** `display_tft`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Screen

## Stats (from re-imported GLB)
- Size: 62 x 42 x 10.4 mm vs target [62.0, 42.0, 10.2] mm → within tolerance: **True**
- Triangles: 13716 · GLB: 509 KB

## Sub-agent visual QA
- Defects: wrong board marking ("ILI9341 240x320" instead of ST7789 240x320) and the display frame overlapped the PCB corner mounting holes.
- Fix: in tweaks.py rebuilt the frame/screen (40 x 30 mm) clear of the mounting holes and replaced the marking with "ST7789 240x320".
- Verdict: **PASS**
