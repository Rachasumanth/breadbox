# IoT components available in the Indian market — 3D modelling shortlist

**Captured:** 18 December 2026 · **Market:** India (Robocraze, Zbotic, RobuKits, Geekobot, Thinking Robot, Horizocart, Circuit City)
**Purpose:** choose the ten parts that get real 3D models first, based on what students can actually buy and what Breadbox templates already use.

> Prices are indicative street prices seen on the vendor pages/catalog on the capture date; they move with stock and GST. Vendor URLs are kept in `packages/catalog/src/parts.ts` (`sourcing.offers`) and in the evidence column below.

## 1. Market scan (available now)

| # | Component | Why it matters for student IoT | Indicative price (INR) | Market evidence |
|---|---|---|---|---|
| 1 | **Arduino Uno R3** (ATmega328P) | Default classroom controller; 5 V logic, USB-B programming, 14 digital / 6 analog pins | ₹499–₹549 (catalog offers); clone boards from ~₹204 in classroom kits | Robocraze smart-dustbin build (Uno + HC-SR04 + SG90, ₹700–800 total) — https://robocraze.com/blogs/post/how-i-built-a-smart-dustbin-for-under-800 ; Geekobot classroom kit lists Uno R3 clone at ₹204 |
| 2 | **ESP32 DevKit V1 (30-pin, WROOM-32)** | Wi-Fi + BLE IoT board; 3.3 V logic, dual-core 240 MHz, 30 pins | ₹349–₹434 | Robocraze 30-pin listing ₹434 — https://robocraze.com/products/nodemcu-32-wifi-bluetooth-esp32-development-board30-pin ; RobuKits ₹380; Circuit City ₹349; Geekobot ₹425 |
| 3 | **HC-SR04 ultrasonic distance sensor** | Non-contact distance / obstacle detection; first sensor in rover, dustbin and water-level projects | ₹75–₹124 | Robocraze listing ₹75 (MRP ₹124) — https://robocraze.com/blogs/post/all-about-servo-motor-sg90 ; Thinking Robot ₹78; Robocraze dustbin build |
| 4 | **SG90 9 g micro servo** | 180° PWM actuator for lids, panning sensors, arms; 4.8–6 V, ~9 g | ₹91–₹149 | Robocraze 9G SG90 ₹91 — https://robocraze.com/collections/all-products-other-than-pi?page=11 ; Thinking Robot SG90; Robocraze dustbin build |
| 5 | **L298N dual H-bridge motor driver** | Drives two DC gear motors from an MCU; ubiquitous rover driver (~2 V drop, needs common ground) | ₹129–₹225 | Thinking Robot L298N ₹225; Robocraze best-robotics-components list — https://robocraze.com/blogs/post/best-robotics-components-you-must-buy ; catalog offers ₹129–149 |
| 6 | **TT yellow gear motor with 65 mm wheel** | 6 V geared drive wheel for line-followers and rovers | ₹69–₹79 | Robocraze / Zbotic catalog offers; Robocraze best-robotics-components list (DC geared motors) |
| 7 | **0.96″ OLED I2C display (SSD1306, 128×64)** | 4-wire status display for weather stations, smart home, wearables | ₹160–₹193 | Zbotic ₹187.62 — https://zbotic.in/product/0-96-inch-i2c-iic-oled-lcd-module-4pin-with-gnd-vcc-white-ssd1306-chip ; RobuKits ₹160; Robocraze product page |
| 8 | **16×2 character LCD with I2C backpack (PCF8574)** | Classic two-line text display; only 4 wires (GND/VCC/SDA/SCL) | ₹109–₹259 | Geekobot kit LCD1602 + I2C adapter ₹109; Horizocart I2C LCD ₹259; Robocraze blue LCD ₹175 and I2C adapter ₹45 |
| 9 | **DHT11 temperature & humidity sensor** | Entry-level digital temp/humidity sensor (0–50 °C, 20–80 % RH, single-wire) | ₹46–₹89 | Robocraze DHT11 ₹46–65 — https://robocraze.com/collections/temperature-sensor ; Horizocart DHT11 module ₹79; catalog offers ₹79–89 |
| 10 | **5 V single-channel relay module (optocoupler)** | Lets a 3.3/5 V MCU switch pumps, fans and lamps; COM/NO/NC terminals | ₹49–₹106 | Robocraze 1CH 5 V relay board ₹75 (high/low trigger) and ₹49–69 listings — https://robocraze.com/collections/5v-relays ; Geekobot kit relay ₹74; catalog offers ₹69–79 |

### Other components confirmed available (next wave, still primitives in Breadbox)

