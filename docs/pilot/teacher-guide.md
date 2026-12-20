# Breadbox Pilot — Teacher Guide

**Audience:** school/college robotics or electronics teacher running a 10–20 student pilot.
**Time:** 2 sessions × 90 minutes (or 1 session simulation-only + 1 session with physical kits).
**Goal:** students go from a project prompt to a verified design (wiring, BOM, firmware, printable part) and a working physical kit.

## Before the session

1. Deploy Breadbox (see `README.md`): API + web UI at `http://<host>:4311`, Fireworks key in `.env`.
2. Create a project for each student or team (or let them start from a template in the top bar).
3. Print/share the student handout (`docs/pilot/student-handout.md`).
4. Kit preparation (pilot #2): use the **BOM tab → ⬇ Build guide + CSV files** for each assigned project. Suggested kits:
   - **Line-Following Robot** — Arduino Uno R3, L298N, 2× TT gear motors + wheels, 2× IR line sensors, 2S 18650 pack + holder, 470 µF capacitor, caster, jumpers (~₹1,500–₹1,900 from Robocraze/Zbotic).
   - **Weather Station** — Arduino Uno R3, DHT22, 0.96" I2C OLED, piezo buzzer, LED + 220 Ω resistor, USB cable (~₹1,000–₹1,300).
   - **ESP32 Wi-Fi Weather Station** — ESP32 DevKit V1, DHT22, OLED, buzzer (~₹800–₹1,000).
5. Pre-solder nothing if using pre-soldered breakout modules; check battery holders and USB cables.
6. Run `npm run pilot:validate` and keep `docs/pilot/hardware-validation-report.md` on the bench: it lists the exact simulated predictions to verify on each physical kit.
7. After the session, fill `docs/pilot/results-template.json` and run `npm run pilot:score -- <file>` for the go / no-go decision.

## Session flow

| Time | Activity | Breadbox feature |
|---|---|---|
| 0–10 min | Intro: what Breadbox checks and why (pin limits, missing ground, power sag) | Checks tab on the Line-Following template |
| 10–25 min | Guided tour: 3D workbench, catalog, inspector pins, wiring | Click a part → Inspector → Wire/Connect |
| 25–40 min | **Task 1 — Catch the bug:** load a faulty project (e.g., swap battery to 9V PP3 or remove a ground). Students read the diagnostic and click the one-click fix. | Checks → ⚡ Fix |
| 40–55 min | **Task 2 — Build with AI:** prompt the agent to add a status LED + resistor + push button, review the staged diff in 3D, Accept or Reject. | AI tab → Preview proposal in 3D → Accept/Reject |
| 55–70 min | **Task 3 — Compile & simulate:** edit firmware, compile, run simulation, toggle sensor/button inputs, read serial output. | Firmware + Simulate tabs |
| 70–85 min | **Task 4 — Build package:** download the build guide + CSVs, generate an enclosure/plate and check DFM, flash a real board (Chrome/Edge WebSerial) or download HEX. | BOM, CAD, Firmware tabs |
| 85–90 min | Wrap-up + survey | — |

## Assessment rubric (suggested)

- Design passes all deterministic checks (0 errors) — 30%
- Correct explanation of at least two engineering rules (e.g., why GPIO cannot drive a motor, why 9V PP3 sags) — 25%
- Working simulation behavior (serial + actuators match the task) — 20%
- AI proposal reviewed critically (accepted with justification or rejected with reason) — 15%
- Physical kit works after assembly (pilot #2) — 10%

## Classroom tools

- **🏫 Classroom** (top bar): assignments, all student projects with error/warning counts, share links and teacher comments.
- **🔗 Share**: generates a read-only link students can open without editing rights (e.g., for homework submission).
- **Live collaboration**: multiple students in the same project sync in real time (presence pill shows who is online).

## Safety notes

- Breadbox blocks direct GPIO→motor/pump wiring and flags 9V PP3 motor supplies; still supervise Li-ion pack handling and charging.
- Never connect mains voltage. Only low-voltage DC student kits.
- Ask students to run **Checks** and **Simulate** before powering real hardware.

## Troubleshooting

| Symptom | Fix |
|---|---|
| AI tab says "not configured" | `FIREWORKS_API_KEY` missing in `.env`; restart API |
| Flash via USB button unavailable | Use Chrome/Edge on desktop (WebSerial); Safari/iOS not supported — download HEX and use Arduino IDE |
| Vendor sync fails (429/403) | Vendor storefronts rate-limit/block some networks; curated INR prices remain usable |
| ESP32 simulation unavailable | ESP32 compile/checks work; emulation needs `qemu-system-xtensa` (cloud QEMU worker) |
| CAD generation fails | Default CAD uses the in-process `manifold-3d` WASM kernel (STL + 3MF). The optional Python `build123d` worker (for exact B-rep STEP) needs `pip install build123d trimesh numpy` |
