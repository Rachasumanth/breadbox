# QA — IR Obstacle Avoidance Sensor (`ir-obstacle-sensor`)

- **Batch:** batch-08 · **Archetype:** `ir_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green` (status LED), `ANIM_Sense` (emitter collar pulse)

## Stats (from re-imported GLB)
- Size: **32 × 14 × 10.2 mm** vs target [32, 14, 10] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **9740** · GLB: **356 KB** · objects: 42
- Cameras/lights/textures in GLB: 0 / 0 / 0
- Materials: ANIM_LED_Green, ANIM_Sense_Mat_IR, Brass_Screw, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, IR_0, IR_1, IR_Lens_0, IR_Lens_1, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Screw_Slot, Silk_#F5F5F0, Trimpot_#1E5BC6

## Sub-agent visual QA (4 inspected iterations)
**Defects found (iteration 1, contact sheet + top/front/iso):**
1. `GND` pin label was buried under the LM393 chip and `OUT` was clipped by the chip pins — labels unreadable.
2. Green status LED sat directly on top of the lower-right corner mounting-hole gold ring.
3. IR emitter/photodiode pair was spread 14 mm apart across the board, crowding the trimpot onto the top-right mounting ring and leaving no room for a clear chip/label layout.
4. Trimpot overlapped the top-right mounting ring.
5. `ANIM_Sense` box overlapped the lower-left mounting ring.

**Fixes applied (`batch-08/tweaks.py`):**
- Moved emitter/photodiode pair into a realistic close YL-63 pair on the front-left (x = −6.0 / −0.5, r = 2.2 mm) and re-centred the LM393 (with readable `LM393` top mark) and trimpot (4.4 mm, x = 10.8, y = 0.2) clear of all mounting rings.
- Re-created `VCC / GND / OUT` pin labels at y = 3.0, size 1.0 — all three are fully visible and unobstructed in the top view.
- Moved `ANIM_LED_Green` to (10.5, −4.9), clear of the corner ring; replaced the overlapping sense box with a glowing `ANIM_Sense` collar around the IR emitter.
- Moved the `IR AVOID` silkscreen marking to the front-centre, clear of the eyes and LED.

**Final inspection (iteration 4):** Both IR eyes, LM393, trimpot, 3-pin header with readable labels, silkscreen, status LED and sense collar are clean; no clipping or floating parts; base on Z=0, centred X/Y.

## Limitations
- Emitter and photodiode are simplified cylinders differentiated only by lens tint (no clear/IR epoxy lens detail).
- No SMD resistors/capacitor passives; marking is generic `IR AVOID` rather than exact YL-63 silkscreen.
- `ANIM_Sense` is a collar around the emitter rather than a whole-board emissive pulse.

**Verdict: PASS**
