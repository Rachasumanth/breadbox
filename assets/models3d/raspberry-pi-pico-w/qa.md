# QA — Raspberry Pi Pico W (`raspberry-pi-pico-w`)

- **Batch:** batch-19 · **Archetype:** `board_pico`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 53.38 x 21 x 7.9 mm vs target [52, 21, 8] mm → within tolerance: **True**
- Triangles: 27878 · GLB: 925 KB

## Sub-agent visual QA
- Defects found: BOOTSEL button overlapped the RP2040 chip and "Pico W" wordmark sat underneath it; micro-USB had no face opening.
- Fixes applied: moved BOOTSEL clear of the chip (renamed base so only the cap animates), moved "Pico W" wordmark to the open right-hand silkscreen area, added dark micro-USB opening. Kept the low-poly 2x20 headers and short marking so the GLB stays under budget.
- Stats: 16,388 tris · 634 KB GLB · bbox within tolerance.
- Verdict: **PASS**
