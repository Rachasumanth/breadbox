# QA — TTP223 Capacitive Touch Module (`ttp223-touch`)

- **Batch:** batch-07 · **Archetype:** `sensor_board` (variant `touch`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Pad`, `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **20.0 × 16.0 × 6.8 mm** vs target [20, 16, 7] mm → diff [0.0, 0.0, −0.2] mm · within tolerance: **True**
- Triangles: **8986** · GLB: **344 KB** · objects: 31
- Materials: blue PCB, gold touch copper, dark IC, metal pins, ink, LED, etc. (no textures/images/cameras/lights)

## Sub-agent visual QA

### Iteration 1 defects (iot_kit baseline)
- `ANIM_Sense` was a blue block sitting on and overlapping the gold touch-pad corner.
- TTP223 IC overlapped the 3-pin header plastic block.
- Board marking `TTP223` was hidden under the gold touch pad; chip had no marking.
- Gold mounting-hole rings collided with the touch pad corner; header pins made Z 8.3 mm vs target 7 mm.

### Fixes applied (`tweaks.py`)
- Rebuilt the board layout: 9.6 × 9.6 mm gold touch pad on the left, 3-pin header (VCC/GND/OUT) top-right, TTP223 SOT-23-6 controller with readable marking, green LED and `TTP223` / `TOUCH` silk markings on free PCB.
- Made the gold touch pad itself the `ANIM_Sense_Pad` node (pulses emissive while simulation is active) instead of adding an overlapping blue block.
- Removed oversized gold hole rings; added four small dark corner mounting holes clear of pad/header.
- Reduced header base/pin heights (Z 6.8 mm) and made the header plastic a contiguous 3-pin block.

### Iteration 2–3 re-inspection
- Iso/top/front renders show blue PCB, gold touch pad, clearly marked TTP223 IC, contiguous 3-pin header with readable `VCC GND OUT` labels, green LED and readable `TTP223 TOUCH` marking. No overlaps/clipping; bbox within tolerance. PASS.

## Verdict: **PASS**

### Honest limitations
- The touch pad is a flat gold plate with an inner decorative pad; it is not a true capacitive-field surface.
- SMD passives/jumper pads are omitted; IC pins are simplified metal tabs.
- The sense pulse tints the gold pad emissive blue in simulation rather than changing its base metal colour.
