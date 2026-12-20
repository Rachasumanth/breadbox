# QA — LED 5mm (Yellow) (`led-5mm-yellow`)

- **Batch:** batch-20 · **Archetype:** `led`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 4.6 x 4.6 x 7.66 mm vs target [5, 5, 8] mm → within tolerance: **True**
- Triangles: 1632 · GLB: 46 KB

## Sub-agent visual QA
- Defects found: lens/rim rendered red (hardcoded colour) instead of yellow; rim floated below lens; legs 2.8 mm pitch.
- Fixes applied (batch-20/tweaks.py): recoloured lens and rim yellow; seated rim at lens base; legs 2.54 mm pitch.
- Verdict: **PASS**
