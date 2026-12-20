# Breadbox Built-in AI Agent — IoT Hand-off Test Report (3 Levels + RL)

Date: 2026-12-19 · Tester: manager session (live Fireworks `deepseek-v4p1-flash-1214`, browser Playwright, screenshots in `docs/agent-iot/screenshots/`)

Goal: act as a real human tester, run Breadbox's built-in agent end-to-end on three levels of IoT targets, verify with screenshots, and recursively fix every real failure found so a student can receive a virtually approved robot (3D-print body, buy parts, wire, flash code, simulate/test).

---

## 1. Results at a glance

| Level | Target | Mode / model | Wall time | Turns / tools / tokens / cost | Verifiers | Result |
|---|---|---|---|---|---|---|
| **L1 — Beginner IoT** | Smart Plant Waterer (Uno + soil + relay + pump + LCD) — research limitation, firmware-only fix, printable chassis, environment test | Auto-Pilot · Fireworks | 124 s (final clean run) | 32 / 40 / 509,351 / $0.0403 | MECH PASS · CAD PASS · ERC PASS · COMPILE PASS · SIM PASS | **PASS** — Auto-Pilot applied, 0 faults, dry soil → PUMP ON, wet → PUMP OFF |
| **L2 — Intermediate robot** | Obstacle-Avoiding Rover (Uno + L298N + 2 motors + HC-SR04 + servo + 2S) — surface & fix real electrical faults, motor-stall rollout, printable chassis + 3D fit | Auto-Pilot · Fireworks | ~150 s | 32 / 59 / 550,564 / $0.0436 | MECH PASS · CAD PASS · ERC PASS · COMPILE PASS · SIM PASS | **PASS** — 3 faults before → 0 after, Auto-Pilot applied; agent hit 32-turn cap while compacting layout (after verifiers passed) |
| **L3 — Advanced connected IoT** | ESP32 Wi-Fi Weather Station → greenhouse node (add LDR, research DHT22 limits, enclosure + mount, honest sim report) | Auto-Pilot · Fireworks | ~160 s | 32 / 51 / 507,913 / $0.0402 | MECH PASS · CAD PASS · ERC PASS · COMPILE PASS · SIM **SKIP** | **PASS with honest skip** — plan 6/6, 1 real warning (5 V LDR AO → 3.3 V GPIO34) surfaced, QEMU Wi-Fi limitation reported |
| **L3b — RL training** | Same rover → verified email → stage & run PPO job → load ONNX policy + export `policy_weights.h` | Auto-Pilot · Fireworks | 58 s + 10 s | 23 / 28 / 312,460 / $0.0177 (submit) · 4 / 4 / 35,336 / $0.0024 (export) | COMPILE PASS + all PASS | **PASS** — job `rl_c08745b9b1eb` completed 2048/2048 steps, reward −15.032, success 0 (honestly reported), `policy_weights.h` 18,751 B exported and compiled |

Total live-agent spend for the recorded runs: **≈ $0.147** (plus one discarded early iteration). Everything below is verified in the browser with screenshots.

---

## 2. Level 1 — Smart Plant Waterer (research + firmware + CAD + fluid/soil emulation)

Prompt used: upgrade the plant waterer for hand-off without adding components or rewiring power rails; use `research_web` for a resistive-soil-sensor limitation, slow sampling + hysteresis + max-runtime cutoff, use `mount_components_on_chassis` for a printable chassis, run all verifiers, and test `soil=0.1` (dry → pump ON) and `soil=0.9` (wet → pump OFF).

Evidence:
- `docs/agent-iot/screenshots/level1-before.png` — starter template.
- `docs/agent-iot/screenshots/level1-after.png` — Auto-Pilot applied, **0 Faults**, plan/verifiers visible, clean UI (no auth modal after fix).
- Live agent summary (first passing run, 24 turns / 35 tools / 352,878 tok / $0.0216): cited lastminuteengineers + Wikipedia on DC electrolysis/corrosion; changed firmware 250 ms → 2000 ms sampling, pump hysteresis (dry >500 start, wet <400 stop, 400–500 hold), 15 s max-runtime cutoff with 30 s cooldown; generated 214.6 × 142.4 × 3 mm watertight chassis (fits 220 mm bed), mounted all 7 components at z=3, added USB-B cutout; **dry soil reading 921 → PUMP ON (duty 1.0), wet soil reading 102 → PUMP OFF (duty 0)**, no brownout; MECH/CAD/ERC/COMPILE/SIM PASS.
- Final clean rerun after auth fix: all five gates PASS, 32 turns / 40 tools / 509,351 tok / $0.0403, Auto-Pilot applied, screenshot above.

