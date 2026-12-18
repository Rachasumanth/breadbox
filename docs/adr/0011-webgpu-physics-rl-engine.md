# ADR 0011: Real-time WebGPU physics sandbox + detached backend RL engine

- **Status:** Accepted (supersedes ADR 0010's "no WebGPU requirement"; extends ADR 0003)
- **Date:** 2026-12-18

## Context

`SIMULATE` was a static schematic viewer with manual sliders and synthetic waveforms. The
directive is a real-time 3D physics + electromechanical + RL engine: interactive WebGPU arena in
the browser, uninterrupted RL training on a headless backend VM, and sim-to-real export.

## Decisions

1. **Single source of truth: `@breadbox/digital-twin`.** A TS compiler turns `ProjectDoc + catalog`
   into a `DigitalTwinManifest` embedding canonical `mjcf` + `urdf` strings plus structured
   mechanical/sensor/electrical/arena data. The client worker and backend load the same `manifest.mjcf`
   verbatim. Electrical solver and raycast math are mirrored in Python and locked by shared parity
   fixtures (`packages/digital-twin/fixtures/parity/`).
2. **Client physics: MuJoCo WASM (`@mujoco/mujoco` 4.2.0), not Rapier3D.** It is the same engine and
   version as the backend (4.2.0), consumes the same MJCF, is single-threaded (no COOP/COEP headers),
   and ran 5,000 steps in ~57 ms in verification. Arena edits recompile MJCF via `buildMjcf()` and
   restore `qpos/qvel`.
3. **Rendering: Three.js `WebGPURenderer` (`three/webgpu`) with automatic WebGL2 fallback.**
   Batched sensor raycasting/depth uses a TSL compute shader on WebGPU with the analytic CPU
   raycast as fallback. The editor workbench (`Scene3D`) keeps its WebGL renderer.
4. **Closed loop in a Web Worker:** 240 Hz MuJoCo substeps / 60 Hz frames; AVR (`avr8js`) and RP2040
   (`rp2040js`) firmware runs in lockstep in the worker; ONNX Runtime Web (WebGPU → WASM) runs loaded
   RL policies. The telemetry drawer is a passive monitor fed by worker ring buffers.
5. **Electrical behaviour emerges from physics:** battery OCV(SoC) + Rint, regulator foldback,
   driver drop (L298N 2 V, TB6612 0.35 V), back-EMF from wheel angular velocity, stall current,
   bulk-cap smoothing. 5 V rail below 4.3 V triggers a real MCU reset and serial reboot line.
6. **Backend: FastAPI + SQLite (WAL) + detached OS-process worker** (not Celery/Redis — no broker
   dependency; the directive permits a multiprocessing worker backed by SQLite). SB3 PPO +
   Gymnasium env from the manifest, WebSocket stream of real metrics + rollout keyframes, artifacts
   `policy.onnx`, `policy.json`, int8 `policy_weights.h` + zero-dependency C runner, and a
   policy-driven `.ino` firmware bundle. Fastify proxies `/api/rl/*` (HTTP + WS) so prod stays
   same-origin.
7. **Sim-to-real export:** `Export Kit` bundles policy headers, integrated firmware sketch, BOM,
   wiring guide and STLs; the generated sketch is compiled with `arduino-cli` and C inference is
   numerically checked against ONNX.
