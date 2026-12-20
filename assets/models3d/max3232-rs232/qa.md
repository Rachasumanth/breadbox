# QA — MAX3232 RS-232 Module (`max3232-rs232`)

- **Batch:** batch-19 · **Archetype:** `usb_ttl`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 34 x 16 x 12.2 mm vs target [34, 16, 12] mm → within tolerance: **True**
- Triangles: 12588 · GLB: 467 KB

## Sub-agent visual QA
- Defects found: model was built with the wrong `usb_ttl` archetype — rendered as a USB-A/CH340G "USB-TTL CH340" board instead of a MAX3232 RS-232 module.
- Fixes applied: deleted the USB-TTL geometry and rebuilt a proper MAX3232 module: blue PCB, SOIC-16 MAX3232 chip, four tan charge-pump capacitors with pads, 4-pin TTL header (VCC/GND/TX/RX), 3-pin RS-232 header (TX/RX/GND), red LED, "MAX3232 RS232" marking (tweaks.py `_fix_max3232`).
- Budget: 14,324 tris · 532 KB · bboxWithinTolerance true.
- Verdict: PASS.
