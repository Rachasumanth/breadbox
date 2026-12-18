# QA — A3144 Hall Effect Sensor Module (`hall-sensor-a3144`)

- **Batch:** batch-12 · **Archetype:** `sensor_board` (variant `hall`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`, `ANIM_Sense_Frame_{T,B,L,R}`

## Stats (from re-imported GLB)
- Size: **20.0 × 14.0 × 8.0 mm** vs target [20, 14, 8] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **7,412** · GLB: **270 KB** · objects: 34
- Materials: 11 (PCB, TO-92 black, metals, silk/ink, ANIM LED/sense)
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA (2 inspected iterations)
- **Defect:** Pin labels ran together as `VCCGNDOUT` with no spacing.
  **Fix:** Reduced label size to 0.8 mm on 2.54 mm pitch; `VCC`, `GND`, `OUT` now have clear gaps.
- **Defect:** TO-92 legs floated in front of the sensor body instead of attaching to it.
  **Fix:** Rebuilt as a D-shaped TO-92 body (flat front face + rounded back) with 3 legs embedded into the PCB and body base.
- **Defect:** Oversized blue `ANIM_Sense` cube covered part of the bottom-left mounting-hole ring and board marking.
  **Fix:** Replaced with a thin emissive outline frame around the sensor footprint (`ANIM_Sense_Frame_*`).
- **Defect:** `3144` marking was on top of the body; board marking overlapped the sense cube.
  **Fix:** Moved body marking to the flat front face as `A3144`; repositioned board `A3144` label clear of body, frame and silk border.
- **Improvement:** Header trimmed to exact 8.0 mm overall height; LED verified clear of top-right hole ring.

## Verdict
**PASS** — recognizable A3144 hall module with blue PCB, D-shaped TO-92 sensor with 3 legs and `A3144` marking, 3-pin header, LED and pulsing sense frame; bbox exact, budget well within limits.

## Honest limitations
- TO-92 body is stylized (front box + cylinder) and slightly wider than a real A3144 package.
- Legs are straight vertical pins entering the PCB; no bent leadframe or solder fillets.
- Marking is simplified to `A3144`; no pull-up resistor or capacitor modeled.
- Board `A3144` label is close to the front silk border and foreshortened in the low front view.
