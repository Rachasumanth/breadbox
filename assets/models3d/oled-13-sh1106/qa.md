# QA — OLED 1.3" 128x64 (SH1106) I2C (`oled-13-sh1106`)

- **Batch:** batch-18 · **Archetype:** `oled_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Screen, Sense

## Stats (from re-imported GLB)
- Size: 37 x 33 x 8.4 mm vs target [37.0, 33.0, 8.2] mm → within tolerance: **True**
- Triangles: 9630 · GLB: 362 KB

## Sub-agent visual QA
- Defects: light-blue ANIM_Sense slab covered the entire OLED active area, header labels were generic P1–P4 instead of the I2C pinout, and the board lacked an OLED size marking.
- Fix: in tweaks.py replaced the sense slab with a slim strip on the left edge, relabelled header pins GND/VCC/SCL/SDA, and added a "1.3 OLED" board marking.
- Verdict: **PASS**
