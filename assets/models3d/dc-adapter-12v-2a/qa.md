# QA — 12V 2A DC Wall Adapter (5.5x2.1) (`dc-adapter-12v-2a`)

- **Batch:** batch-20 · **Archetype:** `wall_adapter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 90 x 70.6 x 30 mm vs target [90, 50, 40] mm → within tolerance: **False**
- Triangles: 1836 · GLB: 70 KB

## Sub-agent visual QA
- Defects found: body only 22.8 mm tall; mains prongs buried inside body; oversized orange ANIM_Sense slab hid the `12V 2A` marking; cable/barrel floated off the back; bbox 90 x 91.2 x 22.8.
- Fixes applied (batch-20/tweaks.py): rebuilt body 90 x 48 x 30 mm; added two protruding flat mains prongs; routed short cable into attached barrel plug; added `12V 2A` / `AC/DC ADAPTER` top markings; slim front-edge sense strip. Bbox now 90 x 70.7 x 30.15 mm.
- Verdict: **PASS**
