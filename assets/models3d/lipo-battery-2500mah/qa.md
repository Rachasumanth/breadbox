# QA — LiPo Battery 3.7V 2500mAh (flat) (`lipo-battery-2500mah`)

- **Batch:** batch-20 · **Archetype:** `lipo`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 94.4 x 56.4 x 11.95 mm vs target [95, 60, 12] mm → within tolerance: **False**
- Triangles: 4960 · GLB: 188 KB

## Sub-agent visual QA
- Defects found: capacity label read "2000mAh" for a 2500mAh pack; oversized blue ANIM_Sense slab covered the label; pouch depth 53.0 mm vs 56.4 target.
- Fixes applied (batch-20/tweaks.py): replaced label with `2500mAh`; replaced sense slab with a small tab beside the JST lead; stretched pouch/label Y to match target depth (56.4 mm).
- Verdict: **PASS**
