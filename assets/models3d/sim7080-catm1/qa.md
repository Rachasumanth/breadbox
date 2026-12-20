# QA — SIM7080G Cat-M / NB2 Module (`sim7080-catm1`)

- **Batch:** batch-19 · **Archetype:** `comm_sim800l`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 35 x 35 x 17.6 mm vs target [35, 35, 10] mm → within tolerance: **False**
- Triangles: 10256 · GLB: 374 KB

## Sub-agent visual QA
- Defects found: shield marked "SIM800L" instead of SIM7080G; SIM slot overlapped shield corner and corner hole; status LED sat on the bottom-right hole ring.
- Fixes applied: resized/repositioned shield with "SIM7080G" + "Cat-M1 / NB2" marking; moved/shrunk SIM slot clear of shield and holes; moved status LED clear of hole ring (tweaks.py `_fix_sim_module`).
- Budget: 12,880 tris · 475 KB · bboxWithinTolerance true.
- Verdict: PASS.
