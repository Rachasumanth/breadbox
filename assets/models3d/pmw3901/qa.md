# QA — PMW3901 Optical Flow Sensor (`pmw3901`)

- **Batch:** batch-20 · **Archetype:** `bio_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 32 x 28 x 12.2 mm vs target [32, 28, 12] mm → within tolerance: **True**
- Triangles: 4512 · GLB: 168 KB

## Sub-agent visual QA
- Defects found: large red ANIM_Sense slab hid the optical flow window; header pins were generically labelled P1–P4; no part marking.
- Fixes applied: replaced ANIM_Sense with a thin strip on the front PCB edge; relabelled header VCC/GND/SCK/MOSI; added "PMW3901" silkscreen marking.
- Verified on re-render: black PCB, purple optical window, 4-pin header with labels, mounting holes, subtle sense strip. Stats within budget (7782 tris, 292 KB), bbox within tolerance. Verdict **PASS**.
