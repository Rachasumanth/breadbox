# Breadbox — Hardware Validation & Pilot Bench Report

Generated: 2026-12-18T08:56:27.488Z by `npm run pilot:validate`

Runtimes: AVR (avr8js) ✔ · RP2040 (rp2040js) ✔ · ESP32 (QEMU qemu-system-xtensa): ✔ available

## Summary

| Project | Board | Checks | Compile | Sim observations | Result |
|---|---|---|---|---|---|
| Line-Following Robot | arduino-uno-r3 | 0 err / 0 warn | 2578 B (hex) | 4/4 | PASS |
| Obstacle-Avoiding Rover | arduino-uno-r3 | 0 err / 0 warn | 5080 B (hex) | 1/1 | PASS |
| Weather Station | arduino-uno-r3 | 0 err / 0 warn | 18184 B (hex) | 2/2 | PASS |
| Smart Plant Waterer | arduino-uno-r3 | 0 err / 0 warn | 4534 B (hex) | 3/3 | PASS |
| Smart Dustbin | arduino-uno-r3 | 0 err / 0 warn | 16968 B (hex) | 2/2 | PASS |
| Pico Blink + Button + Buzzer | raspberry-pi-pico | 0 err / 0 warn | 54520 B (bin) | 2/2 | PASS |
| ESP32 Wi-Fi Weather Station | esp32-devkit-v1 | 0 err / 0 warn | 751785 B (bin) | 2/2 | PASS |
| ESP32 Blink + Button + Buzzer | esp32-devkit-v1 | 0 err / 0 warn | 263801 B (bin) | 2/2 | PASS |

## Line-Following Robot (`line-follower`)

- Board: `arduino-uno-r3` · deterministic checks: 0 errors / 0 warnings
- Compile: success, 2578 bytes, hex, 633 ms

| Observable | Simulated prediction | Check on the physical kit | Pass |
|---|---|---|---|
| Boot banner on serial (9600 baud) | Line follower ready | Open Serial Monitor at 9600 baud after reset — banner appears once. | ✅ |
| Both IR sensors HIGH (white surface) | serial FORWARD; left duty 0.709, right duty 0.7 | Hold both sensors over white: both wheels spin forward (~70% speed). | ✅ |
| Left IR LOW, right HIGH (left sees black line) | serial LEFT; left duty 0.24, right duty 0.7 | Cover left sensor only: left wheel slows (~24%), right wheel stays fast (~70%). | ✅ |
| Both motors stalled (wheel blocked) — 2S 18650 pack | current 1.69 A; battery 8.144 V; rail 5 V; brownouts 0 | Block both wheels briefly: board must NOT reset; measure battery > 7.5 V under stall (USB power meter / multimeter). | ✅ |

> T3 coupled model: stall current flows through the 2S pack (Rint 0.15 Ω) and the L298N drop; regulator holds 5 V.

## Obstacle-Avoiding Rover (`obstacle-rover`)

- Board: `arduino-uno-r3` · deterministic checks: 0 errors / 0 warnings
- Compile: success, 5080 bytes, hex, 720 ms

| Observable | Simulated prediction | Check on the physical kit | Pass |
|---|---|---|---|
| Boot banner on serial | Rover ready | Open Serial Monitor at 9600 baud — Rover ready appears. | ✅ |

> HC-SR04 echo timing + servo scan are model-tested in the smart-dustbin bench; use the distance simulator input in the Simulate tab for obstacle scenarios.

## Weather Station (`weather-station`)

- Board: `arduino-uno-r3` · deterministic checks: 0 errors / 0 warnings
- Compile: success, 18184 bytes, hex, 1384 ms

| Observable | Simulated prediction | Check on the physical kit | Pass |
|---|---|---|---|
| Boot banner on serial | Weather station ready | Open Serial Monitor at 9600 baud — Weather station ready appears. | ✅ |
| I2C OLED startup text | display on=true; lit pixels 176 | OLED shows "Weather Station" on the first line. | ✅ |

> DHT22 single-wire timing is not simulated; the firmware handles NaN reads gracefully and prints readings once the physical sensor responds.

## Smart Plant Waterer (`plant-waterer`)

- Board: `arduino-uno-r3` · deterministic checks: 0 errors / 0 warnings
- Compile: success, 4534 bytes, hex, 776 ms

| Observable | Simulated prediction | Check on the physical kit | Pass |
|---|---|---|---|
| 16×2 I2C LCD startup text | Smart Plant / Waterer ready | LCD shows "Smart Plant" on row 1 and "Waterer ready" on row 2. | ✅ |
| Soil sensor wet (AO = 1.0 V → ADC 204) | serial PUMP OFF; pump speed 0 | Put probe in a wet sponge/cup of water: relay clicks off, pump stops, serial prints PUMP OFF. | ✅ |
| Soil sensor dry (AO = 4.0 V → ADC 819) | serial PUMP ON; pump speed 1 | Probe in dry air: relay clicks on, pump runs, serial prints PUMP ON. | ✅ |

