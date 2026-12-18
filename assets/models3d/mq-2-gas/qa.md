# QA — MQ-2 Gas & Smoke Sensor (`mq-2-gas`)

- **Batch:** batch-05 · **Archetype:** `mq_gas`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`, `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **32 × 22 × 16.2 mm** vs target [32, 22, 16] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **12636** · GLB: **457 KB** · objects: 68
- Materials: ANIM_LED_Green, ANIM_Sense_Mat, Brass_Screw, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, MQ_Band, MQ_Base, MQ_Dark, MQ_Mesh, MQ_Rib, MQ_Rim, MQ_SMD, MQ_SMD_Tan, Metal_Silver, PCB_Main, Plastic_Black, Screw_Slot, Silk_#F5F5F0, Trimpot_#1E5BC6
- Cameras/lights/textures: none

## Sub-agent visual QA

### Iteration 1 — defects found
1. **Can covered pin labels:** the 15.2 mm-diameter can centred at (−3.84, 0.2) overlapped the silkscreen labels, hiding `VCC` and part of `GND`.
2. **Trimpot on mounting hole:** the blue trimpot at (11.6, 6.4) sat on top of the top-right mounting hole ring.
3. **LED on mounting hole:** the green LED at (13, −8.6) sat inside the bottom-right mounting hole ring.
4. **Can read as a plain cylinder:** smooth steel cylinder with rings looked more like a tin can than a woven metal-mesh sensor housing; no `ANIM_Sense` node existed for this sensor.
5. Marking `MQ-2` overlapped the can footprint edge.

### Iteration 2 — fixes applied (`batch-05/tweaks.py`)
1. Re-centred and resized the sensor to a black bakelite base (r 7.0 mm) + mesh can (r 6.7 mm) at (−3.8, −1.2), clearing all four header labels (`VCC GND DO AO` now fully readable).
2. Moved `LM393` to (8.2, −5.0), the trimpot to (11.0, 1.6) and the green LED to (8.8, −8.8), all clear of corner holes, can and labels; added readable `LM393` mark.
3. Added `ANIM_Sense` as a thin pulsing ring around the can base on the PCB.
4. Added 16 vertical mesh ribs over the can (plus 5 horizontal bands) so the housing reads as a woven metal-mesh cage; added small SMD passives.

### Iteration 3 — polish
- Moved `MQ-2` marking up slightly (y −9.35, size 1.2) so it no longer touches the bottom white silk border while staying clear of the can base.

### Re-inspection
Iso/top/front renders confirm mesh can with visible grid, black base, 4-pin header with readable labels, `LM393` chip, blue trimpot, green LED, readable `MQ-2` marking and blue sense ring; no clipping or floating parts. Bbox centred X/Y with base at Z=0.

### Honest limitations
- Mesh is stylised as steel can + 5 horizontal bands + 16 vertical ribs rather than a true woven mesh texture.
- Sensor's 6 underside legs are not modelled as separate pins (they are hidden inside the base/PCB joint on a real breakout); overall height 16.2 mm vs 16 mm is set by the header pins (within tolerance).

### Verdict: **PASS**
