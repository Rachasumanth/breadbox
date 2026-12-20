# QA — Arduino Nano 33 IoT (SAMD21 + NINA) (`arduino-nano-33-iot`)

- **Batch:** batch-19 · **Archetype:** `board_nano`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 46.15 x 18 x 10.4 mm vs target [45, 18, 10] mm → within tolerance: **True**
- Triangles: 18204 · GLB: 599 KB

## Sub-agent visual QA
- Defects found: archetype rendered an Arduino Nano V3 (ATmega328P, Mini-USB, "NANO V3" label) instead of the Nano 33 IoT; status LED overlapped the marking on first fix pass.
- Fixes applied: replaced MCU with SAMD21, added u-blox NINA-W102 metal shield, swapped Mini-USB for a smaller micro-USB with dark opening, relabeled "NANO 33 IoT", moved LED clear of shield and text.
- Stats: 22,204 tris · 746 KB GLB · bbox within tolerance.
- Verdict: **PASS**
