# Breadbox AI Agent — Prioritized Fix Plan

Source: silent-issues audit (agent SDK, runtime, tool registry, web integration, legacy service).
Legend: **P0** = breaks correctness/integrity/security of real agent runs · **P1** = reliability + parity blockers · **P2** = polish / Codex-Claude-Code parity.

## P0 — must fix first

| ID | Issue (audit ref) | Fix | Files |
|---|---|---|---|
| P0-1 | Compaction drops `tool` results while keeping `assistant.tool_calls` → provider 400 (3.2) | Compaction keeps complete turn groups (assistant + its tool results) and never orphans a `tool_call_id`; prune only inside kept groups. | `packages/breadbox-agent-sdk/src/ContextManager.ts` |
| P0-2 | Sub-agent edits bypass verifier gate & don't mark shadow dirty (2.4) | Only merge child shadow when `child.verifiers.pass` (or guide); set `mutatedSinceVerifier=true`; merge `cadSolids`/`rlJobs`; forward child assistant/verifier events. | `AgentRunner.ts` |
| P0-3 | `clientActions` never executed; RL export is a fake stub (2.1, 2.2) | Web executes `submit_rl_job`/`stop_rl_job`/`load_onnx_policy` on accept/auto-apply (verified-gated, with errors surfaced). `export_rl_mcu_weights` fetches the real artifact from the RL engine; honest error if unavailable. | `App.tsx`, `AgentPanel.tsx`, SDK `tools.ts`, runtime passes `rlApiBaseUrl` |
| P0-4 | Silent downgrade to local fake agent + wrong `proposal.model` (3.11) | Runtime marks fallback turns with a visible `guard` event + `providerUsed`/`modelUsed` from last response; `proposal.model` = actual response model; never claim Fireworks ran. | `backend/agent-runtime/src/index.ts`, `AgentRunner.ts` |
| P0-5 | Runtime security: unauth runs, `body.user` spoof, unbounded budgets, no session ownership (5) | Require session for `/api/agent/run`; ignore `body.user`; clamp `maxTurns<=32`, `maxTotalTokens<=300k`, `maxCostUsd<=5`, whitelist provider; bind run/session/steer/stop to owner user id; TTL cleanup of completed runs; per-user active run cap. | `backend/agent-runtime/src/index.ts` |
| P0-6 | Shadow history/rollback stores post-mutation state (3.6) | Snapshot pre-mutation state before executing mutating tools; `rollback` restores true previous state; remove redundant double clone. | `AgentRunner.ts`, `ShadowWorkspace.ts` |
| P0-7 | Stale always-on manifest; loaded skills never enter prompt (1.4, 1.5) | Rebuild manifest from `workspace.shadow` every turn; system prompt lists actual `ctx.skills` resolved to full skill objects (playbook + contract). | `AgentRunner.ts` |
| P0-8 | `configure_sim_arena` changes discarded on apply (2.3) | `applyProposalSnapshot` merges `proposal.shadow.simConfig` into the live doc (`build.arena`, `build.initialSoc`) and refreshes the sim engine. | `App.tsx` |
| P0-9 | 6000-char blind truncation breaks JSON (part specs/netlist/verifiers) + compile diagnostics point at `main.cpp` instead of VFS path (1.6, 1.7) | Valid-JSON-aware compaction (per-field truncation / budget, keep envelope parseable, larger cap); map `.ino` diagnostics back to the real VFS main path. | `AgentRunner.ts`, `packages/sim/src/compile.ts` |

## P1 — reliability & parity

