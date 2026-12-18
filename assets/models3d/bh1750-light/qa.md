# QA — BH1750 Digital Light Sensor (`bh1750-light`)

- **Batch:** batch-11 · **Archetype:** `i2c_sensor` (variant `bh1750`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Window` (optical window pulses), `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **20 × 16 × 6.0 mm** vs target [20, 16, 6] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **7634** · GLB: **285 KB** · objects: 35
- Materials: ANIM_LED_Green, ANIM_Sense_Glass, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0

## Sub-agent visual QA
**Iteration 1 defects**
- The kit's `ANIM_Sense` cube (5×4.4×2.7 mm) sat over the whole BH1750 chip, completely hiding both the IC and its optical window.
- Green LED at (7, -5.4) overlapped the bottom-right mounting hole/gold ring.
- Header pins made the model 8.3 mm tall vs the 6 mm target (only just inside tolerance).

**Fixes applied (`_batches/batch-11/tweaks.py`, `_bh1750`)**
- Deleted the oversized `ANIM_Sense` cube and chip-top label; renamed the optical window to `ANIM_Sense_Window` with a subtle blue-emissive glass material so it remains the pulsing sensor node while the black BH1750 IC body and its 6 pins stay fully visible.
- Moved `ANIM_LED_Green` to the free right-hand strip at (8.3, 1.5).
- Rebuilt the 4-pin header lower-profile (base 1.8 mm, pin 2.6 mm) so total height is exactly 6.0 mm.

**Iteration 2 inspection**
- BH1750 chip + blue optical window read clearly in iso/top/front; `BH1750` PCB marking and `VCC GND SCL SDA` labels readable; LED and all four corner holes distinct; no clipping/floating; header pins upright.

**Limitations**
- Header pins are shorter than a full-size 2.54 mm header to satisfy the 6 mm bbox target.
- No I2C pull-up resistors or address solder pads modeled on the front.

**Verdict: PASS**
