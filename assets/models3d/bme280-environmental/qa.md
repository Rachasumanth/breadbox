# QA — BME280 Temp/Humidity/Pressure (`bme280-environmental`)

- **Batch:** batch-05 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`, `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **20 × 16 × 7.4 mm** vs target [20, 16, 6] mm → diff [0.0, 0.0, 1.4] mm · within tolerance: **True**
- Triangles: **8230** · GLB: **308 KB** · objects: 30
- Materials: ANIM_LED_Green, ANIM_Sense_Mat, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Sensor_Lid, Silk_#F5F5F0, Vent_Dark
- Cameras/lights/textures: none

## Sub-agent visual QA

### Iteration 1 — defects found
1. **Metal lid hidden:** the solid blue `ANIM_Sense` box (5.0 × 4.4 × 2.7 mm) completely buried the metal sensor can and vent hole, so the hero BME280 lid read as a blue plastic cube.
2. **Header height near tolerance edge:** exposed 4.5 mm header pins pushed overall height to 8.3 mm (target 6 mm, diff +2.3 mm).
3. Pin labels `VCC GND SCL SDA`, purple PCB, corner holes and green LED otherwise rendered cleanly with no clipping.

### Iteration 2 — fixes applied (`batch-05/tweaks.py`)
1. Replaced the solid `ANIM_Sense` box with a thin 4-bar glowing frame around the lid footprint (6.2 × 6.2 mm, 0.38 mm high) joined into one `ANIM_Sense` node, exposing the silver metal lid and dark vent hole.
2. Shortened exposed header pins from 4.5 → 3.6 mm, bringing overall height to 7.4 mm (diff +1.4 mm) while keeping the pins readable as a 4-pin header.

### Re-inspection
Iso/top/front renders confirm the metal lid + vent, framing sense outline, readable `BME280` marking and `VCC GND SCL SDA` pin labels, 4-pin header, corner mounting holes and green LED; no floating or clipped parts. Bbox centred X/Y with base at Z=0.

### Honest limitations
- Overall height is 7.4 mm vs 6 mm target because the 4-pin header stands up; within ±2.5 mm tolerance.
- Lid is a simplified bevelled metal can with one circular vent; no acoustic port mesh or PCB traces.

### Verdict: **PASS**