| ID | Issue (audit ref) | Fix | Files |
|---|---|---|---|
| P1-1 | `tool_call` emitted after execution → no live progress (3.1) | Emit `tool_call` before handler; keep `tool_result` after. | `AgentRunner.ts` |
| P1-2 | Loop guard skips parallel batches; oscillation unused (3.3) | Record loop guard for parallel results too; trip on oscillation. | `AgentRunner.ts`, `Guards.ts` |
| P1-3 | Exhausted run reported `completed`; `>` budget check (3.4) | Correct `max_turns` stopReason when loop exits at limit; `>=` checks; keep guard message. | `AgentRunner.ts`, `Guards.ts` |
| P1-4 | Only 1 verifier retry; clarification runs full verifiers (3.5) | Allow up to 2 self-correction retries; re-run verifiers when dirty; clarification skips verifier gate. | `AgentRunner.ts` |
| P1-5 | No timeout when signal passed; spawnSync blocks API loop (3.7, 3.9) | Combine `AbortSignal.any([req.signal, timeout])`; run compile via async `spawn` (non-blocking) with timeout; tool timeout cancels cooperatively where possible. | `providers.ts`, `packages/sim/src/compile.ts` |
| P1-6 | Truncated `finish_reason: length` silent (3.8) | Raise per-turn `maxTokens` to 8192; surface `guard`/error when `finishReason==='length'`. | `AgentRunner.ts`, `providers.ts` |
| P1-7 | Cost budget dead when provider omits cost (3.10) | Estimate USD cost from token counts × model rate table (fallback) so `maxCostUsd` works. | `providers.ts` |
| P1-8 | `place_component` drops `id`; `connect_pins` drops `color` (2.5, 2.6) | Pass through `id`/`rotation`; persist wire color. | SDK `tools.ts`, `packages/tool-registry/src/tools.ts` |
| P1-9 | `library_install` is a no-op; compile ignores libraries (2.7) | Compile validates required libraries via `arduino-cli lib list` and emits `FW_LIBRARY_MISSING`; `library_install` returns honest status (no fake stub). | `packages/sim/src/compile.ts`, SDK `tools.ts` |
| P1-10 | `sync_pins_header` duplicate macros for repeated parts (2.9) | Disambiguate macro names with component id suffix when colliding; drift check still matches. | SDK `tools.ts` |
| P1-11 | Snapshot lacks telemetry, RL jobs, USB, cadSolids (1.1–1.3) | Client sends real `simConfig.telemetry` (latest sim state), `rlJobs` from RL studio, `cadSolids` summary. | `App.tsx`, `useRlStudio.ts` |
| P1-12 | No multi-turn continuity; sessions only localStorage (5) | Add `history` to `AgentRunOptions` + `/api/agent/run`; web keeps per-session conversation history and reuses sessionId on follow-up; "Resume" continues context; cap/trim persisted payloads. | `types.ts`, `AgentRunner.ts`, runtime, `App.tsx`, `agentApi.ts`, `agentTypes.ts` |
| P1-13 | Live verifier/diff/turn events not rendered; `agentLog` unused; duplicate menu items (5) | Render live verifier badges during run, diff summary + turn counter + agentLog; distinguish New Task vs Clear Context. | `AgentPanel.tsx` |
| P1-14 | No input/stall injection tool in SDK; non-AVR sim vacuous PASS (5) | `run_sim_rollout` accepts `inputs`/`stalls` and runs real `run_simulation` (AVR/RP2040/ESP32-QEMU); verifier marks skipped boards clearly and does not claim sim verified. | SDK `tools.ts`, `verifiers.ts` |
| P1-15 | `add_cad_cutout` recorded but ignored by CAD (2.8) | Pass `doc.build.cadCutouts` into CAD request/engine as subtracted boxes for plate/enclosure; include in diff/printability. | `packages/cad/src/*`, SDK `tools.ts` |

## P2 — Codex / Claude-Code parity

| ID | Issue | Fix | Files |
|---|---|---|---|
| P2-1 | No token streaming from model (non-streaming completions) | SSE streaming from Fireworks with `assistant_delta` events end-to-end (provider → SDK → runtime → web). | providers, AgentRunner, runtime, AgentPanel |
| P2-2 | Mechanical overlap ignores rotation; sim smoke only checks brownout | Rotation-aware OBB/AABB overlap (or rotated bbox); richer sim verifier checks (serial/finite/brownout + optional scenario). | `verifiers.ts` |
| P2-3 | Two divergent agent stacks; production Fireworks path untested | Add SDK integration test against a stub OpenAI-compatible HTTP server + `/api/agent/run` SSE test; mark legacy `/agent` deprecated. | tests, `server.ts` |
| P2-4 | Stale resumed proposals can apply onto changed doc; localStorage quota silent | Store base doc hash/rev per session; warn/disable stale accept or rebase; quota-safe trimming. | `App.tsx` |
| P2-5 | Default skill routing forces full contract on trivial prompts | Better default skill selection; allow lightweight Q&A without CAD+sim contract. | `skills.ts` |

