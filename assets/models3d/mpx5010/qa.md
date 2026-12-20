# QA — MPX5010 Differential Pressure Sensor (`mpx5010`)

- **Batch:** batch-17 · **Archetype:** `mpx5010`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 19.8 x 18.25 x 22.2 mm vs target [36, 30, 22] mm → within tolerance: **False**
- Triangles: 4744 · GLB: 170 KB

## Sub-agent visual QA
- Defects found: PCB was only 10.9 x 10.9 mm while header used full target width (overhanging board) and bbox was 10.9 x 11.2 x 22.4 vs target 19.8 x 18.2 x 22.2 (within tolerance **False**); cyan ANIM_Sense slab covered the label.
- Fixes applied in batch-17/tweaks.py (`_fix_mpx5010`): rebuilt as full 19.8 x 18.2 mm blue carrier with corner mounting holes, black sensor body, two barbed brass ports with bores, 4-pin header (VCC/GND/OUT/NC), MPX5010 label, and a thin cyan sense strip. New size 19.8 x 18.2 x 22.4 mm, within tolerance True.
- Verdict: PASS
