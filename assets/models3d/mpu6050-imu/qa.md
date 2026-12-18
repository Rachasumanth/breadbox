# QA — MPU6050 6-Axis IMU (GY-521) (`mpu6050-imu`)

- **Batch:** batch-04 · **Archetype:** `gy521`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **21.0 × 16.0 × 9.2 mm** vs target [21, 16, 9] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **9800** · GLB: **351 KB** · objects: 61
- Materials: ANIM_LED_Green, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0, Silkscreen_White
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - White axis cross was placed directly on top of the MPU6050 chip, z-fighting with the chip top and crossing out the `MPU6050` label.
  - Green LED sat inside the bottom-right mounting-hole gold ring.
  - `GY-521` marking was clipped by the bottom-left mounting-hole ring.
- **Fixes applied (`tweaks.py`):**
  - Removed the chip-top cross and added an axis cross with arrowheads on free PCB silkscreen area beside the chip.
  - Moved `GY-521` label to the clear front strip between the two lower mounting holes (bold, readable).
  - Moved LED to a clear spot right of the chip, away from the hole ring.
- **Re-inspection (iterations 2–3):** purple PCB, `MPU6050` chip label and pins readable, axis cross visible beside chip, 8-pin header along back edge, green LED clear of holes; no clipping or floating parts.
- **Limitations:** axis cross is a simplified silkscreen graphic without X/Y lettering; MPU6050 is a plain QFN block with pin rows rather than a detailed land-grid package; no `ANIM_Sense` node (only the status LED is simulation-bound, as for this sensor).

**Verdict: PASS**
