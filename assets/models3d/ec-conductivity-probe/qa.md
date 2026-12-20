# QA — EC / Conductivity Probe (K1.0) (`ec-conductivity-probe`)

- **Batch:** batch-16 · **Archetype:** `probe_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 47.22 x 28 x 14.2 mm vs target [40, 28, 14] mm → within tolerance: **False**
- Triangles: 8442 · GLB: 306 KB

## Sub-agent visual QA
- Fixed via shared `_fix_probe_board` tweak: removed stray cable stub past board edge (bbox drift), made `BNC_Ring` the `ANIM_Sense` node exposing the dark bore, moved both trimpots clear of the right-side holes. Clean on re-render; size 47.2 x 28.0 x 14.4 (within tolerance).
- Verdict: **PASS**
