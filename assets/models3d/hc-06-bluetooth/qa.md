# QA — HC-06 Bluetooth Slave Module (`hc-06-bluetooth`)

- **Batch:** batch-19 · **Archetype:** `comm_hc05`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 37 x 16 x 8.2 mm vs target [37, 16, 8] mm → within tolerance: **True**
- Triangles: 8332 · GLB: 307 KB

## Sub-agent visual QA
- Defects found: shield marked "HC-05" on the HC-06 model; metal shield overlapped the header bases and completely hid the VCC/GND/TXD/RXD/STATE/KEY pin labels and stray SMD pads; red LED sat on the corner hole ring; blue LED hidden under shield after first fix.
- Fixes applied: shrunk/repositioned shield and re-marked "HC-06"; removed hidden pads; placed readable pin labels between header and shield; moved red/blue status LEDs to clear PCB area (tweaks.py `_fix_hc06`).
- Budget: 7,870 tris · 291 KB · bboxWithinTolerance true.
- Verdict: PASS.
