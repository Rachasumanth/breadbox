# QA — E-Paper 4.2" 400x300 Module (`epaper-42`)

- **Batch:** batch-18 · **Archetype:** `epaper_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 120 x 90 x 10.4 mm vs target [120.0, 90.0, 10.2] mm → within tolerance: **True**
- Triangles: 11326 · GLB: 424 KB

## Sub-agent visual QA
- Defects: large white ANIM_Sense slab covered part of the e-ink content, panel overlapped the corner mounting holes, header labels were buried under the panel, only 4 unlabelled pins instead of the 7-pin SPI header, and the driver chip sat on a corner hole.
- Fix: rebuilt in tweaks.py — landscape 400x300 e-paper panel clear of holes, four ink lines, 7-pin SPI header (VCC/GND/DIN/CLK/CS/DC/RST) with labels, driver IC in the right margin, "4.2 E-PAPER" marking and slim white sense strip.
- Verdict: **PASS**
