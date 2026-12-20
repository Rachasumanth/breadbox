# QA — MAX7219 4-in-1 LED Matrix 32x8 (`max7219-matrix-4in1`)

- **Batch:** batch-18 · **Archetype:** `matrix_panel`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 320 x 82.1 x 11.7 mm vs target [320.0, 82.1, 11.5] mm → within tolerance: **True**
- Triangles: 13100 · GLB: 780 KB

## Sub-agent visual QA
- Defects: giant 16x4 red dots at ~16 mm pitch instead of a 32x8 dot matrix, stray diamond "border" ring across the centre, header hub protruding past the PCB edge (bbox 84.35 mm), and no pin labels/markings visible.
- Fix: rebuilt in tweaks.py — four 8x8 matrix blocks forming a 32x8 panel, low-poly red LED dots, 5-pin SPI header (VCC/GND/DIN/CS/CLK) with labels, "FC-16" and "MAX7219 32x8" markings; text meshes decimated to stay under the GLB budget (799 KB, 13.1k tris).
- Verdict: **PASS**
