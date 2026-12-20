# Breadbox RL Engine — detached training on a backend VM

FastAPI + SQLite + headless **MuJoCo 4.2** + **Gymnasium** + **Stable-Baselines3 PPO** service that trains
policies from the same compiled **Digital Twin Manifest** (`packages/digital-twin`) the browser sandbox uses.
Training runs in a detached OS process, so closing the browser tab or restarting the API does **not** stop it.
The browser reconnects over `WS /api/rl/jobs/{id}/stream` and loads the exported `policy.onnx` back into the
WebGPU/WebGL2 3D sandbox.

```
Browser (RL Studio)                 Fastify :4311                  FastAPI :8000                     detached worker
  POST /api/rl/jobs  ───────────▶  proxy /api/rl/*  ───────────▶  create job (SQLite)  ──spawn──▶  python -m rl_engine.worker
  WS /api/rl/jobs/:id/stream ◀───  WS proxy         ◀──────────  poll SQLite + rollout ◀──────  PPO + MuJoCo + electrical
  GET  /api/rl/jobs/:id/artifacts ◀──────────────────────────────  FileResponse        ◀──────  export.py (ONNX + C header + .ino)
```

## Quick start

```bash
cd backend/rl_engine
python3 -m venv --system-site-packages .venv        # reuse system mujoco / torch when present
.venv/bin/pip install -r requirements.txt           # (omit torch/mujoco if already installed system-wide)
.venv/bin/python -m uvicorn rl_engine.main:app --host 127.0.0.1 --port 8000
```

Then start (or restart) the Breadbox API (`npm run start:api`, port 4311) — it proxies `/api/rl/*` to
`RL_ENGINE_URL` (default `http://127.0.0.1:8000`) and reports `rlBackend` in `/health`. In the app:
**SIMULATE → RL Studio → Launch Detached Training**.

Environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `BREADBOX_RL_DATA` | `backend/rl_engine/data` | SQLite DB (`jobs.db`) + `jobs/<id>/` (checkpoints, artifacts, rollout, logs) |
| `RL_ENGINE_URL` (API side) | `http://127.0.0.1:8000` | Where Fastify proxies `/api/rl/*` |
| `RL_INTERNAL_TOKEN` | unset (loopback development only) | Shared secret required in `X-RL-Internal-Token` on every non-health HTTP route and WebSocket when configured |
| `RL_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated explicit browser origin allowlist; wildcard origins are rejected |
| `RL_MAX_WORKERS` | `2` | Global cap on queued/running detached workers (1–64); submissions/resumes over capacity return 429 |
| `RL_STOP_GRACE_SECONDS` | `10` | Graceful checkpoint window before a running worker process group receives SIGTERM/SIGKILL |
| `FIREWORKS_API_KEY` / `FIREWORKS_MODEL` | read from repo `.env` | prompt-to-reward (AI Co-Pilot); both must be explicitly configured, with no built-in model ID |
| `OMP_NUM_THREADS` / `MKL_NUM_THREADS` | `1` per worker | avoids CPU oversubscription |

The Fastify proxy must identify the authenticated user with `X-RL-Owner-ID` (1–128 letters, digits, or `_.:@-`).
Job lists and every job/artifact/rollout/stream/stop/resume/delete operation are scoped to that owner. For local
development without an owner header, jobs use the `local` tenant; existing SQLite rows are migrated to that tenant.
Cross-owner accesses intentionally return 404. `/health` remains public for service probes.

### Running on a dedicated Linux VM (systemd)

```ini
# /etc/systemd/system/breadbox-rl.service
[Unit]
Description=Breadbox RL Engine
After=network.target

[Service]
WorkingDirectory=/opt/breadbox/backend/rl_engine
Environment=BREADBOX_RL_DATA=/var/lib/breadbox-rl
Environment=RL_INTERNAL_TOKEN=replace-with-a-long-random-secret
Environment=FIREWORKS_API_KEY=...
Environment=FIREWORKS_MODEL=your-configured-model-id
ExecStart=/opt/breadbox/backend/rl_engine/.venv/bin/python -m uvicorn rl_engine.main:app --host 127.0.0.1 --port 8000
Restart=always

