# QA — IPS TFT 1.14" 240x135 (ST7789) (`tft-114-st7789`)

- **Batch:** batch-18 · **Archetype:** `display_tft`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Screen

## Stats (from re-imported GLB)
- Size: 40 x 38 x 10.4 mm vs target [40.0, 38.0, 10.2] mm → within tolerance: **True**
- Triangles: 13300 · GLB: 493 KB

## Sub-agent visual QA
- Defects: wrong board marking ("ILI9341 240x320" instead of ST7789 240x135), square-ish screen frame unlike the 1.14" landscape panel, and the frame corners overlapped the PCB mounting holes.
- Fix: in tweaks.py rebuilt the display frame/screen in landscape orientation (32 x 19 mm) clear of the mounting holes and replaced the marking with "ST7789 240x135".
- Verdict: **PASS**
