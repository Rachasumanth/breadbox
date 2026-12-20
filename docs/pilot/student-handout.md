# Breadbox Student Handout

Welcome to **Breadbox** — build a robot in 3D, check it, simulate it, then build it for real.

## 1. Open your project

1. Open Breadbox in **Chrome or Edge on a laptop** (WebSerial flashing needs it).
2. Pick a template from **＋ New from template…** (Line-Following Robot, Weather Station, ESP32 Weather Station, Plant Waterer, Smart Dustbin) or open the project your teacher shared.

## 2. Explore the 3D workbench

- **Drag** to orbit, **scroll** to zoom, **click** a part to select it.
- The **Inspector** (right panel) shows the part's pins and what they are connected to.
- Add parts from the **Parts** panel on the left (click ＋).
- **Wire pins:** click **Wire** on a pin, then click the other pin in 3D or its **Connect** button. Press **Esc** to cancel.

## 3. Check your design (Checks tab)

Breadbox runs real engineering rules:

- **ERC** — pin conflicts, missing ground, 5 V on 3.3 V pins, PWM/ADC/I2C mistakes, boot-strapping pins (ESP32).
- **Power budget** — battery sag, brownout risk, regulator overload, motor stall voltage.
- **Mechanical** — overlapping parts.

Red = must fix. Yellow = should fix. Click **⚡ Fix** when a one-click repair is offered (e.g., swap a 9 V PP3 for a 2S 18650 pack). **Green = all checks pass.**

## 4. Ask the AI assistant (✨ AI tab)

Describe what you want, for example:

> "Add a status LED with a 220 Ω resistor on D12 and a push button on D2. Make the LED blink every 500 ms and print 'pressed' when the button is pressed."

The AI edits a **staged copy**. You will see:

- a **green preview** of the changes in 3D,
- a list of changes and verifier results,
- **Accept** / **Reject** buttons.

Nothing changes until you press **Accept**. Always read the summary and check the preview before accepting.

## 5. Compile & simulate (Firmware + Simulate tabs)

- Edit the code, press **⚙ Compile** — real compiler errors appear inline.
- In **Simulate**, press **▶ Run simulation**. Toggle sensors/buttons (e.g., IR sensor HIGH/LOW, button Pressed/Released), read the serial monitor and watch motors/servo/LED state.
- Try a stall: edit the firmware or use the agent to check what happens when motors stall.

## 6. Build it for real (BOM, CAD, Firmware)

- **BOM tab** → **⬇ Build guide + CSV files**: parts list with prices, wiring table, step-by-step assembly guide.
- **CAD tab** → **Generate** an enclosure or mounting plate. Check DFM results (watertight, wall thickness, overhang). Download STL/3MF (exact STEP export is unavailable on the default `manifold-3d` path; it requires the optional Python `build123d` worker).
- **Firmware tab** → **⚡ Flash via USB** (Chrome/Edge) or **⬇ HEX** for Arduino IDE.
- Assemble following the guide. If something does not work, compare with the simulation and check your wiring.

## Rules of thumb to remember

1. Never connect a motor or pump directly to an MCU pin — use a driver (L298N/TB6612) or relay.
2. Every part needs **power** and a **common ground**.
3. I2C: SDA→A4, SCL→A5 on Uno/Nano (GPIO21/22 on ESP32). Analog sensors → A0–A5 (ESP32: ADC1 pins GPIO32–39).
4. Motors need a battery with low internal resistance (2S 18650), not a 9 V PP3.
5. ESP32 is **3.3 V only**: GPIO34–39 are input-only, GPIO6–11 are flash, GPIO12 must not be pulled high at boot.

## Troubleshooting

- **Part won't move in 3D / wire won't connect:** make sure you clicked the pin's **Wire** button; check the pin exists on both parts.
- **Simulation says compile failed:** read the error in the Firmware tab; fix the line shown.
- **Board not flashing:** use Chrome/Edge desktop, a data-capable USB cable, and close the Arduino IDE serial monitor.