| Component | Indicative price (INR) | Market evidence |
|---|---|---|
| DHT22 / AM2302 temperature-humidity sensor | ₹129–₹249 | Geekobot kit ₹129; catalog offers ₹229–249 |
| HC-SR501 PIR motion sensor | ₹40–₹85 | Zbotic sensor buying guide — https://zbotic.in/sensor-module-buying-guide-india-top-20-must-have-modules ; Thinking Robot ₹85 |
| TCRT5000 IR line-tracking sensor | ₹45–₹49 | Zbotic guide; catalog offers ₹45–49 |
| Soil moisture sensor module | ₹69–₹79 | Zbotic guide; catalog offers ₹69–79 |
| LDR light sensor module | ₹35–₹39 | catalog offers ₹35–39 |
| Raspberry Pi Pico (RP2040) | ₹379–₹399 | catalog offers ₹379–399 |
| Arduino Nano V3 | ₹279–₹299 | catalog offers ₹279–299 |
| 2S 18650 Li-ion battery holder | ₹379–₹399 | catalog offers ₹379–399 |
| Mini / 400-point breadboard | ₹18–₹59 | Geekobot 830-point ₹18; catalog 400-point ₹55–59 |
| MPU6050 6-axis IMU (GY-521) | ₹100–₹219 | Zbotic guide; WebCraft Local buying guide |
| SG90 + HC-SR04 + Arduino Uno classroom combo | ₹700–₹800 total | Robocraze smart-dustbin build |

## 2. Ten parts selected for the first 3D model wave

Selection rule: highest visual + pedagogical impact, covers **every Breadbox template** (line follower, obstacle rover, weather station, plant waterer, smart dustbin, ESP32, Pico), and represents all component classes (boards, sensors, actuators, drivers, displays, power switching).

| # | Catalog id | Model (mm) | Class | Used by templates |
|---|---|---|---|---|
| 1 | `arduino-uno-r3` | 68.6 × 53.4 × 15 | Board | line-follower, obstacle-rover, weather-station, plant-waterer, smart-dustbin |
| 2 | `esp32-devkit-v1` | 55 × 28 × 13 | Board | esp32-weather-station, esp32-blink-button |
| 3 | `hc-sr04` | 45 × 20 × 15 | Sensor | obstacle-rover, smart-dustbin |
| 4 | `sg90-servo` | 32.5 × 12 × 30 | Actuator | obstacle-rover, smart-dustbin |
| 5 | `l298n-module` | 43 × 43 × 27 | Driver | line-follower, obstacle-rover |
| 6 | `tt-gear-motor` | 70 × 36 × 65 | Actuator | line-follower, obstacle-rover |
| 7 | `ssd1306-oled-i2c` | 27 × 27 × 4 | Display | weather-station, smart-dustbin, esp32-weather-station |
| 8 | `lcd-16x2-i2c` | 80 × 36 × 12 | Display | plant-waterer |
| 9 | `dht11` | 15 × 12 × 6 | Sensor | weather / environment builds (catalog sensor) |
| 10 | `relay-module-5v` | 50 × 26 × 19 | Power switching | plant-waterer |

DHT11 was preferred over DHT22 for this wave because the real DHT11 blue housing (15.5 × 12 × 5.5 mm) matches the catalog bounding box `[15, 12, 6]`, so the model can be true to the physical part without changing verifier geometry.

## 3. Reference dimensions used for QA

| Part | Real-world reference (mm) | Notes / source |
|---|---|---|
| Arduino Uno R3 | 68.6 × 53.4 × ~15 (with headers) | Arduino docs / catalog; mounting holes 3.2 mm, USB-B + DC barrel on left short edge |
| ESP32 DevKit V1 (30-pin) | ~51.4–55 × 28.3 × ~13 | DOIT DevKit V1; ESP32-WROOM-32 shield ~18 × 25.5 mm + PCB antenna, micro-USB, CP2102, 2×15 headers at 2.54 mm |
| HC-SR04 | 45 × 20 × 15 | Two 16 mm Ø transducers at 26 mm centres, 4-pin 2.54 mm header, crystal between cans |
| SG90 | 32.5 (tabs) × 12.2 × 30 (to shaft) | Body ~22.8 × 12.2 × 22.5, two mounting tabs, blue case, white 4-arm horn, 3-wire lead |
| L298N module | 43 × 43 × 27 | Red PCB, vertical black heatsink (multi-fin), 2 blue screw terminals, 6-pin control header, 4 flyback diodes, 78M05, 5 V enable jumper |
| TT gear motor + wheel | ~70 × 36 × 65 | Yellow gearbox, white 65 mm wheel with rubber tread, DC motor can, 2-pin solder tabs/header |
| SSD1306 0.96″ OLED | 27 × 27 × ~4 | Blue PCB, 4-pin header, glass panel with 128×64 active area (21.74 × 10.86), 4 mounting holes |
| LCD 16×2 + I2C backpack | 80 × 36 × ~12–14 | Green/blue PCB, black bezel with 16×2 dot-matrix characters, 16-pin header, PCF8574 backpack on rear |
| DHT11 | 15.5 × 12 × 5.5 (plus 4 pins) | Blue grid housing, 4 pins at 2.54 mm, 3 used (VCC, DATA, GND) |
| 5 V relay module | 50 × 26 × ~19 | Blue PCB, blue Songle SRD-05VDC-SL-C relay, 3-pin screw terminal (NO/COM/NC), 3-pin header, optocoupler, transistor, flyback diode, LED |

## 4. How this list drives the 3D work

- Each of the ten parts is assigned to exactly **one** sub-agent (see `MANAGER-PLAN.md`).
- Every model must match its real component's silhouette, colours, connector placement and readable markings, and fit the catalog bounding box within tolerance.
- Each sub-agent renders the **exported GLB** (not just its source scene) from four angles, inspects the screenshots, lists defects and iterates before handing off.
- The manager cross-checks every GLB against the real-part references above, integrates the ten GLBs into the Three.js workbench and verifies them inside the running app.
