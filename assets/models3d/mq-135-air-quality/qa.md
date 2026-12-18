# QA — MQ-135 Air Quality Sensor (`mq-135-air-quality`)

- **Batch:** batch-12 · **Archetype:** `mq_gas`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **32.0 × 22.0 × 15.29 mm** vs target [32, 22, 16] mm → diff [0.0, 0.0, -0.71] mm · within tolerance: **True**
- Triangles: **17,766** · GLB: **634 KB** · objects: 92
- Materials: 21 (PCB, mesh can metals, LM393, trimpot, silk/ink, ANIM LED)
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA (2 inspected iterations)
- **Defect:** `VCC` and `GND` pin labels were hidden underneath the sensor can (only `DO AO` visible); label/can footprint collision.
  **Fix:** Moved can to (-5.5, -2.0) mm and placed pin labels at y = 6.7 mm in the clear band between can top edge and header base; all four labels `VCC GND DO AO` are legible in top view.
- **Defect:** Blue trimpot overlapped the top-right mounting-hole ring.
  **Fix:** Moved trimpot to (11.3, 3.5) mm, clear of the hole ring.
- **Defect:** Green LED sat on the bottom-right mounting-hole ring.
  **Fix:** Moved LED to the free right edge at (13.2, -0.4) mm.
- **Defect:** Can read as a smooth cylinder with bands rather than a metal mesh sensor can.
  **Fix:** Added 24 vertical mesh wires, a taller 13.4 mm can, top rim, dark top with concentric mesh rings and radial spokes.
- **Defect:** Board label `MQ-135` sat under the can edge; header pins were excessively long (12.4 mm).
  **Fix:** Moved `MQ-135` label clear at (6.8, -8.9) mm; shortened header pins to 8.0 mm; added `LM393` chip label and two SMD passives.

## Verdict
**PASS** — recognizable MQ-135 module with metal-mesh cylinder can, 6 base pins, 4-pin header with clear labels, trimpot, LM393, LED and `MQ-135` marking; bbox within tolerance, budget within limits.

## Honest limitations
- Mesh is geometric (bands + wires + top spokes), not a perforated texture; GLB is 634 KB (preferred ≤ 700 KB, under 900 KB cap).
- Sensor pins are simplified rectangular blocks at the can's front bottom edge.
- Height is 15.29 mm vs 16 mm target (-0.71 mm, within tolerance).
- Trimpot and LM393 are generic kit shapes; no heater coil or actual gas-sensing simulation.
