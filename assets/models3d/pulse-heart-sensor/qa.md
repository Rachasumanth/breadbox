# QA — MAX30102 Pulse / Heart-Rate Sensor (`pulse-heart-sensor`)

- **Batch:** batch-12 · **Archetype:** `pulse_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Frame_{T,B,L,R}`, `ANIM_Sense_Red`, `ANIM_Sense_IR`

## Stats (from re-imported GLB)
- Size: **14.0 × 22.0 × 8.0 mm** vs target [14, 22, 8] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **10,624** · GLB: **388 KB** · objects: 54
- Materials: 17 (PCB red, glass, LEDs, chip, metals, silk/ink, ANIM sense)
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA (2 inspected iterations)
- **Defect:** Pink `ANIM_Sense` slab covered the black MAX30102 glass window and hid the red/IR LEDs.
  **Fix:** Replaced with a thin emissive outline frame around the window footprint plus emissive `ANIM_Sense_Red` / `ANIM_Sense_IR` LED lens nodes; glass window, LEDs and photodiode are visible.
- **Defect:** `MAX30102` board label overlapped the chip's top row of pins.
  **Fix:** Shrank IC to 3.7×3.7 mm and repositioned/resized label (0.85 mm) between chip pins and window frame; label fully legible in top view.
- **Defect:** 6-pin header bases covered the two bottom mounting holes.
  **Fix:** Kept two mounting holes at the top end only, tightened header to 2.0 mm pitch / 1.95 mm bases and exact 8.0 mm overall height.
- **Improvement:** Added pin labels `VIN GND SCL SDA INT IRD`, dark window base, central photodiode, and two SMD passives.

## Verdict
**PASS** — recognizable red MAX30102 module with black glass window, red and IR LED lenses, photodiode, IC, 6-pin header with legible pin labels and pulsing sense nodes; bbox exact, budget well within limits.

## Honest limitations
- 6-pin header uses compact 2.0 mm pitch instead of standard 2.54 mm to fit the 14 mm board width.
- Only two mounting holes (top end); bottom holes were removed to avoid header overlap.
- Red/IR emitters are static lens geometry driven as emissive sense nodes; no live PPG waveform or heart-rate simulation.
- Pin naming (`IRD` etc.) follows common modules and may vary by vendor.
