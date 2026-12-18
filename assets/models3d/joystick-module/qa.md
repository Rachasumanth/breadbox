# QA — KY-023 2-Axis Joystick Module (`joystick-module`)

- **Batch:** batch-08 · **Archetype:** `joystick`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Horn_Stick`, `ANIM_Horn_Cap` (stick/cap pivot rotation), `ANIM_LED_Green` (status LED)

## Stats (from re-imported GLB)
- Size: **38 × 38 × 21.62 mm** vs target [38, 38, 22] mm → diff [0.0, 0.0, −0.38] mm · within tolerance: **True**
- Triangles: **9060** · GLB: **323 KB** · objects: 40
- Cameras/lights/textures in GLB: 0 / 0 / 0
- Materials: ANIM_LED_Green, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Joy_Base, Joy_Cap, Joy_CapDish, Joy_Gimbal, Joy_Pot, Joy_PotShaft, Joy_Stick, Joy_Switch, Joy_SwitchCap, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0

## Sub-agent visual QA (4 inspected iterations)
**Defects found (iteration 1):**
1. 5-pin header pins were 18.4 mm tall, towering above the joystick cap and setting the bbox height instead of the thumbstick.
2. Joystick housing was a small plain black box (16.7 mm) with a thin stick and small cap; missing the characteristic side potentiometers and tactile switch.
3. Status LED overlapped the lower-right mounting-hole gold ring.
4. `KY-023` marking touched the lower-left mounting-hole ring.

**Fixes applied (`batch-08/tweaks.py`):**
- Rebuilt header with 5 mm pins and readable `GND / 5V / VRX / VRY / SW` labels at y = 15.3, clear of the joystick housing.
- Built a larger realistic assembly: 23 mm black housing, steel side potentiometers with shafts, front tactile switch, steel gimbal, shaft, and a mushroom thumb cap with rim and concave dish joined into `ANIM_Horn_Cap` (top at 21.6 mm, close to 22 mm target).
- Moved `ANIM_LED_Green` to (15.5, −10.5) and `KY-023` marking to front-centre (0.5, −16.4), both clear of mounting rings.

**Final inspection (iteration 4):** Housing, side pots, switch, gimbal, shaft, concave cap, short header with all labels readable, `KY-023` marking and LED all clean; no clipping/floating; bbox OK.

## Limitations
- `modelAnim` rotates `ANIM_Horn_*` around Y only, so the stick/cap pivot animates as a single-axis deflection rather than true 2-axis X/Y gimbal tilt.
- Side potentiometers are simplified metal blocks with shafts; tactile switch is static (no `ANIM_Button` node — not required for this part).
- No SMD passives on the PCB.

**Verdict: PASS**