## Execution waves (subagent ownership — disjoint files)

1. **Wave 1 (parallel)**
   - `sdk-core`: `packages/breadbox-agent-sdk/src/{AgentRunner,ContextManager,Guards,ShadowWorkspace,skills,verifiers,types}.ts` — P0-1,2,4(SDK side),6,7,9(SDK side), P1-1,2,3,4,6(SDK),12(SDK),14(verifier side), P2-5.
   - `sdk-tools-providers`: `packages/breadbox-agent-sdk/src/{tools,providers}.ts` — P0-3(export tool), P1-5(provider),7,8(SDK),9(SDK),10,14(tool),15(SDK), P2-1(provider).
   - `runtime`: `backend/agent-runtime/src/index.ts` — P0-4(runtime),5, P1-12(runtime), P2-1(runtime SSE), rlApiBaseUrl pass-through.
   - `compile-cad-registry`: `packages/sim/src/compile.ts`, `packages/cad/src/*`, `packages/tool-registry/src/tools.ts` — P0-9(compile), P1-5(compile async),8(registry color),9(compile libs),15(cad cutouts).
   - `web`: `apps/web/src/{App.tsx,agentApi.ts,agentTypes.ts,ui/AgentPanel.tsx,ui/sim/useRlStudio.ts}` — P0-3(web),8, P1-11,12(web),13, P2-1(web),4.
2. **Wave 2 (after merge)**: regression tests, full typecheck + unit + relevant e2e/local verification, fix cross-file seams, document results.

---

## Status — implemented & verified

All P0/P1 items and P2 items are implemented (see wave-1 ownership above). Extra seam fixes applied in wave 2:
- `packages/schema/src/project.ts`: added optional `build.arena` + `build.initialSoc` so agent arena/SoC changes survive `PUT /projects/:id` validation and reload.
- `apps/api/src/server.ts`: raised Fastify `bodyLimit` to 16 MB so large agent snapshots reach the runtime's 8 MB check; marked legacy `POST /agent` deprecated.
- `vitest.config.ts`: includes `backend/**/*.test.ts`.

### Verification evidence
- `npm run typecheck` — only the 2 pre-existing errors in untracked `packages/artifacts/src/artifacts.test.ts`.
- `npm run typecheck:web` — clean.
- `npx vitest run packages/breadbox-agent-sdk/__tests__/agent-sdk.test.ts packages/breadbox-agent-sdk/__tests__/agent-fixes.test.ts backend/agent-runtime/src/runtime.test.ts` — **26/26 passed** (13 existing + 9 new SDK regression + 4 runtime security).
- `npx vitest run packages/cad packages/sim` — CAD 12/12, sim 26/26 passed (from compile-cad subagent).
- Full `npm test`: 145 passed / 6 failed — all 6 failures pre-existing and unrelated (4× untracked `packages/artifacts` tests, MCP test expecting 15 tools while registry has 21, digital-twin parity fixture drift).
- `npm run build:web` — built cleanly; API restarted with new code.
- Live smoke (temporary local smoke script, not checked in, against `http://localhost:4311`):
  - unauthenticated `POST /api/agent/run` → `401 AUTH_REQUIRED`
  - guest local SSE run → `tool_call` before `tool_result`, question prompt routes `skills: []`, proposal `model: local-fallback`
  - cross-user `GET /api/agent/session/:id` → `403`, owner → `200`
  - **Fireworks streaming run** → 4 `assistant_delta` chunks `"pong"`, final assistant `"pong"`, proposal `model: deepseek-v4p1-flash-1214`, `provider: fireworks`, `stopReason: completed`, tokens 4820, `costUsd ≈ 0.00072`, no guards/errors.

### Remaining / follow-ups
- Legacy `cloud/agent-service` orchestrator kept for `npm run smoke` compatibility; new SDK path is covered by the stub-provider + live smoke above. Consider removing the legacy stack in a follow-up.
- P2-2 mechanical check now uses rotated OBB SAT; sim smoke verifier still checks brownout/finiteness + non-AVR skip labeling (deeper behavioral scenario assertions remain a future enhancement).
- Stale proposal guard blocks accept on changed doc; full 3-way rebase of resumed proposals is still limited to the collab-online path.

