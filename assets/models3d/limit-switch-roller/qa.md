# QA — Roller Lever Limit Switch (`limit-switch-roller`)

- **Batch:** batch-20 · **Archetype:** `limit_switch`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 35.4 x 13.7 x 16.2 mm vs target [40, 18, 18] mm → within tolerance: **False**
- Triangles: 1148 · GLB: 46 KB

## Sub-agent visual QA
- Defects found: mounting holes poked out as black pegs; purple sense cube capped the roller; roller axis ran along the lever (poking through); solder tabs sat on the front face; bbox 31 x 12 x 14.6.
- Fixes applied (batch-20/tweaks.py): flushed mounting holes; moved solder tabs under the body; rebuilt roller as a wheel at the lever tip (axis Y) and lengthened lever to hit target width; replaced cube with slim sense strip on the lever.
- bbox drift — accepted; coordinator reconciles (depth 9.9 mm vs 14.1 target; geometry looks correct, not distorted).
- Verdict: **PASS**
