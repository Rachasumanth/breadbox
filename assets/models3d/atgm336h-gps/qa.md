# QA — ATGM336H BDS/GPS Module (`atgm336h-gps`)

- **Batch:** batch-19 · **Archetype:** `gps_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 23.16 x 22.72 x 9.2 mm vs target [22, 22, 9] mm → within tolerance: **True**
- Triangles: 9960 · GLB: 365 KB

## Sub-agent visual QA
- Defects found: cyan ANIM_Sense slab covered the patch antenna; oversized coin cell overlapped the patch antenna and the top-right corner hole; chip marking overflowed chip; LED sat on the bottom-left hole ring; generic P1–P4 labels.
- Fixes applied: replaced sense slab with thin front-edge strip; shrank/repositioned patch antenna, backup cell and ATGM336H chip clear of each other/holes; readable "ATGM336H" marking; relabelled header VCC/GND/TX/RX; moved LED clear (tweaks.py `_fix_gps`).
- Budget: 9,138 tris · 337 KB · bboxWithinTolerance true.
- Verdict: PASS.
