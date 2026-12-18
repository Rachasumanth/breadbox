# QA — MAX7219 8x8 LED Matrix Module (`max7219-led-matrix`)

- **Batch:** batch-11 · **Archetype:** `display_matrix`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Screen` (live matrix overlay)

## Stats (from re-imported GLB)
- Size: **40 × 40 × 12.2 mm** vs target [40, 40, 12] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **17370** · GLB: **617 KB** · objects: 95
- Materials: ANIM_Screen_Mat, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Matrix_Dark, Matrix_LED_Dot, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0

## Sub-agent visual QA
**Iteration 1 defects**
- Pin labels (`VCC GND DIN CS CLK`) were completely hidden under the 32.8 mm bezel edge (bezel reached y=16.9, labels sat at y=16.6), so the 5-pin header had no readable markings.
- Matrix face was a featureless dark slab with no 8×8 LED dot grid, so it did not read as an LED matrix module.

**Fixes applied (`_batches/batch-11/tweaks.py`, `_max7219`)**
- Rebuilt bezel at 30×30 mm shifted to y=-1.2 so the back strip is clear; moved pin labels to y=16.15. All five labels now read cleanly in top and iso views.
- Added a dark-red 8×8 dot matrix (64 beveled LED dots, pitch 3.3 mm) on a recreated `ANIM_Screen` plane at z=5.04 mm, 0.04 mm above the bezel top (no z-fighting). Dot tops sit 0.06 mm above the plane, safely below the runtime overlay at plane top +0.14 mm, so the live canvas fully covers the static grid during simulation.

**Iteration 2 inspection**
- 8×8 grid reads clearly in iso/top/front; header pins upright and unclipped; `MAX7219 8x8` front marking readable and correctly oriented; 4 corner mounting holes clear; no floating/intersecting parts. Overlay plane cleanly above bezel face.

**Limitations**
- Static LED dots are purely decorative and hidden by the live canvas overlay at runtime; matrix content comes from `SimState`/`displayType: matrix`.
- No MAX7219 driver IC is modeled on the back of the PCB (not visible in the module's front-facing layout).

**Verdict: PASS**
