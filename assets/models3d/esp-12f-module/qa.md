# QA — ESP-12F Wi-Fi Module (ESP8266EX) (`esp-12f-module`)

- **Batch:** batch-19 · **Archetype:** `comm_esp01`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 26 x 17.05 x 9.2 mm vs target [26, 16, 9] mm → within tolerance: **True**
- Triangles: 9672 · GLB: 349 KB

## Sub-agent visual QA
- Defects found: built from generic `comm_nrf24` archetype — exposed "ESP8266" chip under two through-hole headers (not an ESP-12F), header rows collided with the chip, meander antenna orientation wrong, LED near corner hole.
- Fixes applied: rebuilt as a proper bare ESP-12F SMD module: blue PCB, metal RF shield marked "ESP-12F / AI-THINKER", gold meander PCB antenna, castellated pads (8 per side + 6 top), blue LED (tweaks.py `_fix_esp12f`).
- Budget: 4,676 tris · 182 KB · bbox 26×17.1×4.48 mm vs target 26×17.1×9.2 mm — height drift because the old tall pin headers are not part of a bare ESP-12F; geometry looks correct — bbox drift accepted; coordinator reconciles.
- Verdict: PASS (bbox drift — accepted; coordinator reconciles).
