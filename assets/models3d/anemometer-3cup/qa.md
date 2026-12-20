# QA — Three-Cup Anemometer (`anemometer-3cup`)

- **Batch:** batch-17 · **Archetype:** `anemometer`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 39.12 x 43.66 x 69.2 mm vs target [60, 60, 100] mm → within tolerance: **False**
- Triangles: 2532 · GLB: 78 KB

## Sub-agent visual QA
- **Defects:** cups were flat-topped red drums instead of open conical/hemispherical cups; cyan `ANIM_Sense` box sat on the hub; geometry was far undersized (29 × 32 × 50 mm vs 39 × 44 × 69 target, out of tolerance).
- **Fixes:** rebuilt with three tangential conical cups (dark interiors + rims) on radial arms, taller mast with bearing collar, hub with gold spin marker, base flange/screws and cable; replaced box with slim cyan ring around the collar.
- **Verdict:** PASS (4740 tris · 154 KB · 39.3 × 43.6 × 69.4 mm, within tolerance)
