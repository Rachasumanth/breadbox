# QA — Adafruit 14-Segment Alphanumeric (HT16K33) (`ht16k33-14seg`)

- **Batch:** batch-19 · **Archetype:** `alpha_display`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 60 x 28 x 12.2 mm vs target [60, 28, 12] mm → within tolerance: **True**
- Triangles: 9780 · GLB: 371 KB

## Sub-agent visual QA
- Defects found: display rendered as 4 solid red cubes (no segments/bezel); HT16K33 chip overlapped the header; header labels were generic P1–P4.
- Fixes applied: replaced digit cubes with a black bezel/screen face and 4×14-segment emissive digits ("TEST") + decimal points; moved HT16K33 chip to front edge; relabelled header VCC/GND/SDA/SCL; added "14-SEG I2C" marking (tweaks.py `_fix_alpha_display`).
- Budget: 11,644 tris · 455 KB · bboxWithinTolerance true.
- Verdict: PASS.
