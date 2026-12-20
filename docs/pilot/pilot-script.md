# Breadbox Pilot Script & Metrics

## Pilot #1 — simulation-only (week 8 equivalent)

**Participants:** 5–10 students, 1 facilitator. **Duration:** 60–90 min. **Materials:** laptops with Chrome/Edge, Breadbox URL, student handout, survey (pre + post).

### Script

1. (5 min) Pre-survey learning check (section C of `survey.md`).
2. (10 min) Demo: open **Line-Following Robot** template → Checks tab (0 errors) → break it live (remove a ground / set battery to 9V PP3) → read diagnostic → click **⚡ Fix**.
3. (15 min) Students repeat the break/fix on their own project. Facilitator records which diagnostics appear and how long fixes take.
4. (20 min) Students use **✨ AI** to add one feature (e.g., status LED + button), inspect the 3D ghost preview, Accept/Reject. Facilitator records acceptance rate and whether students read the diff.
5. (15 min) Students compile + simulate, toggle inputs, and note serial/actuator output.
6. (10 min) Post-survey + open discussion.

### Metrics to record

| Metric | Target | How |
|---|---|---|
| Completion rate (finished one project) | ≥ 80% | Facilitator checklist |
| Time to first passing Checks | ≤ 30 min | Stopwatch |
| AI proposals accepted without edits | record | Agent log |
| Students who correctly explain 2+ rules | ≥ 70% | Pre/post quiz |
| Top 3 friction points | — | Observation notes → `docs/friction-log.md` |

## Pilot #2 — physical kits (week 15–16 equivalent)

**Participants:** 10–20 students, 1–2 facilitators. **Materials:** laptops, physical kits per the BOM, multimeters/USB power meters, Breadbox URL.

### Script

1. (15 min) Teams download the **Build guide + CSV** and assemble kits following the 3D/wiring steps.
2. (20 min) Flash firmware via **⚡ Flash via USB** (or HEX + Arduino IDE). Record flash failures and causes.
3. (20 min) Run the physical project; compare with the simulation (LED/OLED, motor direction, servo angle, serial output). Record **sim-vs-real mismatches** in a table:

| Kit | Behavior | Sim predicted | Real observed | Mismatch cause | Fix applied |
|---|---|---|---|---|---|
| Line follower | Forward | both motors ~0.71 duty | | | |
| Line follower | Turn left | left 0.24, right 0.71 | | | |
| Weather station | OLED startup text | 176 lit pixels | | | |
| Plant waterer | Pump on/off threshold | A0 > 500 → pump ON (dry soil; resistive probe reads lower AO voltage when wet) | | | |

4. (15 min) Intentional failure test (if safe): block a wheel → observe battery sag (9V PP3 kit) vs stable 2S kit; compare with the power diagnostic.
5. (10 min) Survey + debrief.


## Tooling for facilitators

| Command | When | What it does |
|---|---|---|
| `npm run pilot:validate` | Before pilot #2 | Runs every canonical project through ERC, power, compile and simulation (AVR + RP2040, plus ESP32 QEMU when installed) and writes `docs/pilot/hardware-validation-report.md` with predicted observations and a sim-vs-real recording sheet. |
| `npm run hil:replay -- --file <log> [--expect '{"D2":1}']` | During bench debugging | Parses a recorded serial log containing `@B:` telemetry frames (use the Simulate tab → **＋ HIL telemetry** + **🔌 Connect real board** to capture), prints frame summary and compares latest pin values against expectations. |
| `npm run pilot:score -- <results.json>` | After each pilot | Scores completion, time, mentor interventions, learning check, AI acceptance, sim-vs-real mismatches and safety against the go/no-go thresholds. Start from `docs/pilot/results-template.json`; `docs/pilot/sample-results.json` shows the expected format. |
| `npm run pilot:score` | Demo | Scores the bundled sample results (pilot2 → GO). |

### Suggested pilot #2 bench flow with HIL

1. Flash the instrumented firmware (`Firmware tab → ＋ HIL telemetry → ⚡ Flash via USB`).
2. In the Simulate tab connect the board (`🔌 Connect real board`) and exercise the inputs listed in the hardware validation report.
3. Copy the serial monitor output (including `@B:{...}` lines) to a log file and run `npm run hil:replay -- --file <log> --expect '<pins>'` to confirm the physical pins match the simulation prediction.
4. Record any mismatch (and its cause) in `results-template.json`, then run `npm run pilot:score`.

### Go / no-go for next phase

- Go if: ≥ 70% teams get a working kit with ≤ 1 mentor intervention, sim-vs-real mismatches are explainable (tolerances/calibration, not design errors), and no safety incidents.
- Otherwise: fix top blockers, update DFM/power margins, re-run pilot #2.
