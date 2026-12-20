# QA — nRF24L01+ PA+LNA Module (SMA) (`nrf24l01-pa-lna`)

- **Batch:** batch-19 · **Archetype:** `comm_nrf24`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 42 x 17 x 15.2 mm vs target [42, 17, 15] mm → within tolerance: **True**
- Triangles: 9140 · GLB: 327 KB

## Sub-agent visual QA
- Defects found: module had a PCB meander antenna instead of the SMA connector implied by the PA+LNA model; chip marking "NRF24L01+" overflowed the chip; bottom "nRF24L01+" marking was hidden under the header (only "01+" peeked out); green LED sat on the top-right corner hole ring.
- Fixes applied: replaced antenna bars with gold SMA edge connector (hex nut, barrel, white dielectric, center pin); added PA+LNA chip; resized chip marking and moved bottom marking to clear strip; relocated LED clear of hole (tweaks.py `_fix_nrf24`).
- Budget: 12,064 tris · 427 KB · bboxWithinTolerance true.
- Verdict: PASS.
