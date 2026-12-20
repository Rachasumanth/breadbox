# QA — TCS3200 / TCS230 Color Sensor (`tcs3200`)

- **Batch:** batch-17 · **Archetype:** `tcs3200`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 36 x 32 x 12.2 mm vs target [36, 32, 12] mm → within tolerance: **True**
- Triangles: 10572 · GLB: 377 KB

## Sub-agent visual QA
- Defect found: the ANIM_Sense amber slab (9.4 x 8.3 x 1.2 mm) completely covered the central photodiode grid.
- Fix applied in batch-17/tweaks.py (`_fix_tcs3200`): replaced the slab with a slim amber perimeter frame around TCS_Grid so the photodiode array is visible; 4 white LEDs, headers and TCS3200 chip label intact.
- Verdict: PASS
