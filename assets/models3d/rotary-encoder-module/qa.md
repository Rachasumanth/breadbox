# QA — KY-040 Rotary Encoder Module (`rotary-encoder-module`)

- **Batch:** batch-08 · **Archetype:** `rotary_encoder`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Horn_Knob` (knob rotation), `ANIM_LED_Green` (status LED)

## Stats (from re-imported GLB)
- Size: **32 × 20 × 23.66 mm** vs target [32, 20, 24] mm → diff [0.0, 0.0, −0.34] mm · within tolerance: **True**
- Triangles: **10544** · GLB: **372 KB** · objects: 40
- Cameras/lights/textures in GLB: 0 / 0 / 0
- Materials: ANIM_LED_Green, Encoder_Bushing, Encoder_Dark, Encoder_Knob, Encoder_Line, Encoder_Metal, Encoder_Shaft, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0

## Sub-agent visual QA (4 inspected iterations)
**Defects found (iteration 1):**
1. 5-pin header pins were 20.4 mm tall (driven by target bbox height) and towered above the knob like antennas, dominating the silhouette.
2. Knob was a plain oversized black cylinder sitting directly on the metal body with no shaft/bushing/pointer; its overhang covered `VCC / SW / DT` pin labels.
3. Status LED overlapped the lower-right mounting-hole gold ring.
4. Encoder had no side mounting ears, knurling or rotation indicator.

**Fixes applied (`batch-08/tweaks.py`):**
- Rebuilt the header with 5 mm pins and readable `GND / VCC / SW / DT / CLK` labels at y = 6.3, clear of the knob.
- Built a proper encoder stack: metal body + side mounting ears + front detent tab, threaded bushing with thread rings, steel shaft, and a knurled black knob with white pointer line joined into `ANIM_Horn_Knob` (top at 23.5 mm, close to the 24 mm target).
- Shifted encoder/knob centre forward (y = −1.2) so the knob clears all pin labels.
- Moved `ANIM_LED_Green` to (10.8, −3.6), clear of the corner ring.

**Final inspection (iteration 4):** Knurled knob with pointer, bushing/shaft, metal encoder body with ears, 5-pin header with all labels readable, `KY-040` marking and LED all clean; no clipping/floating; bbox OK.

## Limitations
- Header is vertical (5 mm pins) rather than the right-angle header found on some KY-040 boards.
- Push-switch contact is integrated in the encoder body; no separate animated `ANIM_Button` node (SW pin labelled only).
- No SMD pull-up resistors/capacitors on the PCB.

**Verdict: PASS**
