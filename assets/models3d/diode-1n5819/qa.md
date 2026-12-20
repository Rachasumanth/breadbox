# QA — Schottky Diode 1N5819 1A (`diode-1n5819`)

- **Batch:** batch-20 · **Archetype:** `diode`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 7.92 x 3.2 x 3.2 mm vs target [8, 4, 4] mm → within tolerance: **True**
- Triangles: 912 · GLB: 27 KB

## Sub-agent visual QA
- Defects found: blank body with no part marking (cathode band present).
- Fixes applied (batch-20/tweaks.py): added `5819` marking on the body.
- Verdict: **PASS**