[Install]
WantedBy=multi-user.target
```

Each submitted job is spawned with `subprocess.Popen(..., start_new_session=True)` into its own process group, so
it survives API restarts and SSH/browser disconnects. `scripts/run_worker_daemon.sh` provides an optional
queue-polling worker (`python -m rl_engine.worker --daemon`) if you prefer a single long-lived worker service.

On a GPU VM install the matching CUDA build of PyTorch; the trainer currently uses `device="cpu"` for the small
MLP policy (MuJoCo stepping dominates runtime), and `/health` reports `cuda: true/false`.

## API

| Method | Path | Description |
|---|---|---|
| GET | `/health`, `/api/rl/health` | Service status, versions, device, active/queued jobs, task presets |
| GET | `/api/rl/tasks` | Task presets with default weights, goal and observation names |
| POST | `/api/rl/jobs` | Submit `{ manifest, task: { preset, weights?, goal?, prompt? }, hyperparams, name?, prompt? }` → `{ job_id, job }` |
| GET | `/api/rl/jobs` | Recent jobs (newest first) |
| GET | `/api/rl/jobs/{id}` | Job + metrics + checkpoints + artifacts + rollout meta + logs |
| POST | `/api/rl/jobs/{id}/stop` | Gracefully stop (checked in the PPO callback), saves checkpoint + artifacts → status `paused` |
| POST | `/api/rl/jobs/{id}/resume` | Resume a paused/failed job from its latest checkpoint |
| DELETE | `/api/rl/jobs/{id}` | Stop if needed, then delete the job, metrics, logs, checkpoints and artifact files |
| WS | `/api/rl/jobs/{id}/stream` | Live `status` (only on change), `metrics`, `logs`, `rollout`, `done` messages (auto-reconnect safe) |
| GET | `/api/rl/jobs/{id}/rollout` | Latest deterministic evaluation rollout (`qpos` keyframes + meta) |
| GET | `/api/rl/jobs/{id}/artifacts` | Artifact list with sizes and download URLs |
| GET | `/api/rl/jobs/{id}/artifacts/{name}` | Download `policy.onnx`, `policy.json`, `policy_weights.h`, `breadbox_policy.h`, `*.ino`, `firmware_bundle.zip` |
| POST | `/api/rl/reward-prompt` | `{ prompt, preset }` → Fireworks-shaped reward weights + goal + summary |

Job status: `queued → running → completed | paused | failed` (stopped jobs are `paused` and resumable).

Hyperparameters (`POST /api/rl/jobs` `hyperparams`): `total_timesteps` (default 20000), `n_envs` (default
`min(4, cpu_count)`), `learning_rate` (3e-4), `seed`, `n_steps` (256), `batch_size` (256), `n_epochs` (4),
`ent_coef`, `checkpoint_every` (`total/4`), `eval_every` (`total/6`), `log_interval`, `domain_randomization` (true),
`control_hz` (20).

## Task presets

| Preset | Goal | Obs (normalized like the browser worker) | Success | Terminates on |
|---|---|---|---|---|
| `obstacle_avoidance` | drive forward past 0.55 m while avoiding walls/obstacles | `ultrasonic, obstacle_left, obstacle_right, duty_l, duty_r, bias` | survive 400 steps & x ≥ 0.55 | collision / brownout / out of bounds |
| `waypoint_navigation` | reach goal `(1.35, 0.65)` around the wall/box | + `goal_x, goal_y, goal_dist, goal_angle, yaw_rate, wheel_l, wheel_r, battery_v` | within 0.30 m | collision / brownout / out of bounds |
| `wall_following_maze` | follow wall at ~25 cm to goal `(1.55, 0.65)` | same as waypoint | within 0.32 m | collision / brownout / out of bounds |
| `power_safe_driving` | smooth driving past 0.5 m without current spikes/brownout | `ultrasonic, obstacle_left, obstacle_right, battery_v, rail_v, soc, duty_l, duty_r, bias` | survive 400 steps & x ≥ 0.5 | brownout / out of bounds |

Reward weights (all overridable via `task.weights` or the AI prompt-to-reward flow): `progress`, `alive`, `goal`,
`collision`, `brownout`, `clearance`, `near_wall`, `heading`, `wall_follow`, `current_spike`, `current`, `smooth`,
`soc`, `success`.

## Environment & physics parity

`rl_engine/env.py` mirrors the client sandbox closed loop from the same manifest:

- **MuJoCo** loads `manifest["mjcf"]` verbatim; 240 Hz physics substeps / 20 Hz control (`frame_skip = 12`).
- **Sensors**: 9-ray ultrasonic cone (15° FOV, 30 ms latency queue, Gaussian noise), side rays at ±30°, IR line
  patches, wheel encoders (joint velocities), IMU (finite-difference proper acceleration).
- **Electrical**: `rl_engine/electrical.py` mirrors `packages/digital-twin/src/compiler/electrical-solver.ts`
  (battery OCV(SoC)+Rint, regulator foldback, L298N drop, back-EMF, stall current, brownout).  Brownout triggers a
  50 ms motor reset hold and ends the episode.
- **Domain randomization** each episode: mass ±10%, floor/obstacle friction ±25%, motor torque ±15%, ultrasonic
  noise ×[0.5, 2.0], starting SoC ∈ [0.5, 1.0] for `power_safe_driving`.
- **TS ↔ Python parity** is locked by `tests/test_parity.py` against
  `packages/digital-twin/fixtures/parity/*.json` (regenerate with `npm run twin:parity` after compiler changes).

## Artifacts (sim-to-real handoff)

| File | Purpose |
|---|---|
| `policy.onnx` | Deterministic actor `obs → act` (clamped to [-1, 1]), dynamic batch; loaded by **ONNX Runtime Web** (WebGPU → WASM fallback) in the sandbox worker |
| `policy.json` | Observation feature order/scales, action mapping (`differential_drive`, controlHz 20), hidden dims, task, trained steps |
| `policy_weights.h` | int8 symmetric per-layer quantized weights + float32 biases/scales, stored in `PROGMEM` on AVR (≈4.7 KB for 6→64→64→2) |
| `breadbox_policy.h` | Zero-dependency MLP inference runner (float activations, Padé tanh, clamp output) |
| `policy_<task>.ino` | Flash-ready Arduino sketch generated from the manifest pin map: reads HC-SR04, fills the observation vector, runs `bb_policy_forward`, drives the L298N (`BB_MAX_PWM` capped at 191 for `power_safe_driving`) |
| `firmware_bundle.zip` | `firmware/` (sketch + headers), `policy/` (onnx), `policy.json`, `README.txt` (wiring + BOM) |

The browser **Export Kit → RL Policy** tab compiles the generated sketch through the existing `arduino-cli` API,
downloads the `.hex`, and “Download Complete Kit” adds everything under `rl-policy/` alongside BOM, wiring guide,
STLs and STEP files.

## Tests

```bash
cd backend/rl_engine
.venv/bin/python -m pytest -q
```

- `test_parity.py` — TS ↔ Python solver/raycast parity fixtures
- `test_env.py` — env contract, determinism, domain randomization ranges, collision/goal/power-safe behaviour
- `test_train_export.py` — short real PPO run → ONNX loadable, quantized C inference matches ONNX (gcc), generated
  firmware compiles with `arduino-cli` for Uno, bundle contents
- `test_detached_jobs.py` — detached worker survives API restart, graceful stop → checkpoint → resume, validation
- `test_api_ws.py` — WebSocket live metrics/rollout stream, artifact downloads, health/tasks

## Honest limitations

- Short runs (6k–30k steps) are smoke/demo scale; convergence for waypoint/maze tasks needs 100k+ steps.
- The generated Arduino sketch uses a single forward HC-SR04 reading for all distance features and assumes 8.0 V
  battery / 5 V rail / no IMU or encoders; waypoint/wall-following policies rely on IMU/encoder features that are
  not present on the minimal firmware, so sim-to-real transfer is best for obstacle avoidance and power-safe tasks.
- The backend trainer uses CPU PPO (`device="cpu"`); MJX/JAX GPU training is not wired.
- WebGPU ONNX execution cannot be exercised in this repository's GPU-less headless Chrome; the browser falls back
  to ONNX Runtime Web's WASM provider and reports the provider in the UI.
