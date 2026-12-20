# QA — SIM7600 4G LTE Module (H-shell) (`sim7600-4g`)

- **Batch:** batch-19 · **Archetype:** `comm_sim800l`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 85 x 60 x 17.6 mm vs target [85, 60, 15] mm → within tolerance: **False**
- Triangles: 10256 · GLB: 374 KB

## Sub-agent visual QA
- Defects found: shield marked "SIM800L" instead of SIM7600; SIM card slot overlapped the shield corner and clipped the bottom-right corner hole; tiny shield marking.
- Fixes applied: resized/repositioned shield with "SIM7600G-H" + "4G LTE Cat-4" marking; moved/shrunk SIM slot clear of shield and mounting holes (tweaks.py `_fix_sim_module`).
- Budget: 12,362 tris · 456 KB · bboxWithinTolerance true.
- Verdict: PASS.
