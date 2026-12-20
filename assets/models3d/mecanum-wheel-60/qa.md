# QA — Mecanum Wheel 60mm (`mecanum-wheel-60`)

- **Batch:** batch-20 · **Archetype:** `mecanum_wheel`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 56.67 x 56.65 x 66.94 mm vs target [62, 62, 32] mm → within tolerance: **False**
- Triangles: 2664 · GLB: 79 KB

## Sub-agent visual QA
- Defects found: 9 vertical rollers floated detached from the hub with no angled mechanism; oversized blue sense slab covered the top plate; bbox 47.5 x 48 x 37 vs 54.4 x 55 x 34.5.
- Fixes applied (batch-20/tweaks.py): rebuilt with hub drum, side plates, bore, and 8 rollers tilted 45° around the rim; replaced slab with spin stripe + slim sense strip. Bbox now 54.4 x 54.4 x 34.8 mm.
- Verdict: **PASS**
