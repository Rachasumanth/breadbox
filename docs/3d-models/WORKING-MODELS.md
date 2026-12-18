# Working 3D Models — Simulation-Bound Digital Twins

Breadbox's Wave-2 models are not static props. Every GLB carries named animation nodes that the Three.js workbench binds to live simulator state (`SimState`) and virtual inputs. When the simulator runs (or the user toggles a virtual button/sensor), the 3D workbench animates the actual model.

## 1. Runtime data flow

```
ProjectDoc + catalog
   └─► /simulate (AVR avr8js / RP2040 / ESP32 QEMU)
          └─► SimState { leds, buzzers, servos, motors, displays, relays, sensors, activity, power, pins }
                 └─► App.tsx  (simRes.data, simInputs, simRunning)
                        └─► <Scene3D simState simInputs simRunning>
                               └─► apps/web/src/modelAnim.ts
                                      ├─ ANIM_Spin_*      rotate by motors / activity / stepper
                                      ├─ ANIM_Horn*       rotate to servo angle (or knob sweep)
                                      ├─ ANIM_LED_*       emissive brightness from leds/relays/activity
                                      ├─ ANIM_Vibrate_*   buzz from buzzers[cid].on
                                      ├─ ANIM_Armature_*  click when relays[cid].on (or solenoid powered)
                                      ├─ ANIM_Button*     press when virtual input is 0
                                      ├─ ANIM_Wave_*      ultrasonic pulse rings while running
                                      ├─ ANIM_Sense*      sensor body pulses while running
                                      └─ ANIM_Screen*     live CanvasTexture (OLED framebuffer, LCD text, 7-seg clock, matrix scroll, TFT dashboard)
```

`SimState` additions made for this wave (packages/sim/src/runtime.ts):

- `relays[cid] = { on }` — computed from the relay/MOSFET `IN` pin level (honours `triggerActiveHigh: false`).
- `sensors[cid] = { value, unit, label }` — HC-SR04 distance in cm, analog-sensor volts, button Pressed/Released.
- `activity[cid] = { signal, powered }` — max level on any board pin connected to the component; drives steppers, generic sensors, indicator LEDs and comm-module status LEDs.
- `displays[cid]` (existing) — OLED framebuffer base64 and LCD text rows; now rendered into live canvas textures on the 3D screen.
- `leds`, `buzzers`, `servos`, `motors` (existing) — drive LEDs, buzzers, servo horns and wheels/impellers.

## 2. GLB node contract

Nodes in a working GLB are named with the following prefixes (Blender object names → glTF node names):

| Prefix | Meaning | Example |
|---|---|---|
| `ANIM_Spin_<X\|Y\|Z>_*` | Rotating part; axis is the local axis in Three.js space (glTF Y-up) | `ANIM_Spin_Y_Hub`, `ANIM_Spin_X_Impeller`, `ANIM_Spin_Z_Shaft` |
| `ANIM_Horn_*` | Servo horn / rotating knob; rotates around Y | `ANIM_Horn_Arm_0`, `ANIM_Horn_Knob` |
| `ANIM_LED_<Color>*` | Emissive LED lens; brightness from sim state | `ANIM_LED_Green`, `ANIM_LED_RGB_3`, `ANIM_LED_R` |
| `ANIM_Vibrate_*` | Buzzer body/diaphragm that jitters when on | `ANIM_Vibrate_Body` |
| `ANIM_Armature_*` | Relay/solenoid moving arm; translates when on | `ANIM_Armature_Latch` |
| `ANIM_Screen*` | Display surface; static artwork is hidden and replaced by a live canvas overlay | `ANIM_Screen` |
| `ANIM_Wave_*` | Pulse rings (ultrasonic) | `ANIM_Wave_1` |
| `ANIM_Button*` | Push-button cap; translates down when pressed | `ANIM_Button_Cap`, `ANIM_Button_BOOTSEL` |
| `ANIM_Sense*` | Sensor body/face that pulses emissive while simulation is active | `ANIM_Sense`, `ANIM_Sense_Dome` |

Legacy names from the original ten models are also bound: `Servo_Horn`/`Horn_*` (SG90), `TT_Tyre_Rubber_Black`/`TT_Wheel_White_Plastic` (TT motor), `OLED_Pixels_*` (OLED), `LCD_Pixels` (16×2 LCD), `LED_Green_mesh` (relay), `Power_LED` (L298N), `LED_*_Lens` (Uno), `ESP32_LED_*` (ESP32), `HousingBody`/`GrillePlate` (DHT11).

## 3. Live display types

| Part kind | Display mode | Canvas content |
|---|---|---|
| `oled_ssd1306` | `oled` (128×64) | Real SSD1306 framebuffer bits when wired; otherwise BREADBOX / SIMULATION LIVE / uptime |
| `lcd_16x2_i2c` | `lcd` (512×160 or 256 for 20×4) | Real LCD1602 DDRAM text rows when wired; otherwise BREADBOX / SIMULATION LIVE / I2C 0x27 |
| `display_generic` + `displayType: sevenseg` | `sevenseg` (256×96) | Red 7-segment `mm:ss` from sim time (ghost 88:88 segments behind) |
| `display_generic` + `displayType: matrix` | `matrix` (128×128) | Scrolling red dot-matrix "BREADBOX · IOT ·" text with LED grid overlay |
| `display_generic` + `displayType: tft` | `tft` (240×320) | Dark dashboard: rail voltage, current, uptime, bar chart |
| `display_generic` + `displayType: strip/rgb` | LED nodes | Animated hue cycling per RGB LED / R-G-B channel |

## 4. Batch workflow (5 sub-agents in parallel at a time)

- 90 models are split into 15 batches of 6 in `assets/models3d/_batches/batch-01…15/`.
- Each batch has `batch.json` (6 model configs) and `generate_batch.py` (builds + finalizes + renders + writes per-part `generate.py` and `qa.md` stubs).
- Shared kit: `assets/models3d/_lib/blender_kit.py` (export/re-import render pipeline) and `_lib/iot_kit.py` (70+ archetype builders emitting `ANIM_*` nodes).
- Sub-agents run:
  ```bash
  blender -b --python assets/models3d/_batches/batch-XX/generate_batch.py
  python3 scripts/models-batch-sheet.py batch-XX
  ```
  then inspect `assets/models3d/_qa/batches/batch-XX.png` and each `assets/models3d/<part-id>/shots/{iso,top,front}.png`, fix defects (via `batch.json` or a local `tweaks.py`), re-run, and write per-part `qa.md`.
- Three waves of five batches run concurrently (batches 1–5, 6–10, 11–15). No more than 5 sub-agents run at once.

## 5. Acceptance gates per model

| Gate | Requirement |
|---|---|
| Artifacts | `model.glb`, `stats.json`, `generate.py`, `qa.md`, `shots/{iso,top,front}.png` |
| Geometry | Recognisable real-world component; readable markings; no missing hero features; no floating/clipped parts |
| Bbox | `bboxWithinTolerance: true` (target ±2.5 mm, base Z=0, centred X/Y) |
| Budget | ≤ 60,000 triangles, GLB ≤ 900 KB (preferred ≤ 700 KB), no cameras/lights/textures |
| Working nodes | At least one simulation-bound `ANIM_*`/legacy node for every LED, buzzer, servo, motor, relay, display, sensor, button, switch and board status LED; pure passives/mechanical parts are exempt |
| QA | Per-part `qa.md` with defect → fix log and PASS verdict |
