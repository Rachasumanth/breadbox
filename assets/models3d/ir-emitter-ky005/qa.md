# QA — IR Emitter Module (KY-005) (`ir-emitter-ky005`)

- **Batch:** batch-19 · **Archetype:** `ir_pair`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 30 x 16 x 8.2 mm vs target [30, 16, 8] mm → within tolerance: **True**
- Triangles: 5940 · GLB: 218 KB

## Sub-agent visual QA
- Defects found: built as receiver variant — included an unused HX1838 receiver dome, a 4-pin header with generic P1–P4 labels, purple ANIM_Sense slab on the dome, and LED on the corner hole ring.
- Fixes applied: rebuilt as a proper KY-005 emitter module: 5 mm dark IR LED (legs, rim, dome) on left, axial tan resistor, 3-pin header labelled SIG/VCC/GND, red indicator LED, "KY-005 IR" marking and thin front-edge sense strip (tweaks.py `_fix_ir_emitter`).
- Budget: 7,532 tris · 275 KB · bboxWithinTolerance true.
- Verdict: PASS.
