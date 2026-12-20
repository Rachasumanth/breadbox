# QA — E-Paper 2.13" 122x250 Module (`epaper-213`)

- **Batch:** batch-18 · **Archetype:** `epaper_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 66 x 32 x 9.4 mm vs target [66.0, 32.0, 9.2] mm → within tolerance: **True**
- Triangles: 12400 · GLB: 464 KB

## Sub-agent visual QA
- Defects: large white ANIM_Sense slab covered part of the e-ink content, panel overlapped the corner mounting holes, header labels were buried under the panel, only 4 unlabelled pins instead of the 7-pin SPI header, and the driver chip sat on a corner hole.
- Fix: rebuilt in tweaks.py — landscape 250x122 e-paper panel clear of holes, four ink lines, 7-pin SPI header (VCC/GND/DIN/CLK/CS/DC/RST) with labels, driver IC in the right margin, "2.13 E-PAPER" marking and slim white sense strip.
- Verdict: **PASS**
