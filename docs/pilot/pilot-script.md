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
| Plant waterer | Pump on/off threshold | A0 < 500 → pump ON | | | |

4. (15 min) Intentional failure test (if safe): block a wheel → observe battery sag (9V PP3 kit) vs stable 2S kit; compare with the power diagnostic.
5. (10 min) Survey + debrief.

### Go / no-go for next phase

- Go if: ≥ 70% teams get a working kit with ≤ 1 mentor intervention, sim-vs-real mismatches are explainable (tolerances/calibration, not design errors), and no safety incidents.
- Otherwise: fix top blockers, update DFM/power margins, re-run pilot #2.
