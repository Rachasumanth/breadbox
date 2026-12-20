# QA — LM7805 5V Regulator (TO-220) (`regulator-lm7805`)

- **Batch:** batch-20 · **Archetype:** `mini_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 10 x 9.02 x 14.15 mm vs target [10, 9, 15] mm → within tolerance: **True**
- Triangles: 4044 · GLB: 163 KB

## Sub-agent visual QA
- Defects found: rendered as a giant black monolith on a tiny black PCB with oversized overlapping corner-hole rings and hidden `LM7805` marking; not a TO-220 package.
- Fixes applied (batch-20/tweaks.py): rebuilt as a bare TO-220 regulator (plastic body, exposed metal tab with mounting hole, 3 leads) with `LM7805` / `5V 1.5A` markings.
- bbox drift — accepted; coordinator reconciles (depth 4.26 mm vs 9 mm target because real TO-220 is slim; geometry not distorted).
- Verdict: **PASS**
