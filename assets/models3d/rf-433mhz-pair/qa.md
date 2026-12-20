# QA — 433 MHz RF Transmitter + Receiver Pair (`rf-433mhz-pair`)

- **Batch:** batch-19 · **Archetype:** `rf433_pair`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 34.65 x 21.25 x 13.6 mm vs target [45, 25, 15] mm → within tolerance: **False**
- Triangles: 2488 · GLB: 95 KB

## Sub-agent visual QA
- Defects found: TX and RX boards overlapped each other; RX board top was covered by a solid white slab (border box) instead of PCB; purple ANIM_Sense slab floated above the RX can; bbox was under target (within tolerance false).
- Fixes applied: rebuilt as two separate side-by-side modules — green TX board (SAW can, 3-pin header VCC/GND/DAT, wire antenna, "TX") and blue RX board (coil, metal can, blue trimmer, 2×4 pin header, antenna pad/rod, green LED, "RX"); thin purple sense strip along TX front edge; sized to bbox (tweaks.py `_fix_rf433_pair`).
- Budget: 7,668 tris · 258 KB · bboxWithinTolerance true.
- Verdict: PASS.
