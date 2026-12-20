# QA — MP1584 Mini Buck Converter 3A (`mp1584-buck`)

- **Batch:** batch-19 · **Archetype:** `mini_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 23 x 17 x 4.65 mm vs target [23, 17, 7] mm → within tolerance: **True**
- Triangles: 4146 · GLB: 167 KB

## Sub-agent visual QA
- Defects found: huge orange ANIM_Sense slab covered the inductor and hid the "MP1584" marking; IC, pads and trimpot overlapped the corner mounting-hole rings; old pads dipped below Z=0 and shifted the board up 0.15 mm, burying new silkscreen.
- Fixes applied: recentered the board to Z=0, rebuilt a tidy layout (inductor, SOIC-8, diode, trimpot, caps, IN/OUT pads with labels) clear of the corner holes, put "MP1584" markings on inductor and IC, and replaced the slab with a subtle strip on the inductor edge.
- Stats: 8,336 tris · 314 KB GLB · bbox within tolerance.
- Verdict: **PASS**
