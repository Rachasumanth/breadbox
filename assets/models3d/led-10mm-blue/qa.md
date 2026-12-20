# QA — LED 10mm (Blue) (`led-10mm-blue`)

- **Batch:** batch-20 · **Archetype:** `led`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 9.2 x 9.2 x 12.86 mm vs target [10, 10, 13] mm → within tolerance: **True**
- Triangles: 1632 · GLB: 46 KB

## Sub-agent visual QA
- Defects found: lens/rim rendered red (hardcoded colour) instead of blue; rim floated below lens; legs 2.8 mm pitch.
- Fixes applied (batch-20/tweaks.py): recoloured lens and rim blue; seated rim at lens base; legs 2.54 mm pitch.
- Verdict: **PASS**
