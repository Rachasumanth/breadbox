# 3D Model Wave 2 — 100-Component Working IoT Catalog · QA Report

**Date:** 18 December 2026
**Directive:** grow Breadbox to **100 IoT components**, ranked from global usage research, and make the models **working** (simulation-bound digital twins), built by **5 sub-agents in parallel at a time**.
**All-100 contact sheet:** [`assets/models3d/_qa/all-100-contact-sheet.png`](../../assets/models3d/_qa/all-100-contact-sheet.png)
**Working-model contract:** [`WORKING-MODELS.md`](WORKING-MODELS.md) · **Research:** [`research/`](research/) · **Market list Wave 1:** [`iot-components-market.md`](iot-components-market.md)

## 1. Outcome

| Metric | Result |
|---|---|
| Catalog parts | **100** (`npm run catalog:validate` → `catalog ok: 100 parts, version 0.1.0`) |
| GLB models in app | **100 / 100** in `apps/web/public/models` (37 MB total), every catalog part has `mechanical.model` |
| Model source + QA artifacts | 100 folders under `assets/models3d/<part-id>/` with `model.glb`, `stats.json`, `generate.py`, `qa.md`, QA renders |
| Total geometry | **1,034,823 triangles** across 100 GLBs (36.67 MB) |
| Wave-2 models | **90 new GLBs** (71 new catalog parts + the 19 existing parts that previously had only primitive fallbacks) built in 15 batches × 6 models |
| Working/simulation nodes | **87 / 100** GLBs carry `ANIM_*`/legacy animation nodes; the 13 without are 12 pure passives/mechanical parts + HC-SR04 (which gets auto-generated pulse rings in `modelAnim.ts` when its sensor state is active) |
| Global research | 5 parallel research agents, 5 documents in `docs/3d-models/research/` (16+ web searches, distributor best-sellers, kits, surveys, market reports across US/EU/India/China/Japan) |
| Build parallelism | **15 sub-agents in 3 waves of 5** (one batch of 6 models per agent); never more than 5 running at once |

### Category mix (100 parts)

board 11 · sensor 31 · actuator 10 · driver 8 · display 9 · passive 9 · power 10 · mechanical 6 · **connectivity 6** (new category added to schema + UI filter).

### Top-100 source

The canonical ranked list is [`research/05-global-popularity-synthesis.md`](research/05-global-popularity-synthesis.md) (100 rows, all 29 existing Breadbox parts retained + 71 new). Category deep-dives: [`01-environmental-sensors.md`](research/01-environmental-sensors.md), [`02-motion-input-sensors.md`](research/02-motion-input-sensors.md), [`03-actuators-power.md`](research/03-actuators-power.md), [`04-boards-connectivity-displays.md`](research/04-boards-connectivity-displays.md).

## 2. How “working 3D models” was implemented

Static GLBs are not enough for simulation, so every model is wired to live simulator state:

1. **Simulation state extended** (`packages/sim/src/runtime.ts`):
   - `relays[cid] = { on }` from relay/MOSFET `IN` pin level.
   - `sensors[cid] = { value, unit, label }` for HC-SR04 distance, analog-sensor volts and button state.
   - `activity[cid] = { signal, powered }` from connected board-pin levels, driving steppers, generic sensors, status LEDs and comm modules.
   - Existing `leds`, `buzzers`, `servos`, `motors`, `displays` now drive the 3D layer.
2. **GLB animation node contract** (`ANIM_Spin_<X|Y|Z>_*`, `ANIM_Horn_*`, `ANIM_LED_*`, `ANIM_Vibrate_*`, `ANIM_Armature_*`, `ANIM_Screen*`, `ANIM_Wave_*`, `ANIM_Button*`, `ANIM_Sense*`) plus legacy names from the original ten hand-built models.
3. **Runtime binding** (`apps/web/src/modelAnim.ts`, wired through `Scene3D.tsx`):
   - wheels/impellers/shafts/gears rotate from `motors` / `activity` / stepper state;
   - servo horns and knobs rotate to `servos[cid]` angle (or sweep for knobs);
   - LEDs use emissive brightness from `leds` / `relays` / `activity`, RGB LEDs hue-cycle;
   - buzzers jitter from `buzzers[cid].on`;
   - relay/solenoid armatures click from `relays[cid].on` / `activity`;
   - buttons depress from virtual input state;
   - sensor bodies pulse; HC-SR04 emits pulse rings;
   - **live display canvases**: OLED renders the real SSD1306 framebuffer bits; LCD renders real LCD1602 DDRAM text rows; TM1637 shows a red 7-segment sim clock; MAX7219 scrolls dot-matrix text; ILI9341 renders a dark telemetry dashboard with rail voltage/current/uptime.
4. **App wiring**: `App.tsx` and `Mobile.tsx` pass `simState`, `simInputs`, `simRunning` into `Scene3D`; animations run in the render loop and idle cleanly when simulation stops.

