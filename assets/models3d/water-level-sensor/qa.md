# QA — Water Level Sensor Module (`water-level-sensor`)

- **Batch:** batch-12 · **Archetype:** `water_level`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Blue`, `ANIM_Sense_Frame_{T,B,L,R}`

## Stats (from re-imported GLB)
- Size: **60.0 × 20.0 × 8.0 mm** vs target [60, 20, 8] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **6,728** · GLB: **255 KB** · objects: 42
- Materials: 10 (PCB, gold, metals, silk/ink, ANIM LED/sense)
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA (2 inspected iterations)
- **Defect:** Large cyan `ANIM_Sense` plate covered the entire exposed gold trace area, hiding the sensor's hero feature.
  **Fix:** Replaced with a thin emissive outline frame around the trace field (`ANIM_Sense_Frame_*`); all gold traces are exposed.
- **Defect:** Gold traces were plain uniform bars rather than a real interdigitated water-level comb.
  **Fix:** Rebuilt as 12 alternating gold fingers fed from top and bottom horizontal bus bars (interdigitated comb pattern).
- **Defect:** Blue LED overlapped the bottom-right mounting-hole gold ring.
  **Fix:** Moved LED to (22.5, -6.6) mm, clear of hole ring, trace frame and label.
- **Improvement:** Adjusted `VCC/GND/S` label spacing and trimmed header to exact 8.0 mm overall height; board label repositioned clear of frame and silk border.

## Verdict
**PASS** — recognizable water-level module with blue PCB, interdigitated gold traces, 3-pin header, LED, `WATER LEVEL` label and pulsing sense frame; bbox exact, budget well within limits.

## Honest limitations
- Gold traces are stylized geometry (raised bars), not etched copper or solder-tinned fingers; no moisture/water simulation.
- Header is centered at the back edge rather than offset to one end.
- Trace count (12) is lower than some 15–20 finger commercial modules.
- LED is blue as configured (many boards use red/green).
