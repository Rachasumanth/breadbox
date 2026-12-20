# QA — Raspberry Pi Pico 2 (RP2350) (`raspberry-pi-pico-2`)

- **Batch:** batch-19 · **Archetype:** `board_pico`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 54.44 x 21 x 7.9 mm vs target [53, 21, 8] mm → within tolerance: **True**
- Triangles: 27878 · GLB: 925 KB

## Sub-agent visual QA
- Defects found: board was labeled "Pico W" with an RP2040 chip (Pico 2 uses RP2350); BOOTSEL button overlapped the chip and sat over the wordmark; micro-USB had no face opening.
- Fixes applied: relabeled wordmark "Pico 2", replaced MCU with RP2350, moved BOOTSEL clear of the chip (base renamed so only cap animates), moved wordmark to open right side, added dark micro-USB opening. Kept low-poly 2x20 headers and short marking for budget.
- Stats: 17,156 tris · 663 KB GLB · bbox within tolerance.
- Verdict: **PASS**