### Working-node coverage by behavioral kind

| Kind | Models with working nodes / total | Kind | Models with working nodes / total |
|---|---|---|---|
| analog_sensor | 27/27 | motor_driver | 7/7 |
| mcu_board | 11/11 | power_source | 6/6 |
| comm_module | 6/6 | power_module | 4/4 |
| display_generic | 5/5 | servo | 2/2 |
| lcd_16x2_i2c | 2/2 | stepper | 2/2 |
| relay | 2/2 | buzzer | 2/2 |
| dht11 / dht22 | 2/2 | led | 1/1 |
| button | 1/1 | dc_motor | 1/1 |
| pump | 1/1 | solenoid | 1/1 |
| oled_ssd1306 | 1/1 | rfid_rc522 | 1/1 |
| logic | 1/1 | hc_sr04 | 0/1 (auto pulse rings in Scene3D) |
| resistor / capacitor / diode / transistor | 0/7 (passive, exempt) | mechanical | 1/6 (wheel spins; others passive) |

## 3. Batch execution (15 sub-agents, 3 waves of 5)

Each batch agent ran `generate_batch.py` (build → export GLB → re-import GLB → render iso/top/front), built the batch sheet, inspected all renders, fixed defects through `batch.json` and a local `tweaks.py`, re-ran, and wrote per-part `qa.md`.

| Batch | Models | Tris | GLB | Verdict |
|---|---|---:|---:|---|
| batch-01 | `arduino-nano-v3`, `raspberry-pi-pico`, `tb6612fng-module`, `piezo-buzzer`, `pump-5v-mini`, `ir-line-sensor` | 63,510 | 2322 KB | 6/6 PASS |
| batch-02 | `dht22`, `soil-moisture-sensor`, `ldr-module`, `push-button`, `led-5mm`, `resistor-220` | 24,700 | 850 KB | 6/6 PASS |
| batch-03 | `capacitor-470uf`, `battery-9v-pp3`, `battery-2s-18650`, `battery-4xaa`, `usb-power-5v`, `mini-breadboard` | 54,390 | 2212 KB | 6/6 PASS |
| batch-04 | `caster-wheel`, `esp8266-nodemcu-v3`, `mpu6050-imu`, `hc-sr501-pir`, `raspberry-pi-5`, `bmp280-barometer` | 74,096 | 2675 KB | 6/6 PASS |
| batch-05 | `bme280-environmental`, `rc522-rfid`, `ds18b20-temperature`, `neo-6m-gps`, `mq-2-gas`, `arduino-mega-2560` | 66,332 | 2566 KB | 6/6 PASS |
| batch-06 | `raspberry-pi-4-model-b`, `arduino-uno-r4-wifi`, `hc-05-bluetooth`, `sim800l-gsm-module`, `tp4056-charger-module`, `lm2596-buck-converter` | 94,652 | 3356 KB | 6/6 PASS |
| batch-07 | `nrf24l01-module`, `lora-sx1278-module`, `esp32-cam`, `esp32-s3-devkitc-1`, `mg996r-servo`, `ttp223-touch` | 59,880 | 2238 KB | 6/6 PASS |
| batch-08 | `ir-obstacle-sensor`, `flame-sensor`, `sound-sensor-ky038`, `rotary-encoder-module`, `joystick-module`, `potentiometer-10k` | 52,996 | 1911 KB | 6/6 PASS |
| batch-09 | `ws2812b-led-strip`, `rgb-led-module`, `active-buzzer-5v`, `28byj-48-stepper`, `uln2003-stepper-driver`, `drv8833-motor-driver` | 50,430 | 1825 KB | 6/6 PASS |
| batch-10 | `l9110s-motor-driver`, `a4988-stepper-driver`, `nema17-stepper`, `solenoid-lock-12v`, `pca9685-servo-driver`, `tm1637-7seg-display` | 64,186 | 2331 KB | 6/6 PASS |
| batch-11 | `max7219-led-matrix`, `ili9341-tft-spi`, `lcd-20x4-i2c`, `bh1750-light`, `vl53l0x-tof`, `hx711-load-cell` | 68,406 | 2599 KB | 6/6 PASS |
| batch-12 | `acs712-current`, `water-level-sensor`, `lm35-temperature`, `mq-135-air-quality`, `hall-sensor-a3144`, `pulse-heart-sensor` | 55,490 | 2029 KB | 6/6 PASS |
| batch-13 | `fingerprint-r503`, `irf520-mosfet-module`, `mt3608-boost-converter`, `lipo-battery-3v7`, `breadboard-power-module`, `solar-panel-5v` | 60,136 | 2348 KB | 6/6 PASS |
| batch-14 | `resistor-10k`, `resistor-1k`, `capacitor-100nf-ceramic`, `diode-1n4007`, `transistor-bc547`, `level-shifter-4ch` | 20,408 | 706 KB | 6/6 PASS |
| batch-15 | `jumper-wires-dupont`, `breadboard-830-points`, `robot-chassis-2wd-kit`, `wheel-65mm-rubber`, `esp-01-wifi`, `usb-ttl-ch340-adapter` | 64,998 | 2493 KB | 6/6 PASS |