Failures found and fixed while testing L1:
1. **Client action auth gate was too broad** — `set_sim_environment` triggered the “Verify your email to run RL actions” modal for guests. Fixed in `App.tsx`: only `submit_rl_job`, `stop_rl_job`, `load_onnx_policy` are email-gated; environment/screenshot actions run immediately.
2. **Headless `run_sim_rollout` ignored the physical environment** — agent set soil=0.1/0.9 but `analogRead(A0)` stayed 0. Root cause: `run_sim_rollout` only forwarded digital `inputs`; no environment mapping. Fixed:
   - `AvrSimulator.setEnvironmentValue()` in `packages/sim/src/runtime.ts` (soil moisture normalized 0=dry/1=wet with inverted AO voltage; analog sensors map to 0–5 V; digital sensors switch at 0.5 with active-low handling).
   - `run_simulation` in `packages/tool-registry/src/tools.ts` accepts `environment`; SDK `run_sim_rollout` merges `simConfig.environment` and forwards it; sim verifier applies environment too.
   - Browser `SimWorker` uses the same soil-moisture polarity.
3. **Template firmware had inverted soil polarity** — `plant_waterer.ino` treated low AO as dry (`moisture < 500`), contradicting the catalog/datasheet (“wetter soil → lower reading”). Fixed to `dry = moisture > 500` in `packages/projects/src/firmware.ts`; template/sim tests updated. This is exactly the “real electrical error instead of hiding it” case.
4. **Agent got stuck adding an IRF520 switch and hit 24 turns** — improved engineering-discipline prompt (prefer firmware-only mitigations, revert failing experiments, use `mount_components_on_chassis` instead of hand-moving), raised Auto-Pilot budget from 24 → 32 turns (`App.tsx`, `AgentRunner.ts`).

---

## 3. Level 2 — Obstacle-Avoiding Rover (real faults → fix → chassis/3D fit)

Evidence:
- `docs/agent-iot/screenshots/level2-before.png` — **3 Faults Detected** on the starter rover.
- `docs/agent-iot/screenshots/level2-after.png` — **0 Faults**, Auto-Pilot applied, all five verifiers PASS, compact rover with wheels/electronics arranged, chassis generated.
- Live run: 32 turns / 59 tools / 550,564 tok / $0.0436. Agent diagnosed the L298N 12 V input sitting on the Uno 5 V rail (1965 mA regulator overload, 2.5 V motor-stall sag), moved motor power to the 2S 18650 pack, tied common ground, moved the floating bulk capacitor to z=0, hardened firmware (PWM ramp, stall-current limiting), generated a watertight chassis and ran a motor-stall rollout.

Failures found and fixed while testing L2:
1. **VFS include header path loop-guard** — agent wrote `#include "firmware/uno/include/breadbox_pins.h"` / `"include/breadbox_pins.h"`; compile failed and the loop guard tripped after 3 identical failures. Fixed:
   - `packages/sim/src/compile.ts`: resolves headers from `firmware/<any>/include|src` even when `boardInstanceId` is absent, and rewrites VFS-style include prefixes to the flattened header name.
   - `run_simulation` now passes `boardInstanceId`/`vfs`/`framework` to `compileFirmware`.
   - `run_sim_rollout` failure text now includes real compiler diagnostics (file:line + message) so the agent fixes the reported line instead of guessing.
   - `sync_pins_header` description/prompt clarifies `#include "breadbox_pins.h"`.
   - Regression test: `packages/sim/src/sim.test.ts` (“resolves VFS include headers … even when boardInstanceId is omitted”).
2. Agent still hits the 32-turn cap on very long layout polishing, but Auto-Pilot had already applied a verifier-passing robot; this is noted as a remaining efficiency limitation (see §6).

---

## 4. Level 3 — ESP32 Greenhouse Node (connected IoT, honest limitations)

The ESP32 template was loaded through the app's JSON project importer (the Welcome page only surfaces 3 starter cards).

