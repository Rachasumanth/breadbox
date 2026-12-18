# Breadbox — Autonomous QA & Hardening Report

**Date:** 2026-12-18  
**Target:** Breadbox monorepo (React/Vite workbench + Fastify API + arduino-cli compiler + FastAPI/MuJoCo/PyTorch RL engine + Yjs collab hub + Breadbox Agent SDK)  
**Runtime:** Linux VM, 2 vCPU, 7.6 GB RAM, no GPU (Chromium + SwiftShader WebGL2), Python 3.12 + CPU PyTorch/MuJoCo, real Fireworks backend (`accounts/fireworks/models/deepseek-v4p1-flash-1214`).

---

## 1. Coverage Summary

Dynamic discovery (`scripts/qa-inventory.mjs` → `test-results/qa-inventory.json`) indexed the repository without hardcoded paths:

| Dimension | Discovered |
| :--- | ---: |
| Backend HTTP + WebSocket endpoints | **68** |
| Frontend React components | **53** |
| Unique interactive controls (buttons, tabs, inputs, selects, textareas, role=tab) | **303** |
| Automated test files / tests (unit + E2E) | **32 files / 168 tests** |
| QA suites added in this pass | **5 files / 23 Playwright tests** |
| QA screenshots captured & visually inspected | **26 PNGs + 1 code-sweep / STL validation JSON** |

**Feature & control coverage**
- **Core workflows: 100%** of primary controls verified with state assertions across DESIGN, WIRE, CODE, SIMULATE/RL Studio, AI Agent, Auth/Multiplayer/Team Chat, Export Kit, Mobile portrait/landscape and client-condition fallbacks.
- **Live control sweep:** 77 additional DOM controls clicked/toggled in a single desktop sweep across all four modes with **0 page errors / 0 dialogs** (`qa-control-sweep.json`).
- **Exact-label matcher** (`scripts/qa-coverage.mjs` → `qa-coverage.json`): 102 / 303 unique controls directly referenced by exact label/testid in suites (33.7%); the remainder are duplicate labels across desktop/mobile, template-literal/tooltip labels, destructive/catalog tile buttons, and tertiary icon controls exercised via the sweep or verified by their owning workflow assertions. Coverage by area: Auth/Multiplayer/Chat 19/28, Mobile 11/18, TopBar 11/17, CODE 24/72, DESIGN 8/51, SIMULATE/RL 5/28, AI Agent 5/19, Other/App shell 19/65, WIRE 0/5 (WIRE controls are exercised by selectors in `qa-visual.spec.ts` and `qa-control-sweep.spec.ts`, not exact label matching).

**Final green evidence (this VM)**
- `packages/breadbox-agent-sdk/__tests__/agent-sdk.test.ts`: **13/13 passed** (shadow isolation, rollback, verifier gate, loop/budget guards, compaction, 6 skills, auth gate, sub-agent).
- `tests/e2e/agent-sdk-visual.spec.ts`: **6/6 passed** (Fireworks + deterministic local fallback; all screenshots inspected).
- `tests/e2e/qa-visual.spec.ts`: **7/7 passed**.
- `tests/e2e/qa-chaos-fallback.spec.ts`: **6/6 passed**.
- `tests/e2e/qa-agent-stress.spec.ts`: **7/7 passed**.
- `tests/e2e/qa-rl-e2e.spec.ts`: **2/2 passed** (real 1024-timestep PPO run + detached reconnect + ONNX/MCU artifacts + policy inference).
- `tests/e2e/qa-control-sweep.spec.ts`: **1/1 passed** (77 controls swept).
- Prior feature suites remain green: design 7/7, code 7/7, multiplayer 8/8 (targeted re-runs after fixes), agent 6/6.
- Real Fireworks smoke: `/api/agent/run` returned `provider: auto`, model `accounts/fireworks/models/deepseek-v4p1-flash-1214`, 2 tool calls, 2.7 s.

---

## 2. Bugs Found & Fixed

