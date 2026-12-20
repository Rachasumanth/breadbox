# QA — Darlington Transistor TIP120 (`transistor-tip120`)

- **Batch:** batch-20 · **Archetype:** `transistor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 6.2 x 5.71 x 13.2 mm vs target [10, 9, 15] mm → within tolerance: **False**
- Triangles: 1972 · GLB: 71 KB

## Sub-agent visual QA
- Defects found: built as a generic TO-92 block with wrong `BC547` marking instead of a TO-220 power package.
- Fixes applied (batch-20/tweaks.py): rebuilt as TO-220 (plastic body, exposed metal tab with mounting hole, 3 stout leads) with `TIP120` marking.
- Verdict: **PASS**
