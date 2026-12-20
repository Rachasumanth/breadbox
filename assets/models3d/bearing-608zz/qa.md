# QA — Bearing 608ZZ (8x22x7) (`bearing-608zz`)

- **Batch:** batch-20 · **Archetype:** `bearing_608`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 21 x 21 x 8.56 mm vs target [22, 22, 7] mm → within tolerance: **True**
- Triangles: 1500 · GLB: 48 KB

## Sub-agent visual QA
- Defects found: rendered as a solid metal puck with a blue slab covering the centre; no bore, inner/outer race separation or seals.
- Fixes applied (batch-20/tweaks.py): rebuilt annular 608ZZ — outer race, inner race, dark bore, top/bottom orange seals, small spin marker + slim sense strip.
- Verdict: **PASS**
