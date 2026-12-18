# Global IoT Component Popularity — Top 100 for a Student IoT Platform

**Captured:** 18 December 2026 · **Scope:** global maker/IoT demand (US, EU, India, China, Japan) cross-checked against Indian retail availability.
**Purpose:** rank 100 components/modules for Breadbox's catalog and 3D-model backlog. All 29 parts already in Breadbox are retained; 71 new parts are added.

## Methodology

**What was searched (16 web searches, Dec 2026).** Distributor best-seller/top-seller pages (Adafruit Top Ten 2020–2024, SparkFun Top Sellers, Robocraze Best Sellers, Zbotic Best Selling + India buying guide, Robu.in sensor kits, Switch Science 2025 sales ranking, Akizuki popular parts), starter-kit manifests (official Arduino Sensor Kit via Reichelt/BerryBase, DFRobot Gravity 37-in-1, 37-in-1/22-in-1 generic kits, DIYables Sensor/ESP32 kits, SunFounder/Freenove/ELEGOO ESP32 kits), tutorial indexes (Random Nerd Tutorials, Electronics Hub, Robocraze/Zbotic/Chinese sensor guides), maker surveys (HardLabs State of Open Hardware 2026, make-it.ai maker-project split, Blues 2025 IoT developer survey, Eclipse 2025 IoT survey), and market reports (GM Insights, Dataintelo, Emergen Research, Berg Insight cellular/LPWAN, LoRa Alliance).

**Scoring.** Each candidate got a 0–5 score on four axes, then a weighted total:
1. **Global tutorial/kit/best-seller frequency (40%)** — how often the exact part appears in best-seller lists, kit manifests and top tutorial indexes across US/EU/India/China/Japan.
2. **India availability & price (25%)** — stocked at Robocraze, Robu.in, Zbotic and/or Amazon.in at a price a student can afford (<₹500 preferred).
3. **Global channel availability (20%)** — stocked by Adafruit, SparkFun, DFRobot, Seeed, AliExpress/Taobao, Switch Science/Akizuki, Reichelt/BerryBase.
4. **Pedagogical/category value (15%)** — teaches a distinct interface or concept (ADC, I2C, SPI, UART, PWM, 1-Wire, power, mechanics) and avoids duplicates.

