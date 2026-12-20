# QA — RCWL-0516 Microwave Radar Sensor (`rcwl-0516`)

- **Batch:** batch-17 · **Archetype:** `radar_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 31 x 20 x 10.2 mm vs target [31, 20, 10] mm → within tolerance: **True**
- Triangles: 7484 · GLB: 276 KB

## Sub-agent visual QA
- Defects found: large red ANIM_Sense slab covered the 2x2 patch antennas; trimpot and LED overlapped corner mounting holes; pin labels were hidden under the antenna patches and were generic P1..P4; IC intersected the right-hand patches.
- Fixes applied in batch-17/tweaks.py (`_fix_rcwl`): replaced slab with a slim cyan frame around the antenna grid, shrank patches to expose real pin labels (3V3/GND/OUT/CDS), moved/shrunk trimpot and moved LED clear of holes, shifted IC clear of patches, added RCWL-0516 board marking.
- Verdict: PASS