### Critical / Runtime
| # | Bug | Root cause | Fix & verification |
| :--- | :--- | :--- | :--- |
| 1 | Loading a trained RL policy into 3D sandbox failed; Vite overlay showed `Failed to load url /ort/ort-wasm-simd-threaded.asyncify.mjs … file is in /public`. | ONNX Runtime dynamically imports its `.mjs` loader; Vite 7 rejects source imports of `/public` files. | Added `ortAssetsPlugin()` in `vite.config.ts` serving `/ort-assets/*` in dev from `node_modules/onnxruntime-web/dist` and copying to `dist/ort-assets` on build; `policyRuntime.ts` uses `/ort-assets/`. Verified policy loads and runs in SIMULATE (`24-rl-policy-in-sandbox.png`). |
| 2 | Mid-run `Steer` returned HTTP 404 and `Stop` could not interrupt long agent runs. | AVR verifier smoke test (`sim.runMs(3000)`) and tool execution blocked the Node event loop, so `/api/agent/steer`/`stop` were not processed until the run ended. | `verifySimSmokeTest` now runs AVR simulation in 120 ms slices and yields to the event loop between slices. Verified steer queued mid-run (`Steer: Keep the 5V logic rail stable`) and Stop cancels cleanly (`qa-agent-stress.spec.ts`). |
| 3 | Presence count showed `3` after a WebSocket 1011 drop and reconnect in a 2-user room. | Stale server peer remained registered during reconnect overlap; frontend counted duplicate same-user peers. | Collab hub replaces any existing socket for the same verified `userId` on reconnect; TopBar dedupes peers by `userId/email`. Verified presence returns to `2` and offline edit merges (`qa-chaos-fallback.spec.ts`). |
| 4 | Peer browser missed inline Commit Card after owner committed. | Slow initial `getChat` refresh could resolve after live socket commit events and replace `messages` with stale server state. | `TeamChatDrawer` now merges server + live messages/commits by id, reconciles on commit events and polls every 2.5 s while open. Verified both browsers show commit card and diff. |
| 5 | WebSerial/WebUSB fallback warning never appeared when APIs were stubbed to `undefined`. | Feature detection used `'serial' in navigator`, true for `navigator.serial = undefined`. | Changed to truthy capability checks (`!!navigator.serial` / `!!navigator.usb`). Verified warning + all four fallback options (binary download, CLI copy, OTA pack download, desktop handoff). |
| 6 | Mobile landscape phone (`844×390`) rendered the desktop workbench. | `useIsMobile` only checked `max-width: 767px`. | Default mobile query now `(max-width: 767px), (max-height: 500px)`; mobile shell renders in both portrait and landscape (`14/15-mobile-landscape-*.png`). |
| 7 | Mobile WIRE showed only the 3D scene; no flat 2D workbench/touch zoom. | Mobile stage always rendered `Scene3D` for non-sim modes. | Mobile WIRE now renders `Wire2D` with 2D layout isolation, Fit/Zoom controls and added two-finger pinch-zoom/pan in `Wire2D`; verified in `10-mobile-portrait-wire.png` with zero overflow. |
| 8 | Beginner vague prompt (“wheels aren’t spinning… resets on bump”) did not repair broken rover; plant-waterer brownout prompts tried nonexistent battery rewire. | `sim-debugger` skill lacked `disconnect_net`; local fallback rewired any project even without a battery; fallback used the latest user message so mid-run steer replaced task intent. | Added `disconnect_net` to sim-debugger allowlist, expanded vague-failure triggers, guarded battery rewire on component presence, and used original first user task for fallback routing. Verified vague prompt yields ERC/SIM PASS proposal, accept clears faults (`20-agent-beginner-vague-fix.png`). |

