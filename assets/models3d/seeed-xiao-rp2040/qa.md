# QA — Seeed XIAO RP2040 (`seeed-xiao-rp2040`)

- **Batch:** batch-19 · **Archetype:** `board_supermini`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Button, LED

## Stats (from re-imported GLB)
- Size: 21 x 18.1 x 6.6 mm vs target [21, 18, 5] mm → within tolerance: **True**
- Triangles: 5500 · GLB: 184 KB

## Sub-agent visual QA
- Defects found: generic Super Mini archetype gave black PCB, 5-pin headers, an RF shield can and a Wi-Fi meander antenna (XIAO RP2040 has none); LED sat on the header base; buttons collided with headers; corner hole rings overlapped header bases.
- Fixes applied: recolored PCB to blue, rebuilt 2x7 low-poly headers, replaced shield with bare RP2040 + flash + crystal, removed antenna, repositioned buttons/LED, added "XIAO RP2040" wordmark and USB-C opening, shrank corner holes clear of headers.
- Stats: 11,708 tris · 443 KB GLB · bbox within tolerance.
- Verdict: **PASS**
