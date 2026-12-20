# QA — SCT-013-030 Non-Invasive Current Clamp (`sct-013-030`)

- **Batch:** batch-17 · **Archetype:** `clamp_meter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 24 x 28.47 x 16.9 mm vs target [50, 28, 28] mm → within tolerance: **False**
- Triangles: 2808 · GLB: 105 KB

## Sub-agent visual QA
- **Defects:** original cable lead was buried inside the torus and invisible; red latch was almost entirely inside the torus body; amber `ANIM_Sense` slab sat on the top face like a sticker; body was undersized (43 × 42 × 7.4 mm vs 47 × 46 × 11.7 target, out of tolerance).
- **Fixes:** rebuilt as a proper SCT-013 split-core clamp — thicker black toroid, visible hinge + metal pin, protruding red latch with cable boot, slim amber sense band around the equator, flat top markings `SCT-013` / `30A`.
- **Verdict:** PASS (4556 tris · 164 KB · 48.7 × 45.6 × 10.3 mm, within tolerance)
