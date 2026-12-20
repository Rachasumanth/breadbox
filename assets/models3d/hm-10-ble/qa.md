# QA — HM-10 BLE 4.0 Module (`hm-10-ble`)

- **Batch:** batch-19 · **Archetype:** `comm_hc05`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 37 x 16 x 8.2 mm vs target [37, 16, 8] mm → within tolerance: **True**
- Triangles: 8332 · GLB: 307 KB

## Sub-agent visual QA
- Defects found: shield marked "HC-05" on the HM-10 model; shield overlapped header bases and hid pin labels; stray SMD pads; red LED on the corner hole ring.
- Fixes applied: re-marked shield "HM-10"; shrunk/repositioned shield clear of header; readable VCC/GND/TXD/RXD/STATE/BRK labels; removed hidden pads; moved status LEDs clear (tweaks.py `_fix_hc05_style` / `_fix_hm10`).
- Budget: 7,796 tris · 288 KB · bboxWithinTolerance true.
- Verdict: PASS.