Evidence:
- `docs/agent-iot/screenshots/level3-before.png` / `level3-after.png` — Auto-Pilot applied, plan 6/6, `MECH PASS · CAD PASS · ERC PASS · COMPILE PASS · SIM SKIP`, **1 Warning**, toast “Simulated environment applied (1 sensor).”
- Live run: 32 turns / 51 tools / 507,913 tok / $0.0402.
- Agent researched a DHT22 limitation with URL, added `ldr-module` (`VCC→3V3`, `GND→GND`, `AO→GPIO34`), updated firmware to read/display light alongside temperature/humidity, generated a vented enclosure with sensor window and mounted all parts, compiled ESP32 firmware successfully.
- Real warning surfaced honestly: 5 V LDR module AO into 3.3 V-only GPIO34 (agent added a hand-off note recommending a divider).
- ESP32 Wi-Fi simulation is honestly reported: QEMU has no Wi-Fi radio (firmware crashes on the Wi-Fi stack), sim gate is `SKIP` and telemetry is null. The agent did not claim a pass.

No new code bug was required for L3 beyond the improvements listed in §5; the existing `research_web`, `set_sim_environment`, CAD and warning plumbing behaved correctly.

---

## 5. Level 3b — RL training handling (verified email → train → load policy → export MCU weights)

Evidence:
- `docs/agent-iot/screenshots/level3-rl-submit.png` — agent fixed rover faults and staged `submit_rl_job`; Auto-Pilot applied and the client launched the job.
- `docs/agent-iot/screenshots/level3-rl-complete.png` — RL Studio connected to backend VM, job completed, eval rollout shown.
- `docs/agent-iot/screenshots/level3-rl-policy.png` — agent exported `policy_weights.h` and loaded ONNX policy into sandbox (toast “Trained policy from job … loaded into the simulation sandbox”).
- Final verified run: job **`rl_c08745b9b1eb`** — `completed`, **2048/2048 steps**, `latest_reward = -15.032`, `success_rate = 0`; follow-up exported `firmware/board-1/include/policy_weights.h` (18,751 B), compile PASS (5,080 B, 15.7% flash), all verifiers PASS. Agent explicitly told the user the 2048-step policy has not learned obstacle avoidance yet and recommended a longer run.

Failures found and fixed while testing RL:
1. **`prompt_to_reward` 503** — the backend RL engine called Fireworks without disabling reasoning; the reasoning model spent the token budget on `reasoning_content` and returned empty/truncated JSON. Fixed in `backend/rl_engine/rl_engine/tasks.py`: `reasoning_effort: "none"`, `max_tokens: 900`, robust JSON extraction from fences/prose. Direct test now returns valid reward weights/goal/summary.
2. **Job step/total mismatch and null metrics** — a 512-step request ran one PPO rollout of 2048 steps and reported `2048/512`, with `latest_reward/success_rate = null` because eval rollout did not update job fields. Fixed:
   - `_default_hyperparams()` aligns `total_timesteps` to at least one rollout and clamps eval/checkpoint intervals.
   - `trainer.py` `evaluate()` updates `latest_reward`, `success_rate`, collision/brownout rates on the job.
   - Verified: new job reports **2048/2048**, reward **−15.032**, success **0**.
3. **Agent polled `get_rl_job_status` for a staged job and burned 20 turns** — `submit_rl_job` is a client action applied only after the run. Fixed tool descriptions + RL Trainer playbook (“stage once, do not poll in the same run”) and `AgentRunner.ts` now auto-applies verified clientActions in Auto-Pilot even when the document diff is empty.

---

## 6. Recursive improvements shipped (file map)

