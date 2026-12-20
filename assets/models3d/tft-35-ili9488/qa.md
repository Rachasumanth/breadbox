# QA — TFT 3.5" 480x320 (ILI9488) (`tft-35-ili9488`)

- **Batch:** batch-18 · **Archetype:** `display_tft`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Screen

## Stats (from re-imported GLB)
- Size: 92 x 56 x 12.4 mm vs target [92.0, 56.0, 12.2] mm → within tolerance: **True**
- Triangles: 14498 · GLB: 537 KB

## Sub-agent visual QA
- Defects: wrong board marking ("ILI9341 240x320" instead of ILI9488 320x480) and the display frame overlapped the PCB corner mounting holes.
- Fix: in tweaks.py rebuilt the frame/screen (70 x 38 mm) clear of the mounting holes and replaced the marking with "ILI9488 320x480".
- Verdict: **PASS**
