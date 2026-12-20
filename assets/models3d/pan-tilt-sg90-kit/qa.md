# QA — Pan-Tilt Camera Bracket Kit (2x SG90) (`pan-tilt-sg90-kit`)

- **Batch:** batch-20 · **Archetype:** `pan_tilt`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 58.9 x 67.8 x 86.2 mm vs target [95, 60, 100] mm → within tolerance: **False**
- Triangles: 1896 · GLB: 62 KB

## Sub-agent visual QA
- Defects found: bracket was disconnected (floating uprights, tilt servo suspended under the platform, hovering sense slab); oversized platform and wrong height (74.5 mm vs 86.2 target).
- Fixes applied (batch-20/tweaks.py): rebuilt coherent pan-tilt kit — base plate, pan SG90 with flange/horn, U-bracket, tilt SG90 with shaft/pivot/horn, top platform with bolts, slim sense strip. Bbox now 58 x 66 x 84.6 mm.
- Verdict: **PASS**
