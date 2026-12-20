# QA — CR2032 Coin Cell Holder + Cell (`cr2032-holder`)

- **Batch:** batch-19 · **Archetype:** `coin_cell_holder`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 25.4 x 26.7 x 8.45 mm vs target [26, 26, 8] mm → within tolerance: **True**
- Triangles: 3632 · GLB: 133 KB

## Sub-agent visual QA
- Defects found: large orange ANIM_Sense slab covered the top and hid the "CR2032" label; odd central bracket cylinder; cell sat flush without a proper holder wall/contacts; tabs were slightly detached.
- Fixes applied: rebuilt as a round black plastic holder with recessed silver CR2032 cell, visible "+ CR2032" marking, top contact clip, embedded front/back solder tabs, and a subtle sense strip on the wall top.
- Stats: 4,648 tris · 151 KB GLB · bbox within tolerance (24.4 x 26.2 x 8.7 mm).
- Verdict: **PASS**