---

## Wave 3 — Agent UX & capability upgrades (6 tasks, 6 subagents)

1. **Resizable/draggable + simplified agent window** — floating drag/resize handles (right/bottom/corner), persisted layout (`breadbox-agent-panel-layout-v1`), double-click reset, mobile expandable sheet, compact toolbar/settings popover, collapsible plan, flattened/compacted widgets. Files: `apps/web/src/ui/agent/useAgentPanelLayout.ts`, `AgentPanel.tsx`, `agent-panel.css`, `styles.css`.
2. **Image & file attachments** — multimodal attachments end-to-end (`AgentAttachment` in SDK/web): picker, paste, drag-drop, downscaled images, text files; runtime validation (`INVALID_ATTACHMENTS`); OpenAI-compatible vision serialization (Fireworks `deepseek-v4p1-flash` supports image input), Anthropic/Gemini mapping. Live verified: red PNG attachment → assistant replied "Red".
3. **Token budget removed** — `BudgetGuard` never stops on token usage; runtime ignores `maxTotalTokens`; turns/cost guards + usage accounting intact.
4. **OpenCode-style commands + skills library** — `/help`, `/usage`, `/goal`, `/swarm`, `/skill`, `/skills`, `/compact`, `/clear`, `/new`, `/model` + `/` palette; bundled robotics SKILL.md library (esp-idf, mechanical-cad, pcb-design, power-electronics, ros2-integration, sensor-calibration), install-from-URL endpoint, runtime `/api/agent/skills/library|install`, dynamic skill registry, Skills Library modal.
5. **Custom CAD + IoT placement** — manifold-3d primitive/boolean builder (`kind: 'custom'`: box/cylinder/sphere/cone/torus, add/subtract/intersect, transforms, cutouts), `build_cad_model` + `mount_components_on_chassis` tools, `place_component` rotationDeg; web CAD outliner/ExportKit/Inspector + `/cad/generate` custom kind.
6. **Screenshots + universal voice** — `capture_screenshot` tool + `captureAgentScreenshot` for design/simulate canvases (preserveDrawingBuffer / SimRenderer.captureCanvas), auto visual-check clientAction with loop guard, camera button; voice chain Web Speech → MediaRecorder → `/api/agent/transcribe` (configurable backends) → in-browser Whisper (transformers.js CDN) fallback.

### Wave 3 verification evidence
- `npm run typecheck` — only 2 pre-existing untracked `packages/artifacts` errors; `npm run typecheck:web` clean.
- Unit: 65/65 passed (`packages/breadbox-agent-sdk` incl. attachments + skills-library + agent fixes, `backend/agent-runtime`, `packages/cad`, `apps/api/src/voice.test.ts`).
- Playwright e2e `tests/e2e/agent-sdk-visual.spec.ts` — **6/6 passed** (local server :4311).
- Browser UI smoke (temporary local Playwright script, not checked in): resize handles 3, drag-resize Δ +133×+53px persisted, `/` palette, `/help`, `/goal` chip, `/usage`, image attach chip, screenshot attach (`design-screenshot.jpg` 52KB), skills modal with pcb skill, voice button, 0 page errors.
- Live API smoke (temporary local API smoke script, not checked in): skills library 6 bundled / 12 total; invalid attachment 400; `/swarm` + `goal` → autopilot with goal/swarm prompt, no token-budget guard; custom CAD watertight 24×16×4 STL 18.5KB; transcribe invalid 400 / no-backend 503; Fireworks vision red image → "Red" (`deepseek-v4p1-flash-1214`).
- Integration fixes by manager: sanitize agent arena into canonical `ArenaSpec` before applying to sim engine (fixed crash after accepting sim-debugger proposal); mint fresh session id after sign-in while keeping history (fixed owner-bound session 403 after email verification); multiple custom CAD entries in `verifyCadPrintability`; edge-anchored resize for right/bottom-docked panel.

---

## Wave 4 — Recursive IoT hand-off testing + fixes (3 levels + RL)

Full evidence, prompts, metrics and screenshots: **`docs/agent-iot-test-report.md`**.

