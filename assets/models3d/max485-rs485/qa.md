# QA — MAX485 RS-485 Module (`max485-rs485`)

- **Batch:** batch-19 · **Archetype:** `usb_ttl`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 44 x 15 x 14.2 mm vs target [44, 15, 14] mm → within tolerance: **True**
- Triangles: 12588 · GLB: 467 KB

## Sub-agent visual QA
- Defects found: model was built with the wrong `usb_ttl` archetype — rendered as a USB-A/CH340G "USB-TTL CH340" board instead of a MAX485 RS-485 module.
- Fixes applied: deleted the USB-TTL geometry and rebuilt a proper MAX485 module: blue PCB, DIP-8 MAX485 IC with legs and marking, 4-pin header VCC/A/B/GND, 2-pole blue screw terminal (A/B labels, wire entry), red LED, "MAX485 RS485" marking and subtle sense strip (tweaks.py `_fix_max485`).
- Budget: 10,492 tris · 392 KB · bboxWithinTolerance true.
- Verdict: PASS.
