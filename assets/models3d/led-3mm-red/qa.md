# QA — LED 3mm (Red) (`led-3mm-red`)

- **Batch:** batch-20 · **Archetype:** `led`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 3.35 x 2.76 x 5.58 mm vs target [3, 3, 6] mm → within tolerance: **True**
- Triangles: 1632 · GLB: 46 KB

## Sub-agent visual QA
- Defects found: flange rim sat near Z=0 leaving the lens floating above it; legs at 2.8 mm pitch.
- Fixes applied (batch-20/tweaks.py): moved rim up to the base of the lens; set leg pitch to 2.54 mm.
- Verdict: **PASS**
