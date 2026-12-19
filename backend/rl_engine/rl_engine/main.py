"""Breadbox RL Engine — FastAPI service for detached, uninterrupted RL training."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from . import __version__
from .export import list_artifacts
from .schemas import JobSubmit, RewardPromptRequest
from .store import JobStore
from .stream import stream_job
from .tasks import TASK_PRESETS, make_task_config, prompt_to_reward

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def _default_hyperparams(body_hp: dict[str, Any]) -> dict[str, Any]:
    total = int(body_hp.get("total_timesteps", 20000))
    total = max(256, min(2_000_000, total))
    n_envs = max(1, min(16, int(body_hp.get("n_envs", min(8, os.cpu_count() or 1)))))
    n_steps = max(16, int(body_hp.get("n_steps", 256)))
    # PPO always collects at least one full rollout (n_steps × n_envs) per update; align the
    # effective budget so a tiny requested job reports honest total_steps/step values.
    min_rollout = n_steps * n_envs
    if total < min_rollout:
        total = min_rollout
    total = max(min_rollout, (total // min_rollout) * min_rollout)
    eval_every = int(body_hp.get("eval_every", max(256, total // 6)))
    checkpoint_every = int(body_hp.get("checkpoint_every", max(512, total // 4)))
    hp: dict[str, Any] = {
        "total_timesteps": total,
        "n_envs": n_envs,
        "learning_rate": float(body_hp.get("learning_rate", 5e-4)),
        "seed": int(body_hp.get("seed", 0)),
        "n_steps": n_steps,
        "batch_size": int(body_hp.get("batch_size", 256)),
        "n_epochs": int(body_hp.get("n_epochs", 4)),
        "ent_coef": float(body_hp.get("ent_coef", 0.003)),
        "checkpoint_every": min(total, max(64, checkpoint_every)),
        "eval_every": min(total, max(64, eval_every)),
        "log_interval": int(body_hp.get("log_interval", max(256, min(2048, n_envs * 128)))),
        "domain_randomization": bool(body_hp.get("domain_randomization", True)),
        "control_hz": int(body_hp.get("control_hz", 20)),
    }
    return hp


def _validate_manifest(manifest: Any) -> None:
    if not isinstance(manifest, dict):
        raise HTTPException(status_code=422, detail="manifest must be an object")
    if not isinstance(manifest.get("mjcf"), str) or "<mujoco" not in manifest["mjcf"]:
        raise HTTPException(status_code=422, detail="manifest.mjcf is missing or invalid")
    robot = manifest.get("robot") or {}
    if not robot.get("mobile") or not robot.get("motors"):
        raise HTTPException(status_code=422, detail="RL training requires a mobile robot with driven wheel motors")
    if not isinstance(manifest.get("electrical"), dict) or not isinstance(manifest.get("arena"), dict):
        raise HTTPException(status_code=422, detail="manifest.electrical and manifest.arena are required")


def _public_job(job: dict[str, Any]) -> dict[str, Any]:
    d = dict(job)
    manifest = d.pop("manifest", None)
    d["manifest_name"] = (manifest or {}).get("meta", {}).get("name") if isinstance(manifest, dict) else None
    d["has_manifest"] = manifest is not None
    return d


def create_app(data_dir: str | None = None) -> FastAPI:
    app = FastAPI(title="Breadbox RL Engine", version=__version__)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    store = JobStore(data_dir)
    app.state.store = store

    def spawn_worker(job_id: str, resume: bool = False) -> int:
        env = os.environ.copy()
        env["PYTHONPATH"] = BACKEND_DIR + os.pathsep + env.get("PYTHONPATH", "")
        env.setdefault("OMP_NUM_THREADS", "1")
        env.setdefault("MKL_NUM_THREADS", "1")
        log_path = store.log_path(job_id)
        logf = open(log_path, "ab")
        cmd = [sys.executable, "-m", "rl_engine.worker", "--job-id", job_id, "--data-dir", str(store.data_dir)]
        if resume:
            cmd.append("--resume")
        proc = subprocess.Popen(
            cmd,
            cwd=BACKEND_DIR,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=logf,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        logf.close()
        store.update_job(job_id, worker_pid=proc.pid)
        return proc.pid

    app.state.spawn_worker = spawn_worker

    # ── health / meta ────────────────────────────────────────────────────────

    def _health() -> dict[str, Any]:
        try:
            import mujoco  # noqa: F401
            import torch
            import stable_baselines3  # noqa: F401
            import onnxruntime  # noqa: F401
            versions = {
                "mujoco": mujoco.__version__,
                "torch": torch.__version__,
                "stable_baselines3": stable_baselines3.__version__,
                "onnxruntime": onnxruntime.__version__,
            }
            cuda = bool(torch.cuda.is_available())
        except Exception as e:  # noqa: BLE001
            versions = {"error": str(e)}
            cuda = False
        jobs = store.list_jobs(200)
        return {
            "ok": True,
            "service": "breadbox-rl-engine",
            "version": __version__,
            "device": "cuda" if cuda else "cpu",
            "cuda": cuda,
            "cpu_count": os.cpu_count(),
            "versions": versions,
            "active_jobs": sum(1 for j in jobs if j["status"] == "running"),
            "queued_jobs": sum(1 for j in jobs if j["status"] == "queued"),
            "data_dir": str(store.data_dir),
            "tasks": [{"id": t["id"], "name": t["name"], "description": t["description"]} for t in TASK_PRESETS.values()],
        }

    app.get("/health")(_health)
    app.get("/api/rl/health")(_health)

    @app.get("/api/rl/tasks")
    def list_tasks() -> dict[str, Any]:
        return {"tasks": [{"id": t["id"], "name": t["name"], "description": t["description"], "goal": t["goal"], "weights": t["weights"], "obs": t["obs"]} for t in TASK_PRESETS.values()]}

    # ── jobs ─────────────────────────────────────────────────────────────────

    @app.post("/api/rl/jobs", status_code=201)
    def submit_job(body: JobSubmit) -> dict[str, Any]:
        _validate_manifest(body.manifest)
        task_in = body.task or {}
        preset = str(task_in.get("preset") or task_in.get("task") or "obstacle_avoidance")
        if preset not in TASK_PRESETS:
            raise HTTPException(status_code=422, detail=f"Unknown task preset '{preset}'")
        overrides: dict[str, Any] = {}
        if isinstance(task_in.get("weights"), dict):
            overrides["weights"] = task_in["weights"]
        if isinstance(task_in.get("goal"), (list, tuple)) and len(task_in["goal"]) == 2:
            overrides["goal"] = [float(task_in["goal"][0]), float(task_in["goal"][1])]
        if task_in.get("max_steps"):
            overrides["max_steps"] = int(task_in["max_steps"])
        summary = None
        prompt = body.prompt or task_in.get("prompt")
        if prompt and not overrides.get("weights"):
            try:
                shaped = prompt_to_reward(str(prompt), preset)
                overrides["weights"] = shaped["weights"]
                overrides["goal"] = shaped["goal"]
                summary = shaped.get("summary")
            except Exception as e:  # noqa: BLE001
                raise HTTPException(status_code=503, detail=str(e))
        try:
            cfg = make_task_config(preset, overrides)
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e))
        if summary:
            cfg["prompt_summary"] = summary
        hp = _default_hyperparams(body.hyperparams or {})
        name = (body.name or f"{cfg['name']} · {time.strftime('%H:%M')}").strip()[:120]
        job = store.create_job(name, cfg, hp, body.manifest, prompt=str(prompt) if prompt else None)
        pid = spawn_worker(job["id"])
        store.add_log(job["id"], f"job submitted; detached worker pid {pid}")
        job = store.get_job(job["id"])
        return {"job_id": job["id"], "job": _public_job(job)}  # type: ignore[index]

    @app.get("/api/rl/jobs")
    def jobs(limit: int = 50) -> dict[str, Any]:
        return {"jobs": [_public_job(j) for j in store.list_jobs(max(1, min(200, limit)))]}

    @app.get("/api/rl/jobs/{job_id}")
    def get_job(job_id: str) -> dict[str, Any]:
        job = store.get_job(job_id, include_manifest=False)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        metrics = store.get_metrics(job_id, after_id=0, limit=5000)
        rollout_meta = None
        rp = store.rollout_path(job_id)
        if rp.exists():
            try:
                rollout_meta = json.loads(rp.read_text(encoding="utf-8")).get("meta")
            except Exception:  # noqa: BLE001
                rollout_meta = None
        return {
            "job": _public_job(job),
            "metrics": metrics,
            "checkpoints": store.get_checkpoints(job_id),
            "artifacts": list_artifacts(str(store.artifacts_dir(job_id))),
            "rollout_meta": rollout_meta,
            "logs": store.get_logs(job_id, after_id=0, limit=100),
        }

    @app.post("/api/rl/jobs/{job_id}/stop")
    def stop_job(job_id: str) -> dict[str, Any]:
        job = store.request_stop(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        return {"ok": True, "job": _public_job(job)}

    @app.post("/api/rl/jobs/{job_id}/resume")
    def resume_job(job_id: str) -> dict[str, Any]:
        job = store.get_job(job_id, include_manifest=False)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if job["status"] not in ("paused", "failed"):
            raise HTTPException(status_code=409, detail=f"Job is {job['status']}; only paused/failed jobs can be resumed")
        store.reset_stop(job_id)
        store.update_job(job_id, status="queued", error=None, finished_at=None)
        pid = spawn_worker(job_id, resume=True)
        store.add_log(job_id, f"resume requested; detached worker pid {pid}")
        return {"ok": True, "job": _public_job(store.get_job(job_id, include_manifest=False))}  # type: ignore[arg-type]

    @app.get("/api/rl/jobs/{job_id}/rollout")
    def get_rollout(job_id: str) -> dict[str, Any]:
        job = store.get_job(job_id, include_manifest=False)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        rp = store.rollout_path(job_id)
        if not rp.exists():
            raise HTTPException(status_code=404, detail="No rollout yet")
        return json.loads(rp.read_text(encoding="utf-8"))

    # ── artifacts ────────────────────────────────────────────────────────────

    @app.get("/api/rl/jobs/{job_id}/artifacts")
    def artifacts(job_id: str) -> dict[str, Any]:
        job = store.get_job(job_id, include_manifest=False)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        items = list_artifacts(str(store.artifacts_dir(job_id)))
        for it in items:
            it["url"] = f"/api/rl/jobs/{job_id}/artifacts/{it['name']}"
        return {"job_id": job_id, "artifacts": items}

    @app.get("/api/rl/jobs/{job_id}/artifacts/{name}")
    def download_artifact(job_id: str, name: str) -> FileResponse:
        job = store.get_job(job_id, include_manifest=False)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        safe = os.path.basename(name)
        if safe != name or not safe:
            raise HTTPException(status_code=400, detail="Invalid artifact name")
        path = store.artifacts_dir(job_id) / safe
        if not path.exists() or not path.is_file():
            raise HTTPException(status_code=404, detail="Artifact not found")
        media = "application/octet-stream"
        if safe.endswith(".json"):
            media = "application/json"
        elif safe.endswith(".zip"):
            media = "application/zip"
        elif safe.endswith(".txt"):
            media = "text/plain; charset=utf-8"
        elif safe.endswith((".h", ".ino")):
            media = "text/plain; charset=utf-8"
        elif safe.endswith(".onnx"):
            media = "application/octet-stream"
        return FileResponse(str(path), media_type=media, filename=safe)

    # ── prompt-to-reward ─────────────────────────────────────────────────────

    @app.post("/api/rl/reward-prompt")
    def reward_prompt(body: RewardPromptRequest) -> dict[str, Any]:
        try:
            return prompt_to_reward(body.prompt, body.preset)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status_code=503, detail=str(e))

    # ── WebSocket stream ─────────────────────────────────────────────────────

    @app.websocket("/api/rl/jobs/{job_id}/stream")
    async def job_stream(websocket: WebSocket, job_id: str) -> None:
        await stream_job(websocket, job_id, store)

    return app


app = create_app()
