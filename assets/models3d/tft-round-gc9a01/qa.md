# QA — Round TFT 1.28" 240x240 (GC9A01) (`tft-round-gc9a01`)

- **Batch:** batch-18 · **Archetype:** `tft_round`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 37 x 38.5 x 12.4 mm vs target [38.0, 38.0, 12.2] mm → within tolerance: **True**
- Triangles: 10392 · GLB: 364 KB

## Sub-agent visual QA
- Defects: GC9A01 marking was buried under the bezel, and the module had only an unlabelled 4-pin header instead of the SPI pinout.
- Fix: rebuilt in tweaks.py — round black PCB with flat front header tab, round bezel and circular ANIM_Screen, 7-pin SPI header (VCC/GND/DIN/CLK/CS/DC/RST) with tab labels, and visible GC9A01 marking on the rear rim.
- Verdict: **PASS**