- **Internet research**: new `research_web` tool (DuckDuckGo search + safe public page reader with SSRF guard), always available, wired into skills/prompts and validated live (L1/L3 cited real datasheets/articles).
- **Physical environment emulation**: `set_sim_environment` tool + SIMULATE “Physical environment” sliders + `SimEngineClient`/`SimWorker` + headless `run_simulation` environment injection + sim verifier environment support + `build.environment` schema. Soil moisture polarity fixed end-to-end (catalog: wetter → lower AO; template firmware was inverted).
- **Real errors / compile diagnostics**: VFS include headers resolve from `firmware/<any>/include|src` even without `boardInstanceId`; VFS-style `#include` prefixes normalized; `run_sim_rollout` errors include compiler file:line diagnostics; loop-guard include-path failures fixed.
- **CAD / 3D fit discipline**: prompt + tool descriptions steer Auto-Pilot to `mount_components_on_chassis`/`auto_align_components` instead of hand-moving parts; revert experiments that fail ERC twice.
- **Auto-Pilot / auth**: Auto-Pilot budget 24→32 turns; verified `clientActions` auto-apply even without a document diff; only RL actions require verified email (environment/screenshot client actions no longer pop the auth modal).
- **RL handling**: `prompt_to_reward` disables reasoning (`reasoning_effort: none`) + robust JSON parsing; tiny jobs align `total_timesteps` to a full PPO rollout; eval rollout writes `latest_reward/success_rate` to the job; RL tool descriptions stop the agent polling for staged jobs.
- **WIRE top/bottom graphics**: 100 top + 100 bottom transparent WebPs (42 agy/Nano Banana, 158 Blender GLB orthographic fallback due to image quota), canonical port layout JSON shared by prompts and pin anchors, Top/Bottom toggle + `B` shortcut, `partGraphics.test.ts` + `wiring-graphics.spec.ts`.
- **Verification**: unit 107/107 passed (18 files incl. new research-env/sim/wire2d tests); Playwright `agent-sdk-visual` + `sim-environment` + `wiring-graphics` **8/8 passed**; live agent runs L1/L2/L3/RL all Auto-Pilot applied with real verifier results; RL job `rl_c08745b9b1eb` 2048/2048, reward −15.032, success 0, `policy_weights.h` 18,751 B compile PASS.

---

## Wave 5 — Unlimited agent runs (no token/turn/cost limits)

- **SDK (`packages/breadbox-agent-sdk/src/Guards.ts`, `AgentRunner.ts`)**: `BudgetGuard` defaults are now `Infinity` for `maxTurns`, `maxCostUsd` and `toolTimeoutMs` (token budget was already non-enforcing). Explicit finite limits passed by callers still work. `withTimeout` treats `Infinity`/`0` as no timeout but stays abortable. Sub-agent turn budget raised 4 → 32.
- **Loop guard is now advisory**: repeated identical failing calls emit a `guard:loop` warning and inject a "LOOP DETECTED — rethink" user message, then reset the detector; it no longer stops the run.
- **Agent runtime (`backend/agent-runtime/src/index.ts`)**: removed the 32-turn and $5 caps. `parseRunLimits()` treats omitted/null/0/negative as unlimited (`Infinity`); explicit caps are honored up to sanity ceilings (100,000 turns / $1,000).
- **Web (`apps/web/src/App.tsx`)**: the agent run request no longer sends `maxTurns` (was 32 Auto-Pilot / 16 otherwise).
- **Legacy (`cloud/agent-service`, `apps/api /agent`)**: defaults also unlimited for consistency.
- **Tests**: new SDK tests (unlimited BudgetGuard defaults, 41-turn run past old cap, `withTimeout` Infinity/abort) and runtime `parseRunLimits` test; loop-guard test updated to advisory semantics. Unit suite 111/111 passed; Playwright `agent-sdk-visual` 6/6 passed; live smoke confirmed request has no `maxTurns`/`maxCostUsd` and completes cleanly.
- **Still guarded (not run limits)**: user Stop/abort, per-response model `max_tokens` (API requirement), concurrent-run cap per user, request payload sanitization (history/attachments), and context compaction (keeps long runs working).