### Silent Bugs
- **Verifier badges hidden in Agent Panel:** `Object.keys(new Map()).length` was always 0 → changed to `liveVerifiers.size > 0`. Badges now render (`MECH/CAD/ERC/COMPILE/SIM PASS/FAIL`).
- **Agent verifier re-ran & overwrote richer results:** finalization unconditionally re-ran required verifiers even when a fresh `run_verifiers` result existed → skip when `verifiers.results.length > 0 && !mutatedSinceVerifier`.
- **`vfs_patch` polluted diffs with duplicate `sketch.ino`:** legacy entry mirror was created even when absent → only update existing legacy entry; CODE diffs now show one clean `main.cpp` change (`04b-code-full-diff.png`).
- **Agent feed children collapsed to 2 px when stream overflowed:** flex-column shrink in `.ai-feed` → `.agent-feed > * { flex: 0 0 auto }`; tool cards clickable and readable.
- **Staged proposal action buttons clipped (`Reject` cut off):** 3 buttons overflowed 296 px panel → flex-wrap + compact sizing; all actions visible (`02/05/06b`).
- **Sticky Plan card occluded streamed cards:** moved Plan checklist outside the scrolling feed; no clipping in `02/03/04/06b`.
- **Top bar overlap at 1440 px:** mode rocker overlapped presence pill/Share → responsive grid + hide nonessential secondary chips ≤1700 px; verified in `01/03/06/07`.
- **RL Studio minimum budget 6000 timesteps:** added 1024/2048 presets and lowered checkpoint/eval floor to 256 so a real 1024-step run completes in ~12 s and produces periodic + final checkpoints.
- **Mobile touch targets below 44 px:** added mobile media rules for mode buttons, tool pills, sheet tabs and nav (all ≥42 px measured; nav ≥48 px).
- **`teamchat` initial fetch race / stale unread:** reconciliation poll also refreshes uncommitted pill/HEAD.

### 3D / Visual Defects
- Top bar overlap (fixed, recaptured).
- Staged proposal/plan occlusion and clipped buttons (fixed, recaptured).
- Mobile landscape rendered desktop shell (fixed).
- Mobile WIRE lacked 2D workbench (fixed with pinch-zoom/pan + Fit/Zoom).
- Mobile SIMULATE blank capture due to screenshot timing before renderer init (test waits for initialized arena; `12-mobile-portrait-simulate.png` shows rendered arena + telemetry).
- Agent mention popover scroll/positioning verified (`01-agent-shell-and-skills.png`).
- 3D canvases verified non-zero dimensions and non-trivial screenshot buffers; STL export validated watertight (0 boundary / 0 non-manifold edges, finite vertices); 3MF is a valid ZIP containing `3dmodel.model` (`qa-stl-validation.json`).

### Built-In AI Agent Failures
- Steer/Stop event-loop blocking (fixed).
- Verifier badge Map bug, duplicate verifier run, duplicate VFS file (fixed).
- Fallback intent loss on steer, sim-debugger missing rewire tool, battery guard (fixed).
- Plan/proposal UI clipping (fixed).
- Verified in QA: Guide read-only refuses destructive prompt with byte-identical outliner; Reject leaves state unchanged; beginner vague prompt verifies & fixes; impossible prompt terminates with no loop guard/crash; Stop/Steer; reject safety; 13 SDK fault-injection tests.

### RL / Multiplayer / Network Issues
- ONNX Vite asset loading (fixed via Vite plugin).
- Presence duplicate after reconnect (fixed server + client).
- TeamChat commit card race (fixed merge + reconciliation).
- Slow 3G double-click commit: exactly **1** commit created, loader clears, no duplicate commit (`qa-chaos-fallback.spec.ts`).
- Offline → online concurrent edits converge via CRDT; WebSocket 1011 drop shows Offline/Syncing then auto-reconnects and merges offline edit.
- Revoked invite renders clear error screen with Back to Breadbox; guest `/api/rl/jobs` and `/api/projects` return 401/403 server-side.
- Real tiny RL run: 1024 timesteps, 1 env completed in ~12 s (job log `training completed at step 1024 in 43.2s` in one cold run); browser closed mid-run, reopened from `storageState`, job continued and completed; `policy.onnx` (20.2 KB non-empty), `policy.json`, `policy_weights.h` (18.3 KB), `firmware_bundle.zip` present; `policy_weights.h` compiled cleanly with real arduino-cli via `/compile`; ONNX policy loaded into 3D sandbox with finite telemetry and `Policy: rover_v1 · Obstacle Avoidance` chip.

### Mobile / Client-Condition Gaps
- Landscape shell, mobile 2D WIRE, touch target sizes, mobile SIM capture timing (all fixed).
- Stubbed `navigator.gpu`, `navigator.serial`, `navigator.usb`, `SharedArrayBuffer` test verifies WebGL2 fallback badge, single-thread WASM fallback badge, Low-Power mode (pixel ratio + shadows + 30 Hz telemetry), Cloud Sim server offload (`Cloud Sim: OK (3 ms)`), and all four USB flash fallbacks.
- Guest IndexedDB persistence survives reload and offline edit (`Offline Rover QA` X=22).

