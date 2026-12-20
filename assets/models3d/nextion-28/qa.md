# QA — Nextion 2.8" HMI Touch Display (`nextion-28`)

- **Batch:** batch-19 · **Archetype:** `nextion_display`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Screen

## Stats (from re-imported GLB)
- Size: 75 x 55 x 14.7 mm vs target [75, 55, 15] mm → within tolerance: **True**
- Triangles: 4878 · GLB: 178 KB

## Sub-agent visual QA
- Defects found: hidden NX chip/labels under bezel with stray pin dots peeking out; header overlapped bezel edge; no marking; screen nearly identical to bezel; PCB hole gold rings half-hidden under bezel.
- Fixes applied: moved bezel up to free bottom strip; removed hidden chip and PCB hole rings; rebuilt 4-pin header on bottom PCB strip with readable 5V/GND/TX/RX labels; added red power LED; added "NEXTION" marking on top bezel strip; slightly lifted screen tone (tweaks.py `_fix_nextion`).
- Budget: 3,782 tris · 142 KB · bboxWithinTolerance true.
- Verdict: PASS.