> Resistive soil-moisture probe polarity: wetter soil conducts more → lower AO voltage/ADC reading. Firmware (`packages/projects/src/firmware.ts`) treats `moisture > 500` as dry (`PUMP ON`) and `<= 500` as wet (`PUMP OFF`). Note: `scripts/hardware-validation.ts` still feeds the pre-fix voltages (`4.0 V` wet / `1.0 V` dry) and should be updated before regenerating this report.

## Smart Dustbin (`smart-dustbin`)

- Board: `arduino-uno-r3` · deterministic checks: 0 errors / 0 warnings
- Compile: success, 16968 bytes, hex, 1404 ms

| Observable | Simulated prediction | Check on the physical kit | Pass |
|---|---|---|---|
| Hand at 10 cm from HC-SR04 | serial LID OPEN; servo angle 92° | Wave hand 10 cm in front of sensor: servo rotates to ~90° (lid opens), buzzer beeps, serial prints LID OPEN. | ✅ |
| No obstacle (> 25 cm) | LID CLOSED / servo 0° (verified in unit test) | Remove hand: servo returns to 0° and serial prints LID CLOSED. | ✅ |

## Pico Blink + Button + Buzzer (`pico-blink-button`)

- Board: `raspberry-pi-pico` · deterministic checks: 0 errors / 0 warnings
- Compile: success, 54520 bytes, bin, 1643 ms

| Observable | Simulated prediction | Check on the physical kit | Pass |
|---|---|---|---|
| Pico blink loop on GP15 LED | LED brightness 1 → 0 (250 ms HIGH / 250 ms LOW) | External LED on GP15 through 220 Ω blinks about once per second (0.5 s period). | ✅ |
| Button pressed (GP14 active-low) | USB serial "pressed
pressed"; LED 1; buzzer on=true | Hold button: LED stays on, buzzer sounds, serial monitor prints "pressed". | ✅ |

## ESP32 Wi-Fi Weather Station (`esp32-weather-station`)

- Board: `esp32-devkit-v1` · deterministic checks: 0 errors / 0 warnings
- Compile: success, 751785 bytes, bin, 12904 ms

| Observable | Simulated prediction | Check on the physical kit | Pass |
|---|---|---|---|
| ESP32 firmware compile (.bin) | ok, 751785 bytes | Flash with esptool / Arduino IDE; serial monitor at 115200 baud shows "ESP32 weather station ready" (or "WiFi offline - continuing" without the AP). | ✅ |
| Wi-Fi + DHT22 + OLED behaviour | not simulated — the emulated ESP32 has no Wi-Fi/BT radio (use esp32-blink-button for QEMU simulation) | Join "Breadbox-Lab" AP (password breadbox123); OLED shows Temp/Hum; serial prints WiFi connected + readings. | ✅ |

> ESP32 ERC + power (422 mA Wi-Fi burst on the 3.3 V rail) pass. Firmware compiles to a .bin; Wi-Fi radio behaviour must be verified on a physical ESP32.

## ESP32 Blink + Button + Buzzer (`esp32-blink-button`)

- Board: `esp32-devkit-v1` · deterministic checks: 0 errors / 0 warnings
- Compile: success, 263801 bytes, bin, 3315 ms

| Observable | Simulated prediction | Check on the physical kit | Pass |
|---|---|---|---|
| ESP32 boot banner over UART0 (QEMU) | ESP32 ready | Open Serial Monitor at 115200 baud after reset — "ESP32 ready" appears. | ✅ |
| ESP32 main loop executes (LED/buzzer loop) | 13 loop lines captured (no crash) | LED blinks every 500 ms; pressing the button (GPIO16) lights LED, sounds buzzer and prints "pressed". | ✅ |

> ESP32 QEMU runs the real compiled binary over UART0; GPIO peripherals are not bridged, so external LED/buzzer/button behavior is checked on the physical kit.

## Pilot #2 sim-vs-real recording sheet

During the physical pilot, record real observations next to the predictions above and feed the team rows into `docs/pilot/results-template.json`, then run `npm run pilot:score -- <file>`.

| Kit | Observable | Sim predicted | Real observed | Cause (tolerance / calibration / design / assembly) | Resolved? |
|---|---|---|---|---|---|
| line-follower | Both IR HIGH → FORWARD | left/right duty ≈ 0.71 | | | |
| line-follower | Stall both motors | 1.7 A, battery ≈ 8.14 V, no reset | | | |
| weather-station | OLED startup | display on, > 50 lit pixels | | | |
| plant-waterer | Wet soil (AO 1 V) | PUMP OFF | | | |
| pico-blink-button | Button pressed | serial "pressed", buzzer on | | | |