| Area | Change | Files |
|---|---|---|
| Internet research | New always-available `research_web` tool (DuckDuckGo search + safe page reader, SSRF/local-host guard, HTML→text, 6 KB excerpt) wired into prompts, skill scopes, hardware-architect/sim-debugger playbooks | `packages/breadbox-agent-sdk/src/tools.ts`, `skills.ts`, `skillRegistry.ts`, `AgentRunner.ts`, `__tests__/research-env.test.ts` |
| Physical environment emulation | `set_sim_environment` tool + clientAction; `SimEngineClient.applySensorValues/setSensorValue`; Arena panel “Physical environment” sliders; `SimWorker` polarity; headless `run_simulation` + sim verifier environment injection; `build.environment` persisted in ProjectDoc; soil polarity fixed in template firmware | `tools.ts`, `App.tsx`, `SimEngineClient.ts`, `SimWorker.ts`, `SimulateLayer.tsx`, `styles.css`, `packages/schema/src/project.ts`, `packages/sim/src/runtime.ts`, `packages/tool-registry/src/tools.ts`, `verifiers.ts`, `packages/projects/src/firmware.ts` |
| Real errors + compiler diagnostics | VFS header resolution + include normalization; diagnostics in `run_sim_rollout` errors; template soil polarity fix; warning preserved for 5 V→3.3 V GPIO | `packages/sim/src/compile.ts`, `tools.ts`, `firmware.ts`, `sim.test.ts` |
| CAD / 3D fit reliability | Prompt discipline: prefer `mount_components_on_chassis` / `auto_align_components`; avoid hand-moving parts; revert failed experiments; mount tool description updated | `AgentRunner.ts`, `skills.ts`, `tools.ts` |
| Auto-Pilot robustness | Max turns 24→32 for Auto-Pilot (server already clamped at 32); auto-apply verified clientActions without a doc diff | `apps/web/src/App.tsx`, `AgentRunner.ts` |
| Auth correctness | Only RL actions require verified email; `set_sim_environment`/`capture_screenshot` run for guests | `apps/web/src/App.tsx` |
| RL training handling | `reasoning_effort: none` + robust JSON parse for reward shaping; effective total_timesteps alignment; eval metrics written to job; staging guidance | `backend/rl_engine/rl_engine/tasks.py`, `main.py`, `trainer.py`, `tools.ts`, `skills.ts` |
| WIRE top/bottom graphics | 100 top + 100 bottom transparent WebPs, canonical port layouts, Top/Bottom HUD toggle + `B` shortcut, asset manifest + tests | `apps/web/src/wire2d/partPortLayouts.json`, `footprints.tsx`, `Wire2D.tsx`, `wire2d.css`, `apps/web/public/parts/{top,bottom}/`, `assets/part-graphics/`, `tests/e2e/wiring-graphics.spec.ts`, `apps/web/src/wire2d/partGraphics.test.ts` |

---

## 7. Final automated verification (run after all fixes)

- `npm run typecheck` — clean except the 2 pre-existing errors in untracked `packages/artifacts/src/artifacts.test.ts` (`WiringRow.connections`).
- `npm run typecheck:web` — clean.
- `npx vitest run packages/breadbox-agent-sdk backend/agent-runtime packages/cad packages/sim apps/api/src/voice.test.ts apps/web/src/wire2d` — **18 files / 107 tests passed** (includes new `research-env.test.ts`, soil environment test, VFS include test, wiring graphics tests).
- Playwright `tests/e2e/agent-sdk-visual.spec.ts` + `tests/e2e/sim-environment.spec.ts` + `tests/e2e/wiring-graphics.spec.ts` — **8/8 passed** (1.6 min) on `http://localhost:4311`.
- Browser environment smoke (temporary local browser script, not checked in): Physical environment panel visible; soil 10% → pump speed 1 / serial `PUMP ON`; soil 90% → pump speed 0 / serial `PUMP OFF`; 0 page errors. Screenshots `docs/agent-iot/screenshots/sim-env-dry.png`, `sim-env-wet.png`.
- RL: live job `rl_c08745b9b1eb` completed 2048/2048 (reward −15.032, success 0); `prompt_to_reward` direct test returns shaped weights/goal; follow-up exported 18,751 B `policy_weights.h`, compile PASS; backend `npm run rl:test` — **17 passed** (90 s).

---

## 8. Remaining gaps / next improvements

1. **ESP32 physical I/O emulation** — ESP32 compiles, but Wi-Fi QEMU has no radio and external GPIO/ADC sensors are not bridged; sim gate is honestly `SKIP`. A non-Wi-Fi ESP32 GPIO bridge or QEMU peripheral model is the next big capability.
2. **Turn budget on long layout tasks** — L1/L2/L3 final runs hit the 32-turn cap just after verifiers passed; Auto-Pilot still applied the verified result, but the agent sometimes stops before writing the final summary. Better one-shot layout tools / earlier final-verifier call would cut turns and tokens.
3. **RL policy quality for tiny jobs** — 2,048 steps is enough to prove the pipeline, not to learn obstacle avoidance (reward −15.03, success 0). The agent now reports this honestly; a 30k-step run is still needed for a usable controller.
4. **Wiring graphics source mix** — 42 images are Nano Banana via agy; 158 are Blender orthographic fallbacks because the 5-hour image quota was exhausted across the 6 eligible local profiles (the other 6 profiles were ineligible). Blender bottom faces are geometrically correct but plainer than Nano Banana undersides. Re-run the fallback parts through agy after quota reset using `assets/part-graphics/README.md`.
5. **Legacy stack** — `cloud/agent-service` remains for `npm run smoke` compatibility; the production path is the SDK runtime tested here.
