# QA — NEO-M8N GNSS Module with Antenna (`neo-m8n-gps`)

- **Batch:** batch-19 · **Archetype:** `gps_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 35 x 35 x 15.2 mm vs target [35, 35, 15] mm → within tolerance: **True**
- Triangles: 9072 · GLB: 331 KB

## Sub-agent visual QA
- Defects found: bright cyan ANIM_Sense slab covered the ceramic patch antenna; coin cell overlapped both the patch corner and the top-right corner hole; chip marking overflowed the chip; red LED sat on the bottom-left hole ring; generic P1–P4 header labels.
- Fixes applied: replaced sense slab with thin front-edge strip; shrank/repositioned patch antenna, coin cell and NEO-M8N chip clear of each other and the mounting holes; readable "NEO-M8N" marking; relabelled header VCC/GND/TX/RX; moved LED clear of hole (tweaks.py `_fix_gps`).
- Budget: 8,232 tris · 303 KB · bboxWithinTolerance true.
- Verdict: PASS.
