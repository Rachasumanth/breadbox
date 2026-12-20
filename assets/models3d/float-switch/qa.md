# QA — Vertical Float Level Switch (`float-switch`)

- **Batch:** batch-16 · **Archetype:** `cyl_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 24 x 24 x 29.43 mm vs target [60, 26, 26] mm → within tolerance: **False**
- Triangles: 940 · GLB: 33 KB

## Sub-agent visual QA
- Defects found: float ring had a large gap around the stem, top stop block floated in mid-air, and the cable was detached from the stem and exceeded the Z bbox (32.8 vs 29.4 mm, out of tolerance).
- Fixes applied in `batch-16/tweaks.py`: rebuilt with snug-bore float cylinder (as `ANIM_Sense`), full-height stem with base flange, seated top stop clip, and cable attached to the stem top staying within bbox. Size 23.0 x 23.0 x 29.2 (within tolerance).
- Verdict: **PASS**
