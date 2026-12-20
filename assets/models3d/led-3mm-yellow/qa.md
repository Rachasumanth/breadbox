# QA — LED 3mm (Yellow) (`led-3mm-yellow`)

- **Batch:** batch-20 · **Archetype:** `led`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 3.35 x 2.76 x 5.58 mm vs target [3, 3, 6] mm → within tolerance: **True**
- Triangles: 1632 · GLB: 46 KB

## Sub-agent visual QA
- Defects found: lens/rim rendered red (hardcoded colour) instead of yellow; rim floated below lens; legs 2.8 mm pitch.
- Fixes applied (batch-20/tweaks.py): recoloured lens and rim yellow; seated rim at lens base; legs 2.54 mm pitch.
- Verdict: **PASS**