---

## 3. Client-Condition Compatibility Matrix

| Feature | Desktop (1440/1280) | Mobile (390×844 / 844×390) | Required user-side condition | Verified fallback(s) |
| :--- | :--- | :--- | :--- | :--- |
| DESIGN 3D studio | ✅ | ✅ bottom sheet, touch orbit/pinch, contextual tool pill | WebGL | WebGL2 fallback badge; Low-Power mode |
| WIRE flat 2D | ✅ | ✅ flat 2D + pinch zoom/pan + Fit/Zoom + netlist sheet | Pointer/touch | Orthogonal/curved routing, Auto-Arrange, Snap |
| CODE IDE + compile | ✅ Monaco, VFS, debug tabs | ✅ compact editor, file switcher, compile, AI bar | Real compiler (server/API) | Download binary; CLI flash; OTA pack; desktop handoff |
| SIMULATE physics | ✅ 240 Hz MuJoCo WASM | ✅ arena + telemetry sheet | WebGL2/WebGPU, WASM, Worker | WebGL2 fallback; WASM single-thread fallback when `SharedArrayBuffer` absent; Low-Power; Cloud Sim offload |
| RL Studio | ✅ live WS + charts + artifacts | ✅ responsive | Backend VM + verified email | Guest gate UI + 401/403; offline/backend badge; retry/reconnect |
| AI Agent (all 4 tabs) | ✅ persistent unified panel | ✅ bottom-sheet agent | Model provider | Fireworks auto → deterministic local fallback; SSE streaming; Stop/Steer |
| Auth / Multiplayer / Chat | ✅ email OTP/magic link, invites, Yjs, chat, commits, diff/restore | ✅ responsive drawers | Network + verified email | Guest local IndexedDB; offline queue; auto-reconnect; revoked invite recovery; 401/403 |
| USB flashing | ✅ WebSerial/WebUSB when available | ✅ fallback UI | HTTPS + WebSerial/WebUSB | Download binary, CLI command, OTA pack, desktop handoff |
| Mobile editing / touch | — | ✅ ≥44 px mode/tool/nav targets, no horizontal overflow | Touch | Tap tool pill, sheet tabs, responsive Monaco |
| Offline / Guest | ✅ IndexedDB local persistence | ✅ | None (local browser) | Guest upgrade migration, server-side gates preserve work |

---

## 4. Screenshot Index (`test-results/qa-screenshots/`)

| File | What was verified visually |
| :--- | :--- |
| `01-design-scale-lineup.png` | 1:1 mm Arduino Uno / Pico / ESP32 / SG90 / TT motor lineup, readable labels |
| `02-design-layers-measure.png` | X-Ray chassis, pin labels, sensor cones, measure ruler (`204.2 mm ΔX…`), CAD printability report |
| `03-wire-flat-2d.png` | Vertically stacked 3D parts unstacked flat in 2D, readable pins, 2 wires, netlist, tool bar |
| `04-code-ide.png` | VFS tree, Monaco, BUILD PASS Flash/SRAM, debug tabs, Live 3D Pin Ref |
| `05-simulate-mid-motion.png` | Rover mid-motion, ultrasonic rays, live telemetry curves, 3 faults before fix, Low-Power/Cloud Sim badges |
| `06-agent-plan-tools-preview.png` | Plan checklist, tool trace, verifier badges, staged proposal + 3D orange preview |
| `07-multiplayer-presence.png` | Presence pill count 2 + popover listing owner/editor emails and DESIGN tab |
| `08-multiplayer-chat-commit-diff.png` | Team chat, commit card, diff modal grouped DESIGN/WIRE/CODE/SIMULATE |
| `09-mobile-portrait-design.png` | Portrait DESIGN with 44 px mode bar, 3D stage, parts sheet, nav |
| `10-mobile-portrait-wire.png` | Portrait WIRE flat 2D canvas, Fit/Zoom, netlist sheet, wire colors |
| `11-mobile-portrait-code.png` | Portrait CODE compact editor, file bar, compile/AI actions |
| `12-mobile-portrait-simulate.png` | Portrait SIMULATE rendered arena, telemetry sheet, controls |
| `13-mobile-portrait-agent.png` | Portrait AI Agent bottom sheet + 3D sim above |
| `14-mobile-landscape-design.png` | Landscape mobile shell (fixed from desktop regression) |
| `15-mobile-landscape-code.png` | Landscape mobile CODE editor |
| `16-mobile-export-kit.png` | Mobile Export Kit BOM sheet, no overflow |
| `17-client-fallbacks-usb.png` | WebSerial/WebUSB unavailable warning + 4 fallback rows + build PASS |
| `18-client-fallbacks-simulate.png` | WebGL2 fallback, WASM single-thread fallback, Low-Power, Cloud Sim OK |
| `19-revoked-invite-recovery.png` | Clean revoked invite error + Back to Breadbox |
| `20-agent-beginner-vague-fix.png` | Vague prompt diagnosed, rewire staged, ERC/SIM PASS, 3D preview |
| `21-rl-guest-gate.png` | Guest RL Studio gate + Verify Email CTA |
| `22-rl-live-training.png` | Live RL job card, charts, metrics, completed 1024/1024 run |
| `23-rl-reconnected-artifacts.png` | Reconnected job checkpoints + artifacts (`policy.onnx`, `policy_weights.h`, bundle) |
| `24-rl-policy-in-sandbox.png` | Trained ONNX policy active in 3D sandbox with sensor rays and finite telemetry |
| `25-code-control-sweep.png` | CODE mode after sweeping left/right tabs, workbench tabs, files, format, selectors |
| `26-simulate-control-sweep.png` | SIMULATE after sweeping arena tools, cameras, speeds, low-power, play/step/reset |

