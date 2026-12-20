# QA — 3S 10A Li-ion BMS Protection Board (`bms-3s-protect`)

- **Batch:** batch-19 · **Archetype:** `bms_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 60 x 50 x 5.3 mm vs target [60, 50, 6] mm → within tolerance: **True**
- Triangles: 14812 · GLB: 528 KB

## Sub-agent visual QA
- Defects found: large orange ANIM_Sense slab covered the middle MOSFETs; balance pins were flat below Z=0 (hidden, and shifted the board up 0.5 mm); LED overlapped the corner mounting ring.
- Fixes applied: replaced slab with a thin top-edge sense strip, relabeled "BMS 3S 10A", rebuilt a visible 4-pin balance header, recentered board to Z=0, moved LED clear of corner hole.
- Stats: 14,884 tris · 543 KB GLB · bbox within tolerance (60.0 x 50.0 x 6.2 mm).
- Verdict: **PASS**
