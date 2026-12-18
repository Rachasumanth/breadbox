# QA — VL53L0X Time-of-Flight Distance Sensor (`vl53l0x-tof`)

- **Batch:** batch-11 · **Archetype:** `tof`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Lens0`, `ANIM_Sense_Lens1` (optical windows pulse), `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **20 × 12 × 6.0 mm** vs target [20, 12, 6] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **8028** · GLB: **294 KB** · objects: 33
- Materials: ANIM_LED_Green, ANIM_Sense_Lens, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0, ToF_Housing_0, ToF_Housing_1, ToF_Ring

## Sub-agent visual QA
**Iteration 1 defects**
- The kit's cyan `ANIM_Sense` slab (7×4×0.6 mm) covered both ToF optical windows/housings, hiding the hero dual-aperture feature.
- Pin labels (`VCC GND SCL SDA`) were sandwiched between housing rear edge (y=2.9) and header base (y=3.15), so they were clipped/hidden in top view.
- Green LED at (7.2, -3.6) overlapped the bottom-right mounting hole/gold ring.
- Header pins made the model 8.3 mm tall vs the 6 mm target.

**Fixes applied (`_batches/batch-11/tweaks.py`, `_vl53l0x`)**
- Removed the covering `ANIM_Sense` slab; rebuilt the two black housings (4.2×4.4×3.2 mm) at y=-0.9 with visible aperture rings and made the two lenses `ANIM_Sense_Lens0/1` with a subtle cyan-emissive glass material.
- Rebuilt the 4-pin header (base 1.8 mm, pin 2.6 mm → 6.0 mm total) and placed labels at y=2.55, clear between housings (max y=1.3) and header base (min y=3.15). Moved `VL53L0X` marking to y=-4.5.
- Moved `ANIM_LED_Green` to the free right-hand strip at (7.5, 0.2).

**Iteration 2 inspection**
- Two optical windows with silver rings and glowing teal lenses read clearly; housings sit solidly on PCB; all four pin labels and `VL53L0X` marking readable; LED and corner holes distinct; no clipping/floating.

**Limitations**
- Header pins are shorter than a full-size 2.54 mm header to meet the 6 mm bbox target.
- No I2C level-shifter/regulator passives modeled on the front.

**Verdict: PASS**
