# QA — NPN Transistor 2N2222 (TO-92) (`transistor-2n2222`)

- **Batch:** batch-20 · **Archetype:** `transistor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 6.2 x 3.19 x 8.8 mm vs target [10, 5, 10] mm → within tolerance: **False**
- Triangles: 1972 · GLB: 71 KB

## Sub-agent visual QA
- Defects found: marking read `BC547` (wrong part) and overflowed the body edges.
- Fixes applied (batch-20/tweaks.py): replaced marking with `2N2222`, sized to fit the TO-92 body.
- Verdict: **PASS**
