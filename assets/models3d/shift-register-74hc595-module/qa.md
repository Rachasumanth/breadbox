# QA — 74HC595 Shift Register Module (`shift-register-74hc595-module`)

- **Batch:** batch-20 · **Archetype:** `dip_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 22 x 21 x 10.2 mm vs target [22, 21, 10] mm → within tolerance: **True**
- Triangles: 9708 · GLB: 356 KB

## Sub-agent visual QA
- Defects found: purple ANIM_Sense slab sat on top of the DIP chip hiding the `74HC595` marking; header pins labeled generic P1–P4.
- Fixes applied (batch-20/tweaks.py): removed slab, added slim front-edge sense strip; relabelled header pins VCC/GND/SER/CLK.
- Verdict: **PASS**
