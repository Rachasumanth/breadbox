# QA — IR Line Tracking Sensor (`ir-line-sensor`)

- **Batch:** batch-01 · **Archetype:** `ir_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`, `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **32.0 × 10.0 × 9.2 mm** vs target [32, 10, 9] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **7272** · GLB: **264 KB** · objects: 41
- Materials: ANIM_LED_Green, ANIM_Sense_Mat, Brass_Screw, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, IR_0, IR_1, IR_Lens_0, IR_Lens_1, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Screw_Slot, Silk_#F5F5F0, Trimpot_#1E5BC6

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - Blue trimpot collided with the OUT header base and overlapped the corner hole region.
  - LM393 IC covered the GND pin label and sat directly under the VCC/GND/OUT labels.
  - `ANIM_Sense` cyan block covered the middle of the "IR LINE" marking (read "IR   E").
  - Green LED sat on top of the bottom-right mounting-hole gold ring.
  - 4 mm corner mounting holes were oversized for the 10 mm-wide PCB, crowding the trimpot and LED.
- **Fixes applied (`tweaks.py`):**
  - Shrank mounting holes to 1.8 mm with 2.5 mm gold rings at the corners.
  - Moved LM393 toward the front (-0.8 mm) and labels to a clear strip between IC and header; scaled labels to 0.85 for spacing.
  - Scaled trimpot to 4.0 mm and moved it into the clear right-end zone; moved `ANIM_LED_Green` to the clear front-right area.
  - Replaced the sense block with a thin emissive `ANIM_Sense` strip along the front edge; repositioned "IR LINE" marking clear of IC and strip.
- **Verified (iteration 2):** green PCB, two black IR emitter/photodiode eyes with purple lenses, LM393 comparator, blue trimpot, 3-pin header with readable VCC/GND/OUT labels, readable "IR LINE" marking, clear LED, corner holes; no collisions or hidden labels; bbox OK; 264 KB / 7.3k tris; no cameras, lights or textures.
- **Final verdict: PASS**

## Honest limitations
- 3-pin header sits centred on the back edge (kit spacing cap) rather than at one end as on some TCRT5000 modules; pin labels are small (0.85 scale) to fit between IC and header.
- IR emitters are simplified cylinders with purple lens discs (no domed clear packages); no onboard second (output) LED.
- Working nodes: `ANIM_LED_Green`, `ANIM_Sense`.