**Regional signals used.** US/EU: Adafruit/SparkFun/Arduino Sensor Kit/Grove + BerryBase/Reichelt. India: Robocraze/Zbotic/Robu kits (37-in-1, 22-in-1, DFRobot 37-sensor set) and Amazon.in "bought in past month" counts. China: Taobao "Top" module lists and qifudev sensor guide (DHT11, HC-SR04, MPU6050, RC522, NEO-6M, TTP223, HX711, MQ-2, soil, rain all named staples). Japan: Switch Science 2025 ranking (M5Stack #1, Arduino/Raspberry Pi strong) and Akizuki popular-parts list (ESP32-DevKitC, XIAO ESP32C3, TB6612 kit, DRV8835, GP2Y0A21, CdS cells, FT234X). Market reports were used only to break ties between sensor classes (temperature/humidity/pressure, motion/inertial and proximity consistently top the IoT sensor mix), not to rank hobby modules directly.

**Legend.** *G* = global channels (A=Adafruit, S=SparkFun, D=DFRobot, Se=Seeed, AE=AliExpress/Taobao, JP=Switch Science/Akizuki, EU=Reichelt/BerryBase). *IN* = India channels (RC=Robocraze, RB=Robu.in, ZB=Zbotic, AZ=Amazon.in). Prices are indicative street INR, Dec 2026; clones are much cheaper than original branded boards.

## Ranked Top 100

| # | Component | Catalog ID | Category | Function | Interface / pins | ~INR | Availability notes |
|---:|---|---|---|---|---|---:|---|
| 1 | ESP32 DevKit V1 (30/38-pin) | `esp32-devkit-v1` | board | Wi-Fi + BLE dual-core MCU board | 3.3 V logic; 2x15/19 GPIO; ADC/I2C/SPI/UART/PWM | 350–450 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 2 | Arduino Uno R3 | `arduino-uno-r3` | board | 5 V ATmega328P classroom MCU board | 14 digital, 6 analog, USB-B, DC jack, I2C/SPI/UART | 420 clone / 2200 orig | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 3 | HC-SR04 ultrasonic sensor | `hc-sr04` | sensor | Non-contact distance 2–400 cm | 4-pin: VCC, TRIG, ECHO, GND; 5 V pulse | 75–125 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 4 | SG90 9 g micro servo | `sg90-servo` | actuator | 180° position actuator | 3-wire: 5 V, GND, PWM signal | 90–150 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 5 | DHT11 temp & humidity sensor | `dht11` | sensor | Entry temp 0–50 °C + RH 20–80% | 3-pin: VCC, DATA (single-wire), GND | 45–90 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 6 | Raspberry Pi Pico (RP2040) | `raspberry-pi-pico` | board | Low-cost dual-core RP2040 dev board | 3.3 V; 26 GPIO; ADC/I2C/SPI/UART/PWM | 380–400 | G: A/S/D/Se/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 7 | Arduino Nano V3 | `arduino-nano-v3` | board | Breadboard-sized ATmega328P board | 14 digital, 8 analog, mini-USB, I2C/SPI/UART | 250–300 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 8 | L298N dual H-bridge module | `l298n-module` | driver | Drives 2 DC motors / 1 stepper | IN1–IN4, ENA/ENB PWM, 5–12 V motor supply | 120–225 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 9 | SSD1306 0.96" OLED I2C | `ssd1306-oled-i2c` | display | 128x64 monochrome status display | 4-pin I2C: GND, VCC, SDA, SCL | 160–250 | G: A/S/D/Se/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 10 | 5 V single-channel relay module | `relay-module-5v` | driver | MCU-switched mains/load relay (10 A) | 3-pin control + COM/NO/NC screw terminals | 50–110 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 11 | DHT22 / AM2302 sensor | `dht22` | sensor | Higher-accuracy temp -40–80 °C + RH | 3-pin: VCC, DATA (single-wire), GND | 130–250 | G: A/S/D/EU; IN: RC/RB/ZB/AZ |
| 12 | 16x2 LCD + I2C backpack | `lcd-16x2-i2c` | display | Two-line character LCD, 4-wire hookup | I2C: GND, VCC, SDA, SCL (PCF8574) | 180–260 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 13 | NodeMCU ESP8266 V3 | `esp8266-nodemcu-v3` | board | Budget Wi-Fi MCU board (ESP8266EX) | 3.3 V; ~11 GPIO; 1 ADC; I2C/SPI/UART | 190–300 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 14 | MPU6050 6-axis IMU (GY-521) | `mpu6050-imu` | sensor | 3-axis accel + 3-axis gyro + temp | I2C: VCC, GND, SDA, SCL (+INT) | 100–270 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 15 | HC-SR501 PIR motion sensor | `hc-sr501-pir` | sensor | Human motion detection, 3–7 m | 3-pin: VCC (5 V), OUT (3.3 V), GND | 50–120 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 16 | TT yellow gear motor + wheel | `tt-gear-motor` | actuator | 6 V geared drive motor for rovers | 2-pin DC; needs driver; ~200 rpm @ 6 V | 70–150 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 17 | Raspberry Pi 5 (4/8 GB) | `raspberry-pi-5` | board | Flagship Linux SBC for edge/AI IoT | 40-pin GPIO, USB 3.0, GbE, Wi-Fi/BLE, PCIe | 13500–20000 | G: A/S/D/AE/JP/EU; IN: RC/RB/AZ |
| 18 | Soil moisture sensor module | `soil-moisture-sensor` | sensor | Resistive soil wetness probe | 4-pin: VCC, GND, AO (analog), DO (digital) | 40–80 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 19 | BMP280 pressure sensor | `bmp280-barometer` | sensor | Barometric pressure + temperature, altimeter | I2C/SPI: VCC, GND, SDA, SCL, CS | 80–250 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 20 | BME280 temp/humidity/pressure | `bme280-environmental` | sensor | 3-in-1 environmental sensor | I2C/SPI: VCC, GND, SDA, SCL, CS | 180–400 | G: A/S/D/Se/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 21 | 5 mm LED (assorted) | `led-5mm` | passive | Indicator / status light | Anode + cathode; series 220 Ω resistor | 1–3 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 22 | Tactile push button (6x6) | `push-button` | passive | Momentary digital input | 4-leg; one side to GPIO, other to GND | 2–5 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 23 | LDR light sensor module | `ldr-module` | sensor | Light-dependent resistor + comparator | 4-pin: VCC, GND, AO, DO | 35–60 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 24 | TCRT5000 IR line sensor | `ir-line-sensor` | sensor | Line following / reflective proximity | 3-pin: VCC, GND, OUT (digital) | 45–80 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 25 | RC522 RFID reader (13.56 MHz) | `rc522-rfid` | sensor | Reads/writes MIFARE cards & tags | SPI: SDA/CS, SCK, MOSI, MISO, IRQ; 3.3 V | 90–200 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 26 | Piezo buzzer (passive) | `piezo-buzzer` | actuator | Tone/beep output | 2-pin; PWM square wave (passive) | 15–40 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 27 | TB6612FNG dual motor driver | `tb6612fng-module` | driver | Efficient 2-channel DC motor driver | AIN1/AIN2/BIN1/BIN2, PWMA/PWMB, STBY | 150–300 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 28 | DS18B20 temperature sensor | `ds18b20-temperature` | sensor | Digital temp -55–125 °C, waterproof probe | 1-Wire: VCC, GND, DQ (+4.7 kΩ pull-up) | 60–150 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 29 | NEO-6M GPS module | `neo-6m-gps` | sensor | GPS/GNSS position, speed, time | UART: VCC, GND, TX, RX; 3.3–5 V | 350–700 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 30 | Mini 400-point breadboard | `mini-breadboard` | mechanical | Solderless prototyping base | 2.54 mm tie points, power rails | 20–60 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 31 | 220 Ω resistor (1/4 W) | `resistor-220` | passive | LED current limiting | Axial 2-pin, 220 Ω ±5% | 0.5–1 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 32 | 5 V mini submersible pump | `pump-5v-mini` | actuator | Small water pump for irrigation | 2-wire DC 5 V; ~100–200 mA | 150–300 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 33 | MQ-2 gas/smoke sensor | `mq-2-gas` | sensor | LPG, methane, smoke, alcohol detection | 4-pin: VCC (5 V), GND, AO, DO | 100–180 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 34 | Arduino Mega 2560 R3 | `arduino-mega-2560` | board | High-pin-count ATmega2560 board | 54 digital, 16 analog, 4 UART, I2C, SPI | 700–1000 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 35 | Raspberry Pi 4 Model B | `raspberry-pi-4-model-b` | board | Linux SBC still widely used in classrooms | 40-pin GPIO, USB 3.0, GbE, Wi-Fi/BLE | 4500–6500 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 36 | Arduino Uno R4 WiFi | `arduino-uno-r4-wifi` | board | Modern Uno with Wi-Fi/BLE + LED matrix | 14 digital, 6 analog, Qwiic, USB-C, 5 V | 3000–3500 | G: A/S/D/AE/JP/EU; IN: RC/RB/AZ |
| 37 | HC-05 Bluetooth SPP module | `hc-05-bluetooth` | connectivity | Classic Bluetooth serial link to phone/PC | UART: VCC, GND, TX, RX, STATE/KEY | 150–350 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 38 | SIM800L GSM/GPRS module | `sim800l-gsm-module` | connectivity | 2G cellular SMS/data for remote IoT | UART TX/RX; 3.4–4.4 V, needs 2 A supply | 250–500 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 39 | TP4056 Li-ion charger module | `tp4056-charger-module` | power | Single-cell 18650/LiPo USB charger | USB input; B+/B-; protected output variant | 30–80 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 40 | LM2596 buck converter | `lm2596-buck-converter` | power | Step-down DC-DC, adjustable output | IN+/IN-, OUT+/OUT-, 4–35 V in, 2 A | 50–120 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 41 | nRF24L01+ 2.4 GHz transceiver | `nrf24l01-module` | connectivity | Short-range packet radio between MCUs | SPI: CSN, CE, SCK, MOSI, MISO, IRQ; 3.3 V | 80–180 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 42 | LoRa SX1278 / Ra-02 433 MHz | `lora-sx1278-module` | connectivity | Long-range low-power LoRa link (km) | SPI: NSS, SCK, MOSI, MISO, DIO0/1; 3.3 V | 250–500 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 43 | 9 V PP3 battery | `battery-9v-pp3` | power | Portable power for motors/relays | Snap terminals; ~500 mAh alkaline | 25–50 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 44 | 2S 18650 battery holder | `battery-2s-18650` | power | 7.4 V rechargeable pack holder | 2x18650 series; JST/leads output | 380–400 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 45 | 4xAA battery holder | `battery-4xaa` | power | 6 V battery pack for TT motors | 4xAA series, leads or switch | 60–100 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 46 | USB 5 V power supply/cable | `usb-power-5v` | power | 5 V USB power for boards/breadboard | USB-A/USB-C; 5 V 1–2 A | 150–300 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 47 | 470 µF electrolytic capacitor | `capacitor-470uf` | passive | Bulk decoupling / motor noise smoothing | Radial 2-pin, 16–25 V, polarity marked | 3–8 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 48 | Caster wheel (universal) | `caster-wheel` | mechanical | Third support wheel for 2WD chassis | Ball or swivel mount, 2–3 screw holes | 30–80 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 49 | ESP32-CAM (OV2640) | `esp32-cam` | board | Wi-Fi camera board for vision IoT | 3.3 V; GPIO/UART/SD; camera ribbon; needs USB-TTL | 600–700 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 50 | ESP32-S3 DevKitC-1 | `esp32-s3-devkitc-1` | board | ESP32-S3 with USB OTG, PSRAM, AI instructions | 3.3 V; 45 GPIO; ADC/I2C/SPI/UART/USB | 500–800 | G: A/S/D/Se/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 51 | MG996R metal-gear servo | `mg996r-servo` | actuator | High-torque (9.4 kg·cm) servo | 3-wire: 5–6 V, GND, PWM; ~900 mA stall | 250–450 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 52 | TTP223 capacitive touch module | `ttp223-touch` | sensor | Touch switch, no moving parts | 3-pin: VCC, GND, I/O (digital) | 25–60 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 53 | IR obstacle avoidance sensor | `ir-obstacle-sensor` | sensor | Short-range (2–30 cm) object detection | 3-pin: VCC, GND, OUT; trimpot threshold | 25–60 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 54 | Flame sensor (IR 760–1100 nm) | `flame-sensor` | sensor | Fire/flame detection | 4-pin: VCC, GND, AO, DO | 40–80 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 55 | Sound/microphone sensor (KY-038) | `sound-sensor-ky038` | sensor | Clap/sound level detection | 4-pin: VCC, GND, AO, DO | 40–90 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 56 | Rotary encoder module (KY-040) | `rotary-encoder-module` | sensor | Infinite-turn knob with push switch | CLK, DT, SW, VCC, GND (quadrature) | 50–120 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 57 | 2-axis joystick module (KY-023) | `joystick-module` | sensor | Analog X/Y + push-button input | VCC, GND, VRX, VRY, SW | 60–150 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 58 | 10 kΩ potentiometer | `potentiometer-10k` | passive | Variable voltage divider / knob input | 3-pin: VCC, wiper (AO), GND | 15–40 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 59 | WS2812B addressable RGB strip | `ws2812b-led-strip` | actuator | Individually addressable RGB LEDs | 5 V, GND, DIN (single-wire) + DOUT chain | 150–400 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 60 | RGB LED module (3-color) | `rgb-led-module` | actuator | Common-cathode/anode RGB indicator | 4-pin: R, G, B via 220 Ω + GND | 30–80 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 61 | 5 V active buzzer | `active-buzzer-5v` | actuator | Fixed-tone alarm beep from DC level | 2-pin: VCC, GND (transistor driver advised) | 15–40 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 62 | 28BYJ-48 geared stepper | `28byj-48-stepper` | actuator | Small 5 V unipolar stepper | 5-wire: 4 coils + common (needs ULN2003) | 80–180 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 63 | ULN2003 stepper driver board | `uln2003-stepper-driver` | driver | Darlington array driver for 28BYJ-48 | 4-pin IN1–IN4; 5-pin coil output; 5–12 V | 50–100 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 64 | DRV8833 dual motor driver | `drv8833-motor-driver` | driver | Low-voltage 1.5 A/ch H-bridge module | AIN1/2, BIN1/2, nSLEEP; 2.7–10.8 V | 150–300 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 65 | L9110S dual motor driver | `l9110s-motor-driver` | driver | Tiny low-cost 2-channel DC driver | IA/IB per channel; 2.5–12 V; ~0.8 A | 40–100 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 66 | A4988 stepper driver | `a4988-stepper-driver` | driver | Microstepping driver for NEMA17 | STEP, DIR, EN, MS1–3; 8–35 V, 1–2 A | 100–250 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 67 | NEMA 17 stepper motor | `nema17-stepper` | actuator | 1.8° bipolar stepper for CNC/robotics | 4-wire bipolar; ~1.5–2 A/phase | 500–900 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 68 | 12 V solenoid cabinet lock | `solenoid-lock-12v` | actuator | Electric latch for smart locks | 2-wire 12 V; needs MOSFET/relay + flyback | 300–600 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 69 | PCA9685 16-ch PWM servo driver | `pca9685-servo-driver` | driver | 16-channel 12-bit PWM / servo controller | I2C: SDA, SCL, OE; VCC + V+; 6-pin outputs | 120–250 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 70 | TM1637 4-digit 7-segment display | `tm1637-7seg-display` | display | 4-digit numeric clock/counter display | 2-wire: CLK, DIO, VCC, GND | 60–120 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 71 | MAX7219 8x8 LED matrix | `max7219-led-matrix` | display | Cascadable dot-matrix text/icons | SPI-like: DIN, CS, CLK, VCC, GND | 100–250 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 72 | ILI9341 2.4–2.8" TFT SPI | `ili9341-tft-spi` | display | Colour 240x320 graphical display | SPI: CS, DC, RST, MOSI, SCK, LED; 3.3 V | 350–650 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 73 | 20x4 LCD + I2C backpack | `lcd-20x4-i2c` | display | Larger 4-line character display | I2C: GND, VCC, SDA, SCL | 250–450 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 74 | BH1750 digital lux sensor | `bh1750-light` | sensor | Calibrated ambient light in lux | I2C: VCC, GND, SDA, SCL, ADDR | 80–180 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 75 | VL53L0X ToF laser distance | `vl53l0x-tof` | sensor | Millimetre-accurate time-of-flight ranging | I2C: VCC, GND, SDA, SCL, XSHUT | 200–450 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 76 | HX711 + load cell (1–5 kg) | `hx711-load-cell` | sensor | 24-bit weigh-scale amplifier + strain gauge | HX711: DT, SCK, VCC, GND; 4-wire load cell | 150–350 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 77 | ACS712 current sensor (5/20 A) | `acs712-current` | sensor | Hall-effect DC/AC current measurement | 3-pin: VCC, GND, OUT (analog) + screw terminals | 100–250 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 78 | Water level sensor module | `water-level-sensor` | sensor | Conductive liquid-level detection | 3-pin: VCC, GND, S (analog) + PCB traces | 40–100 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 79 | LM35 analog temperature sensor | `lm35-temperature` | sensor | Linear 10 mV/°C analog temp sensor | 3-pin TO-92: VCC, OUT (analog), GND | 30–80 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 80 | MQ-135 air quality sensor | `mq-135-air-quality` | sensor | NH3, CO2, benzene, smoke trend sensing | 4-pin: VCC (5 V), GND, AO, DO | 100–180 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 81 | A3144 / KY-003 hall sensor | `hall-sensor-a3144` | sensor | Magnetic field switch / RPM pickup | 3-pin: VCC, GND, OUT (open-collector) | 30–60 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 82 | Pulse/heart-rate sensor | `pulse-heart-sensor` | sensor | Optical heartbeat detection | 3-pin: VCC (3.3–5 V), GND, SIG (analog) | 80–200 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 83 | R503 / R307 fingerprint sensor | `fingerprint-r503` | sensor | Capacitive/optical fingerprint matching | UART TX/RX (3.3 V) + touch/IRQ; 3.3 V | 600–1200 | G: A/S/D/Se/AE; IN: RC/RB/ZB/AZ |
| 84 | IRF520 MOSFET switch module | `irf520-mosfet-module` | driver | Logic-level power switch for DC loads | SIG (PWM), VIN, GND; V+ / V- load terminals | 60–120 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 85 | MT3608 boost converter | `mt3608-boost-converter` | power | Step-up DC-DC to 5–28 V | IN+/IN-, OUT+/OUT-; 2–24 V in, 2 A max | 40–90 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 86 | 3.7 V LiPo / Li-ion cell | `lipo-battery-3v7` | power | Rechargeable single-cell pack | 2-wire JST/leads; 1000–3000 mAh | 150–350 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 87 | Breadboard power supply module | `breadboard-power-module` | power | Dual 3.3 V/5 V rails from DC jack or USB | 6–12 V DC in; jumpers select 3.3/5 V per rail | 50–120 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 88 | 5 V solar panel (1–2 W) | `solar-panel-5v` | power | Solar energy harvesting for outdoor nodes | 2-wire DC ~5 V; needs charge controller/diode | 200–450 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 89 | 10 kΩ resistor (1/4 W) | `resistor-10k` | passive | Pull-up/pull-down, divider | Axial 2-pin, 10 kΩ ±5% | 0.5–1 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 90 | 1 kΩ resistor (1/4 W) | `resistor-1k` | passive | Base/current-limiting resistor | Axial 2-pin, 1 kΩ ±5% | 0.5–1 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 91 | 100 nF ceramic capacitor | `capacitor-100nf-ceramic` | passive | High-frequency decoupling | Radial 2-pin, 0.1 µF, 50 V | 1–3 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 92 | 1N4007 rectifier diode | `diode-1n4007` | passive | Flyback/reverse protection, 1 A 1000 V | Axial 2-pin, cathode band | 1–3 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 93 | BC547 NPN transistor | `transistor-bc547` | passive | Small-signal switch/amplifier | TO-92: collector, base, emitter | 1–3 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 94 | 4-channel logic level shifter | `level-shifter-4ch` | passive | 5 V <-> 3.3 V bidirectional level translation | HV, LV, GND + 4x HVx/LVx channels | 30–70 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 95 | Dupont jumper wire set (M-M/M-F/F-F) | `jumper-wires-dupont` | mechanical | Breadboard/module wiring | 2.54 mm male/female pins, 10–20 cm | 40–120 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 96 | 830-point full breadboard | `breadboard-830-points` | mechanical | Full-size solderless prototyping board | 63 rows x 5 + 2 power rails, 2.54 mm | 60–120 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 97 | 2WD robot chassis kit | `robot-chassis-2wd-kit` | mechanical | Acrylic car chassis with cutouts | Plates, screws, 2x TT motor mounts, caster | 200–400 | G: A/S/D/AE; IN: RC/RB/ZB/AZ |
| 98 | 65 mm rubber wheel | `wheel-65mm-rubber` | mechanical | Spare TT-motor drive wheel | Press-fit on TT motor shaft; rubber tread | 30–60 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 99 | ESP-01 ESP8266 Wi-Fi module | `esp-01-wifi` | connectivity | Bare serial-to-Wi-Fi transceiver | 8-pin 2x4 header: VCC, GND, TX, RX, CH_PD, RST | 120–200 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |
| 100 | USB-to-TTL CH340 adapter | `usb-ttl-ch340-adapter` | connectivity | USB serial flashing/debug for MCUs | USB-A; TX, RX, VCC, GND (+3.3/5 V jumper) | 80–180 | G: A/S/D/AE/JP/EU; IN: RC/RB/ZB/AZ |

## What the ranking says

- **ESP32 + Arduino Uno + Raspberry Pi Pico dominate boards.** HardLabs' GitHub open-hardware count puts ESP32 at ~40% of 2026 repos and RP2040 at ~20%; make-it.ai's maker-project split has the ESP family at ~60%. Raspberry Pi 5 is the only SBC that lands in Adafruit's 2024 top ten (#4) and Robocraze's "best seller" listings. Uno R3 remains the classroom default despite being 5 V/AVR.
- **The "starter-kit core" is nearly identical across countries.** Every kit surveyed — Arduino Sensor Kit (EU/US), DFRobot Gravity 37-in-1 (India), generic 37-in-1/22-in-1 (India, EU Reichelt, China), DIYables (US/global), SunFounder/Freenove ESP32 kits — repeats the same ~25 parts: DHT11/22, HC-SR04, PIR, LDR, soil, MQ-2, relay, SG90, buzzer, OLED/LCD, button, LED, resistor, breadboard, MPU6050, RC522, joystick, sound, flame, tilt/touch.
- **China and Japan skew toward the same modules plus ecosystem boards.** Taobao's top module lists center on MPU6050, HC-SR501, soil/rain, DHT11, HX711, MQ-2 and STC89C52/STM32 learning boards. Japan's Switch Science 2025 ranking is led by M5Stack Basic (ESP32) with Arduino and Raspberry Pi strong; Akizuki's popular list features ESP32-DevKitC, Seeed XIAO ESP32C3, TB6612/DRV8835 motor kits, CdS cells and FT234X USB-serial.
- **India-specific affordability matters.** Robocraze sells compatible Uno R3 at ~₹423 (original ~₹2,389), ESP32 38-pin at ~₹412, NodeMCU ESP8266 at ~₹191, ESP32-CAM at ~₹635; Robu.in's DFRobot Gravity 37-sensor set is ₹12,699 while generic 37-in-1 kits are ~₹1,000–1,200. Zbotic's India guide ranks DHT22, BMP280, MPU6050, HC-SR501, capacitive soil, RFID, NEO-6M, HC-05, RC522 and fingerprint as the local must-haves.
- **Connectivity is the thinnest category in the existing 29 (zero parts).** The 71 additions add Wi-Fi (ESP8266, ESP-01), Bluetooth (HC-05), 2.4 GHz (nRF24L01), LoRa (SX1278), cellular (SIM800L) and USB-serial, reflecting Berg Insight's 612 M cellular IoT module shipments and ~90 M LoRa devices in 2025, plus LoRa Alliance's 125 M+ LoRaWAN nodes.

## Sources

**Distributor best-sellers / catalogs**
- Adafruit Top Ten Best Selling 2024 — https://blog.adafruit.com/2024/12/28/adafruits-top-ten-best-selling-products-of-2024-adafruittopten ; 2023 — https://blog.adafruit.com/2023/12/28/adafruits-top-ten-best-selling-products-of-2022-adafruittopten-2 ; 2021 — https://blog.adafruit.com/2022/01/03/adafruits-top-ten-best-selling-products-of-2021-adafruittopten ; Decade — https://blog.adafruit.com/2020/01/02/adafruits-top-ten-best-selling-products-of-the-decade-adafruittopten-decadeofadafruit
- Adafruit BME280 — https://www.adafruit.com/product/2652 ; DHT22 — https://www.adafruit.com/product/385
- SparkFun Top Sellers — https://www.sparkfun.com/categories/top ; Top Products — https://www.sparkfun.com/top-products
- Robocraze Best Sellers — https://robocraze.com/collections/best-selling-collection ; Best Sellers — https://robocraze.com/collections/best-sellers ; 10 Best Arduino Sensors — https://robocraze.com/blogs/post/best-sensors-for-arduino-beginners-complete-guide ; 37-in-1 kit — https://robocraze.com/products/37-in-1-sensors-kit-for-arduino ; ESP32 38-pin — https://robocraze.com/products/esp32-development-board ; Uno R3 — https://robocraze.com/products/uno-r3-board-compatible-with-arduino ; Raspberry Pi 5 8GB — https://robocraze.com/products/raspberry-pi-5-8gb ; ESP collection — https://robocraze.com/collections/esp ; RC522 — https://robocraze.com/products/rfid-rc522-mfrc
- Zbotic Best Selling — https://zbotic.in/ ; India Top-20 buying guide — https://zbotic.in/sensor-module-buying-guide-india-top-20-must-have-modules/ ; sensor kits — https://zbotic.in/product-category/sensor-modules/sensor-kits
- Robu.in sensor modules — https://robu.in/product-category/sensor-modules ; 16-in-1 kit — https://robu.in/product/16pcslot-raspberry-pi-3andraspberry-pi-2-model-b-the-sensor-module-package-16-kinds-of-sensor ; DFRobot Gravity 37-in-1 — https://robu.in/product/dfrobot-gravity-37-pcs-sensor-set-for-arduino-raspberry-pi ; 22-in-1 kit — https://robu.in/product/22-in-1-sensor-module-kit-for-robot-sensors ; 37-in-1 kit — http://robu.in/product/arduino-37pcs-sensor-kit-set ; motor drivers — https://robu.in/product-category/motor-drivers
- Switch Science 2025 annual sales ranking (FabScene) — https://fabscene.com/new/special/switch-science-annual-sales-ranking-2025 ; Arduino collection — https://www.switch-science.com/collections/arduino ; sensors — https://www.switch-science.com/collections/%E3%82%BB%E3%83%B3%E3%82%B5
- Akizuki popular parts — https://akizukidenshi.com/catalog/e/erec/
- Reichelt Arduino Sensor Kit — https://www.reichelt.com/de/en/shop/product/arduino_-_sensor_kit-299666 ; 37-in-1 — https://www.reichelt.com/de/en/shop/product/arduino_-_sensor_kit_37in1-282492
- BerryBase Arduino Sensor Kit — https://berrybase.de/en/arduino-sensor-kit ; Sensors & Modules — https://berrybase.de/en/sensors-modules
- Amazon.in MPU6050 — https://www.amazon.in/mpu6050/s?k=mpu6050 ; RFID reader — https://www.amazon.in/rfid-reader/s?k=rfid+reader ; NEO-6M — https://www.amazon.in/neo-6m-gps-module/s?k=neo+6m+gps+module

**Kits & tutorials**
- DIYables Sensor Kit — https://diyables.io/products/sensor-kit ; ESP32 Starter Kit — https://diyables.io/products/esp32-starter-kit ; Basic Electronics Kit — https://diyables.io/products/basic-electronics-starter-kit
- SunFounder ESP32 Starter Kit docs — https://docs.sunfounder.com/projects/esp32-starter-kit/en/latest
- Freenove / Elegoo / SunFounder kit comparison — https://lightsandkits.com/posts/best-esp32-starter-kits-2026 ; https://componentadvisor.com/best-esp32-starter-kits
- Random Nerd Tutorials sensor/module index — https://randomnerdtutorials.com/arduino-free-guides-sensors-modules
- Electronics Hub Arduino modules list — https://www.electronicshub.org/arduino-modules-list
- BlueGrays Arduino sensors guide — https://bluegrays.com/en/blog/arduino-sensors-guide ; starter-kit list — https://bluegrays.com/en/blog/arduino-starter-kit-what-to-buy
- Quadratech 39 Arduino sensors field guide (India) — https://quadratech.in/learn-arduino-sensors-modules
- Bharat Edu Mart India buyer guide — https://bharatedumart.com/blog/arduino-boards-sensors-gurugram
- Chinese sensor guide (qifudev) — https://qifudev.com/sensor/ ; Taobao module lists — https://www.taobao.com/list/product/mpu6050%E6%A8%A1%E5%9D%97.htm ; https://www.taobao.com/list/product/%E7%BA%A2%E5%A4%96%E6%84%9F%E5%BA%94%E6%A8%A1%E5%9D%97.htm ; https://www.taobao.com/list/product/wap/%E5%8D%95%E7%89%87%E6%9C%BA%E5%B8%B8%E8%A7%81%E6%A8%A1%E5%9D%97%E5%A5%97%E4%BB%B6.htm
- Japanese Arduino sensor roundup — https://yofukasi-lab-wp.com/2026/07/18/arduino-sensor-positive ; Japanese board survey — https://nomolk.hatenablog.com/entry/2026/07/26/212900
- Geekobot wireless module guide (India) — https://geekobot.in/in/guides/choose-a-wireless-module

**Surveys & market reports**
- HardLabs State of Open Hardware 2026 — https://www.hardlabs.io/reports/state-of-open-hardware-2026
- make-it.ai State of Maker Projects, May 2026 — https://make-it.ai/blog/state-of-maker-projects-may-2026
- Blues 2025 IoT Developer Survey — https://dev.blues.io/blog/blues-iot-developer-survey-2025.md
- Eclipse 2025 IoT & Embedded Developer Survey — https://outreach.eclipse.foundation/hubfs/Eclipse%20IoT%20White%20Papers%20and%20Case%20Studies/2025%20IoT%20and%20Embedded%20Survey%20Report.pdf
- GM Insights IoT Sensors Market — https://www.gminsights.com/industry-analysis/iot-sensors-market
- Dataintelo IoT Sensor Market — https://dataintelo.com/report/iot-sensor-market ; IoT Motion Sensor Market — https://dataintelo.com/report/global-iot-motion-sensor-market
- Emergen Research IoT Sensors Market — https://www.emergenresearch.com/industry-report/iot-sensors-market
- Berg Insight Cellular & LPWA Chipset/Module Market (2026) — https://media.berginsight.com/2026/06/26123439/bi-chipsetmodule10-ps.pdf
- LoRa Alliance 125 M LoRaWAN devices — https://lora-alliance.org/lora-alliance-press-release/lora-alliance-reports-125-million-lorawan-end-devices-deployed-globally/

## Notes and caveats

- Prices are street estimates from Dec 2026 listings; Indian GST/shipping and clone-vs-original variation can shift them 2–3x (e.g., original Uno R3 ~₹2,200 vs compatible ~₹420).
- Several parts are cross-listed by function (NEO-6M as sensor vs connectivity, RFID as sensor vs connectivity, WS2812B as actuator vs display). Categories here follow the primary classroom use.
- Market-report figures vary widely by definition (GM Insights USD 24.5 B in 2025 vs Dataintelo USD 21.8 B); they were used only for relative sensor-class weighting, not for absolute sizing.
- Suggested 3D-model priority after the existing ten: `esp8266-nodemcu-v3`, `mpu6050-imu`, `hc-sr501-pir`, `bme280-environmental`, `rc522-rfid`, `neo-6m-gps`, `mg996r-servo`, `tp4056-charger-module`, `hc-05-bluetooth`, `lcd-20x4-i2c`.