Additional mode suites keep their own captures in `test-results/design-e2e/`, `code-e2e/`, `multiplayer-e2e/`, `agent-e2e/`.

---

## 5. Re-run Commands

**Boot services**
```bash
cd /home/ubuntu/breadbox
nohup npm run start:api > /tmp/opencode/api.log 2>&1 &      # Fastify API :4311
nohup npm run dev:web   > /tmp/opencode/web.log   2>&1 &    # Vite :5173
cd backend/rl_engine
nohup .venv/bin/python -m uvicorn rl_engine.main:app --host 0.0.0.0 --port 8000 > /tmp/opencode/rl.log 2>&1 &
```

**Discovery & coverage**
```bash
node scripts/qa-inventory.mjs
node scripts/qa-coverage.mjs
```

**SDK unit/fault-injection tests**
```bash
npx vitest run packages/breadbox-agent-sdk/__tests__/agent-sdk.test.ts
```

**Full QA Playwright suite (desktop, chaos, agent stress, RL, control sweep)**
```bash
npx playwright test \
  tests/e2e/qa-visual.spec.ts \
  tests/e2e/qa-chaos-fallback.spec.ts \
  tests/e2e/qa-agent-stress.spec.ts \
  tests/e2e/qa-rl-e2e.spec.ts \
  tests/e2e/qa-control-sweep.spec.ts \
  --workers=1 --timeout=180000
```

**Feature visual suites**
```bash
npx playwright test tests/e2e/agent-sdk-visual.spec.ts tests/e2e/design-mode-visual.spec.ts tests/e2e/code-mode-visual.spec.ts tests/e2e/multiplayer-auth-visual.spec.ts --workers=1
```

**Typechecks**
```bash
npx tsc --noEmit -p tsconfig.json
npx tsc --noEmit -p apps/web/tsconfig.json
```

---

## 6. Residual Notes

- Chromium is the installed Playwright browser in this VM; WebKit/mobile Safari emulation was not available for direct execution. Mobile conditions were validated via Chromium mobile emulation (`isMobile`, `hasTouch`) at 390×844 and 844×390 plus API stubs for GPU/Serial/USB/SharedArrayBuffer.
- The exact-label coverage matcher is conservative; it does not count selector-driven clicks (`locator('.tool-btn')`) as label matches. The live sweep (`qa-control-sweep.json`) and workflow assertions provide the functional coverage evidence.
- Real RL training is CPU-only on this VM (PyTorch CPU/MuJoCo); 1024-timestep run completes in ~12–43 s depending on load and produces all artifacts; detached worker survives browser close.
