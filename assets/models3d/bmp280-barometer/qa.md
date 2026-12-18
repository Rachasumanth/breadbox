# QA — BMP280 Barometric Pressure Sensor (`bmp280-barometer`)

- **Batch:** batch-04 · **Archetype:** `i2c_sensor` (variant `bmp280`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense` (metal sensor lid), `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **20.0 × 16.0 × 6.0 mm** vs target [20, 16, 6] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **7978** · GLB: **299 KB** · objects: 29
- Materials: ANIM_LED_Green, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Sensor_Lid, Silk_#F5F5F0, Vent_Dark
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - Blue `ANIM_Sense` box was placed over the metal sensor lid at the same size, hiding the metal can completely (looked like a blue cube).
  - Green LED sat inside the bottom-right mounting-hole gold ring.
  - 4-pin header pins were 4.5 mm tall, giving 8.3 mm total height vs 6 mm target (only barely within tolerance).
- **Fixes applied (`tweaks.py`):**
  - Deleted the blue box and renamed the metal `Sensor_Can` lid to `ANIM_Sense`, so the metallic lid (with dark vent hole) is visible and is itself the simulation-pulsed node.
  - Moved LED to clear PCB space right of the lid.
  - Shortened the 4 header pins to 2.2 mm so total height is exactly 6.0 mm.
- **Re-inspection (iterations 2–3):** purple PCB, metallic sensor lid with vent hole, `BMP280` marking, `VCC GND SCL SDA` pin labels, 4-pin header and green LED all visible; no clipping or floating parts; bbox exact.
- **Limitations:** sensor lid is a simple beveled metal can with a single vent hole (no laser-drilled port membrane or Bosch marking); `ANIM_Sense` shares the lid mesh so the whole can pulses rather than a separate sensing face.

**Verdict: PASS**
