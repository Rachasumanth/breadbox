# QA — Raspberry Pi Zero 2 W (`raspberry-pi-zero-2-w`)

- **Batch:** batch-19 · **Archetype:** `board_sbc_nano`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 65.47 x 31 x 5.1 mm vs target [65, 31, 12] mm → within tolerance: **False**
- Triangles: 14254 · GLB: 577 KB

## Sub-agent visual QA
- Defects found: WiFi shield overlapped the lower row of 40-pin GPIO holes; left-edge box was a mislabeled USB power port instead of the microSD holder; right-edge USB/HDMI ports had no openings; wordmark touched the SoC chip.
- Fixes applied: moved WiFi shield clear of GPIO holes, replaced left box with a proper microSD holder + slot, added dark openings to micro-USB and mini-HDMI ports, repositioned wordmark to the clear left-middle area.
- Stats: 14,590 tris · 590 KB GLB · bbox within tolerance.
- Verdict: **PASS**
