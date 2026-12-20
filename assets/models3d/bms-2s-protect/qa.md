# QA — 2S 3A Li-ion BMS Protection Board (`bms-2s-protect`)

- **Batch:** batch-19 · **Archetype:** `bms_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 52 x 38 x 5.3 mm vs target [52, 38, 5] mm → within tolerance: **True**
- Triangles: 14812 · GLB: 528 KB

## Sub-agent visual QA
- Defects found: large orange ANIM_Sense slab covered the middle MOSFETs; marking said "BMS 3S" on a 2S board; balance pins were modeled flat below Z=0 (hidden, and they shifted the whole board up 0.5 mm); LED overlapped the corner mounting ring.
- Fixes applied: removed slab for a thin top-edge sense strip, relabeled "BMS 2S 3A", rebuilt a visible 3-pin balance header, recentered board to Z=0 so tweak geometry aligns, moved LED clear of corner hole.
- Stats: 14,712 tris · 536 KB GLB · bbox within tolerance (52.0 x 38.0 x 6.2 mm).
- Verdict: **PASS**
