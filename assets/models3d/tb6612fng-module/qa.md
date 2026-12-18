# QA — TB6612FNG Motor Driver (`tb6612fng-module`)

- **Batch:** batch-01 · **Archetype:** `driver_tb6612`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`

## Stats (from re-imported GLB)
- Size: **20.0 × 20.0 × 8.2 mm** vs target [20, 20, 8] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **15917** · GLB: **634 KB** · objects: 83
- Materials: ANIM_LED_Red, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - "TB6612FNG" silkscreen marking was placed under the front 7-pin header row and was completely hidden in top/iso views.
  - Red power LED sat under the top-right header base, mostly occluded.
  - 7-pin headers (2.4 mm pitch, 2.5 mm bases) overran the 20 mm board corners and covered the mounting-hole rings.
  - No pin labels; module was hard to distinguish from a generic driver board.
- **Fixes applied (`tweaks.py`):**
  - Rebuilt both 7-pin headers at 2.1 mm pitch, 2.1 mm bases, 1.0 mm further inboard; replaced pins with low-poly cylinders.
  - Shrank mounting holes to 1.9 mm with 2.5 mm gold rings at the corners, clear of headers.
  - Moved "TB6612FNG" marking to the open strip above the IC; moved `ANIM_LED_Red` to the clear top-right area.
  - Added all 14 pin labels (AO1 AO2 BO1 BO2 VM GND VCC / PWMA AIN1 AIN2 STBY BIN1 BIN2 PWMB), lightly decimated to keep GLB under 700 KB.
  - Decimated IC legs 0.5 to trim GLB from 775 KB to 634 KB.
- **Verified (iteration 3):** purple PCB, TB6612 IC with mark, "TB6612FNG" marking, 14 readable pin labels, visible red LED, clear corner mounting holes; no collisions or hidden parts; bbox OK; 634 KB / 15.9k tris; no cameras, lights or textures.
- **Final verdict: PASS**

## Honest limitations
- Header pitch is 2.1 mm rather than 2.54 mm to keep headers clear of the corner mounting holes on the 20 mm board.
- Pin labels are decimated ~15% for size budget; slightly softer edges at extreme zoom.
- No bulk capacitor or standby/jumper details present on some TB6612 breakout variants.
- Working nodes: `ANIM_LED_Red`.