## 4. Manager cross-verification and fixes

- Inspected all 15 batch sheets (`assets/models3d/_qa/batches/batch-01.png … batch-15.png`) and the 100-model contact sheet; spot-checked individual iso/top/front renders.
- **Reconciled catalog bboxes** to final re-imported GLB sizes for all 90 Wave-2 models (`scripts/reconcile-models.py` → `wave2-manifest.json`, `parts.ts`, regenerated `parts-extra.ts`). Pico Z target corrected 5 → 8 mm with soldered headers.
- **Moved the `plant-waterer` pump PSU** from `[-45,15,0]` to `[-65,15,0]` so the realistic 36×37×26 mm USB adapter no longer overlaps the Uno (fixes 2 bench clean-control false positives and the template ERC test).
- **Sourcing test** updated for the larger catalog: fixture matching now legitimately matches 8 Robocraze products (was 6) because `drv8833-motor-driver` and `l9110s-motor-driver` match the fixture; zbotic stays 5.
- Added two simulation tests for the new state fields (`relays`, `sensors`, `activity`).

## 5. Verification evidence

| Check | Command | Result |
|---|---|---|
| Catalog | `npm run catalog:validate` | `catalog ok: 100 parts, version 0.1.0` |
| Sync | `npm run models:sync` | `100/100 models synced to apps/web/public/models (37554 KB total)` |
| GLB audit | Python audit of 100 GLBs + stats + qa.md | 100/100: bbox OK, tris ≤ 60k, GLB ≤ 900 KB, 0 cameras/lights/textures, qa PASS; 87 with anim nodes + HC-SR04 auto-waves |
| TypeScript | `npm run typecheck && npm run typecheck:web` | clean |
| Tests | `npx vitest run` | **19 files, 76 tests passed** |
| Web build | `npm run build:web` | built successfully; `apps/web/dist/models` = 100 GLBs (37 MB) |
| In-app templates (Playwright/Chrome) | rover, plant waterer, weather station, ESP32 weather, line follower, mobile 390×844 | 21 distinct GLBs HTTP 200, **zero console errors**; plant waterer `0 Faults` |
| In-app working showcase | custom project with MG996R, 28BYJ-48, active buzzer, IRF520, LM35, TM1637, MAX7219, ILI9341, WS2812B, RGB LED, DHT22, Uno | 12 GLBs HTTP 200, zero console errors; Simulate screenshot shows live TFT dashboard, scrolling matrix, 7-seg clock, rotated servo horn and LED/activity feedback (`docs/3d-models/screenshots/app-working-showcase-sim.png`) |
| Server health | `GET /health` | `parts: 100`, templates 8, runtimes all true, Fireworks configured |

## 6. Honest limitations

- **Passive/mechanical parts are static by nature** (resistors, capacitors, diode, transistor, breadboards, jumper wires, chassis, caster) — they are physically passive in the real world and carry no animation nodes; wheel, servo, motors, relays, LEDs, buzzers, displays and sensors are animated.
- **Board simulation coverage:** the runtime compiles/simulates the existing AVR (Uno, Nano), RP2040 and ESP32 boards. New boards (Arduino Mega 2560, ESP8266 NodeMCU, Raspberry Pi 4/5, Uno R4 WiFi, ESP32-CAM, ESP32-S3) are catalogued with boardRules and have working status LEDs/buttons/screens, but firmware compile/simulate for those boards is not implemented in this wave.
- **Generic display protocols:** OLED and 16×2/20×4 LCD use real simulator display state. TM1637, MAX7219, ILI9341, WS2812B and RGB LED modules animate from simulation clock/activity (generic display drivers are not emulated bit-accurately yet).
- **Sensor semantics:** 27 sensors map to `analog_sensor` with descriptive params; their 3D bodies/LEDs pulse and analog inputs can be driven, but sensor-specific digital protocols (1-Wire, I2C register maps, RFID, fingerprint, GPS NMEA, GSM, LoRa, etc.) are not protocol-emulated in the simulator.
- **Models are geometry + Principled materials** (no image textures), stylised in places; some small modules are approximations. See each `qa.md` for per-model limitations.
- **Repo size:** `assets/models3d` is ~180 MB (100 GLBs + QA renders + batch sheets); `apps/web/public/models` is 37 MB.
- **Catalog sourcing prices** for the 71 new parts are indicative INR street estimates with generated vendor search links (Robocraze/Zbotic live sync remains rate-limited from this network).
