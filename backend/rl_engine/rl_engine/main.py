"""Breadbox RL Engine — FastAPI service for detached, uninterrupted RL training."""
from __future__ import annotations

import hmac
import json
import math
import os
import re
import shutil
import signal
import subprocess
import sys
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Mapping

from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from . import __version__
from .export import list_artifacts
from .safejson import finite_or_none, sanitize_json
from .schemas import JobSubmit, RewardPromptRequest
from .store import DEFAULT_OWNER_ID, JobStateError, JobStore, WorkerCapacityError
from .stream import stream_job
from .tasks import TASK_PRESETS, make_task_config, prompt_to_reward

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
INTERNAL_TOKEN_HEADER = "x-rl-internal-token"
OWNER_ID_HEADER = "x-rl-owner-id"
DEFAULT_CORS_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")
_OWNER_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:@-]{0,127}")


def _safe_float(value: Any, default: float, lo: float, hi: float) -> float:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return max(lo, min(hi, f))


def _safe_int(value: Any, default: int, lo: int, hi: int) -> int:
    try:
        i = int(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return max(lo, min(hi, i))


def _default_hyperparams(body_hp: dict[str, Any]) -> dict[str, Any]:
    total = _safe_int(body_hp.get("total_timesteps", 20000), 20000, 256, 2_000_000)
    n_envs = _safe_int(body_hp.get("n_envs", min(8, os.cpu_count() or 1)), 1, 1, 16)
    n_steps = _safe_int(body_hp.get("n_steps", 256), 256, 16, 4096)
    # PPO always collects at least one full rollout (n_steps × n_envs) per update; align the
    # effective budget so a tiny requested job reports honest total_steps/step values.
    min_rollout = n_steps * n_envs
    if total < min_rollout:
        total = min_rollout
    total = max(min_rollout, (total // min_rollout) * min_rollout)
    # SB3 asserts batch_size > 1 and splits each rollout into minibatches; snap to a divisor
    # of n_steps × n_envs so the final minibatch is never truncated (and tiny values work).
    batch_size = _safe_int(body_hp.get("batch_size", 256), 256, 2, min_rollout)
    if min_rollout % batch_size != 0:
        for cand in range(batch_size, 1, -1):
            if min_rollout % cand == 0:
                batch_size = cand
                break
    eval_every = _safe_int(body_hp.get("eval_every", max(256, total // 6)), max(256, total // 6), 64, total)
    checkpoint_every = _safe_int(body_hp.get("checkpoint_every", max(512, total // 4)), max(512, total // 4), 64, total)
    log_interval = _safe_int(body_hp.get("log_interval", max(256, min(2048, n_envs * 128))), max(256, min(2048, n_envs * 128)), 16, total)
    hp: dict[str, Any] = {
        "total_timesteps": total,
        "n_envs": n_envs,
        "learning_rate": _safe_float(body_hp.get("learning_rate", 5e-4), 5e-4, 1e-6, 1.0),
        "seed": _safe_int(body_hp.get("seed", 0), 0, 0, 2**31 - 1),
        "n_steps": n_steps,
        "batch_size": batch_size,
        "n_epochs": _safe_int(body_hp.get("n_epochs", 4), 4, 1, 64),
        "ent_coef": _safe_float(body_hp.get("ent_coef", 0.003), 0.003, 0.0, 1.0),
        "checkpoint_every": min(total, max(64, checkpoint_every)),
        "eval_every": min(total, max(64, eval_every)),
        "log_interval": log_interval,
        "domain_randomization": bool(body_hp.get("domain_randomization", True)),
        "control_hz": _safe_int(body_hp.get("control_hz", 20), 20, 1, 200),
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
    d.pop("owner_id", None)
    manifest = d.pop("manifest", None)
    d["manifest_name"] = (manifest or {}).get("meta", {}).get("name") if isinstance(manifest, dict) else None
    d["has_manifest"] = manifest is not None
    return d


def _cors_origins() -> list[str]:
    raw = os.environ.get("RL_CORS_ORIGINS", os.environ.get("RL_ALLOWED_ORIGINS"))
    if raw is None:
        return list(DEFAULT_CORS_ORIGINS)
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    if "*" in origins:
        raise ValueError("RL_CORS_ORIGINS must be an explicit origin allowlist; '*' is not allowed")
    return origins


def _max_workers() -> int:
    try:
        value = int(os.environ.get("RL_MAX_WORKERS", "2"))
    except ValueError as e:
        raise ValueError("RL_MAX_WORKERS must be an integer") from e
    if not 1 <= value <= 64:
        raise ValueError("RL_MAX_WORKERS must be between 1 and 64")
    return value


def _stop_grace_seconds() -> float:
    try:
        value = float(os.environ.get("RL_STOP_GRACE_SECONDS", "10"))
    except ValueError as e:
        raise ValueError("RL_STOP_GRACE_SECONDS must be numeric") from e
    return max(0.0, min(60.0, value))


def _owner_from_headers(headers: Mapping[str, str], internal_token: str | None) -> str:
    """Authenticate the internal caller and return its validated tenant ID.

    Loopback-only development remains frictionless when RL_INTERNAL_TOKEN is unset. Once
    configured, every non-health HTTP route and WebSocket must present the shared secret.
    """
    if internal_token:
        supplied = headers.get(INTERNAL_TOKEN_HEADER) or headers.get("x-internal-token")
        if not supplied or not hmac.compare_digest(supplied.encode("utf-8"), internal_token.encode("utf-8")):
            raise HTTPException(status_code=401, detail="Valid RL internal token required")
    owner = headers.get(OWNER_ID_HEADER) or headers.get("x-owner-id") or DEFAULT_OWNER_ID
    owner = owner.strip()
    if not _OWNER_RE.fullmatch(owner):
        raise HTTPException(status_code=400, detail=f"{OWNER_ID_HEADER} must be 1-128 safe characters")
    return owner


def _pid_alive(pid: int | None) -> bool:
    if not pid or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    # kill(pid, 0) also succeeds for an unreaped zombie. Treat it as exited so a
    # stopped/completed worker never consumes capacity or blocks process cleanup.
    try:
        stat = Path(f"/proc/{pid}/stat").read_text(encoding="utf-8")
        if stat.rsplit(")", 1)[-1].strip().split()[0] == "Z":
            return False
    except (OSError, IndexError):
        pass
    return True


def _read_rollout(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as e:
        raise HTTPException(status_code=422, detail="Rollout is unavailable: corrupt or incomplete JSON") from e
    if not isinstance(value, dict):
        raise HTTPException(status_code=422, detail="Rollout is unavailable: expected a JSON object")
    return sanitize_json(value)


def create_app(data_dir: str | None = None) -> FastAPI:
    store = JobStore(data_dir)
    internal_token = os.environ.get("RL_INTERNAL_TOKEN") or None
    max_workers = _max_workers()
    stop_grace_seconds = _stop_grace_seconds()
    worker_processes: dict[int, subprocess.Popen[bytes]] = {}
    # A freshly queued row has no live pid until spawn_worker/resume has finished; give it a
    # grace window so a concurrent reaper can never fail a job that is about to start.
    stale_grace_seconds = _safe_float(os.environ.get("RL_STALE_GRACE_SECONDS", "5"), 5.0, 0.0, 300.0)

    def reap_finished_workers() -> None:
        """Poll finished Popen handles so completed workers are reaped instead of lingering as zombies."""
        for pid, proc in list(worker_processes.items()):
            try:
                if proc.poll() is not None:
                    worker_processes.pop(pid, None)
            except Exception:  # noqa: BLE001
                worker_processes.pop(pid, None)

    def reap_stale_workers() -> None:
        """Fail orphaned active rows without disturbing live detached workers."""
        reap_finished_workers()
        now = time.time()
        for job in store.list_active_jobs(1000):
            pid = job.get("worker_pid")
            if _pid_alive(pid):
                continue
            if job["status"] == "queued" and (now - float(job.get("updated_at") or 0.0)) < stale_grace_seconds:
                continue
            message = "Detached worker is no longer running; job can be resumed"
            if store.update_job_if_active(
                job["id"], status="failed", error=message, finished_at=now, worker_pid=None, stop_requested=False
            ):
                store.add_log(job["id"], f"reaper: {message}")

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        reap_stale_workers()
        try:
            yield
        finally:
            # Workers deliberately outlive the API; only the API's SQLite handle closes.
            store.close()

    app = FastAPI(title="Breadbox RL Engine", version=__version__, lifespan=lifespan)
    origins = _cors_origins()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-RL-Internal-Token", "X-RL-Owner-ID"],
    )
    app.state.store = store
    app.state.max_workers = max_workers
    app.state.worker_processes = worker_processes
    app.state.reap_stale_workers = reap_stale_workers

    def spawn_worker(job_id: str, resume: bool = False) -> int:
        reap_finished_workers()
        env = os.environ.copy()
        env["PYTHONPATH"] = BACKEND_DIR + os.pathsep + env.get("PYTHONPATH", "")
        env.setdefault("OMP_NUM_THREADS", "1")
        env.setdefault("MKL_NUM_THREADS", "1")
        log_path = store.log_path(job_id)
        cmd = [sys.executable, "-m", "rl_engine.worker", "--job-id", job_id, "--data-dir", str(store.data_dir)]
        if resume:
            cmd.append("--resume")
        # The parent must close its copy even when Popen raises; the child inherits
        # only its own stdout/stderr descriptor.
        with open(log_path, "ab") as logf:
            proc = subprocess.Popen(
                cmd,
                cwd=BACKEND_DIR,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=logf,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        worker_processes[proc.pid] = proc
        store.update_job(job_id, worker_pid=proc.pid)
        return proc.pid

    app.state.spawn_worker = spawn_worker

    def owner_for(request: Request) -> str:
        return _owner_from_headers(request.headers, internal_token)

    def owned_job(job_id: str, owner_id: str, include_manifest: bool = False) -> dict[str, Any]:
        job = store.get_job(job_id, include_manifest=include_manifest, owner_id=owner_id)
        if not job:
            # Deliberately use 404 for another tenant's IDs to avoid existence leaks.
            raise HTTPException(status_code=404, detail="Job not found")
        return job

    def wait_for_worker(pid: int, timeout: float) -> bool:
        proc = worker_processes.get(pid)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if proc is not None:
                if proc.poll() is not None:
                    return True
            elif not _pid_alive(pid):
                return True
            time.sleep(0.05)
        if proc is not None:
            return proc.poll() is not None
        return not _pid_alive(pid)

    def signal_worker(pid: int, sig: int) -> None:
        try:
            # Workers are spawned with start_new_session=True, so their PID is also
            # the process-group ID and MuJoCo/vector-env children receive the signal.
            os.killpg(pid, sig)
        except ProcessLookupError:
            return
        except (AttributeError, PermissionError):
            try:
                os.kill(pid, sig)
            except (ProcessLookupError, PermissionError):
                return

    def stop_worker_process(job_id: str, pid: int | None) -> None:
        if not _pid_alive(pid):
            if pid is not None:
                worker_processes.pop(pid, None)
            # The worker may have crashed (or been SIGKILLed) before it could write a terminal
            # state; a stop request must still release the job and its worker slot.
            if store.update_job_if_active(
                job_id, status="paused", finished_at=time.time(), error=None, worker_pid=None, stop_requested=False
            ):
                store.add_log(job_id, "stop requested, but the worker process was already gone; marked paused")
            return
        assert pid is not None
        if wait_for_worker(pid, stop_grace_seconds):
            worker_processes.pop(pid, None)
            return
        signal_worker(pid, signal.SIGTERM)
        if not wait_for_worker(pid, 2.0):
            signal_worker(pid, signal.SIGKILL)
            wait_for_worker(pid, 2.0)
        worker_processes.pop(pid, None)
        if store.update_job_if_active(job_id, status="paused", finished_at=time.time(), error=None, worker_pid=None):
            store.add_log(job_id, "worker process terminated after the graceful-stop deadline")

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
        reap_stale_workers()
        counts = store.active_counts()
        return {
            "ok": True,
            "service": "breadbox-rl-engine",
            "version": __version__,
            "device": "cuda" if cuda else "cpu",
            "cuda": cuda,
            "cpu_count": os.cpu_count(),
            "versions": versions,
            "active_jobs": counts.get("running", 0),
            "queued_jobs": counts.get("queued", 0),
            "max_workers": max_workers,
            "data_dir": str(store.data_dir),
            "tasks": [{"id": t["id"], "name": t["name"], "description": t["description"]} for t in TASK_PRESETS.values()],
        }

    app.get("/health")(_health)
    app.get("/api/rl/health")(_health)

    @app.get("/api/rl/tasks")
    def list_tasks(request: Request) -> dict[str, Any]:
        owner_for(request)
        return {"tasks": [{"id": t["id"], "name": t["name"], "description": t["description"], "goal": t["goal"], "weights": t["weights"], "obs": t["obs"]} for t in TASK_PRESETS.values()]}

    # ── jobs ─────────────────────────────────────────────────────────────────

    @app.post("/api/rl/jobs", status_code=201)
    def submit_job(body: JobSubmit, request: Request) -> dict[str, Any]:
        owner_id = owner_for(request)
        reap_stale_workers()
        _validate_manifest(body.manifest)
        task_in = body.task or {}
        preset = str(task_in.get("preset") or task_in.get("task") or "obstacle_avoidance")
        if preset not in TASK_PRESETS:
            raise HTTPException(status_code=422, detail=f"Unknown task preset '{preset}'")
        overrides: dict[str, Any] = {}
        if isinstance(task_in.get("weights"), dict):
            overrides["weights"] = task_in["weights"]
        if isinstance(task_in.get("goal"), (list, tuple)) and len(task_in["goal"]) == 2:
            try:
                gx, gy = float(task_in["goal"][0]), float(task_in["goal"][1])
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail="task.goal must contain two finite numbers")
            if not (math.isfinite(gx) and math.isfinite(gy)):
                raise HTTPException(status_code=422, detail="task.goal must contain two finite numbers")
            overrides["goal"] = [gx, gy]
        if task_in.get("max_steps") is not None:
            try:
                max_steps = int(task_in["max_steps"])
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail="task.max_steps must be an integer")
            if not 1 <= max_steps <= 5000:
                raise HTTPException(status_code=422, detail="task.max_steps must be between 1 and 5000")
            overrides["max_steps"] = max_steps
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
        try:
            job = store.create_job(
                name, cfg, hp, body.manifest, prompt=str(prompt) if prompt else None, owner_id=owner_id, max_workers=max_workers
            )
        except WorkerCapacityError as e:
            raise HTTPException(status_code=429, detail=str(e)) from e
        try:
            pid = app.state.spawn_worker(job["id"])
        except Exception as e:  # noqa: BLE001
            store.update_job(job["id"], status="failed", error=f"Could not start worker: {e}", finished_at=time.time())
            raise HTTPException(status_code=503, detail="Could not start RL worker") from e
        store.add_log(job["id"], f"job submitted; detached worker pid {pid}")
        job = store.get_job(job["id"], owner_id=owner_id)
        return {"job_id": job["id"], "job": _public_job(job)}  # type: ignore[index]

    @app.get("/api/rl/jobs")
    def jobs(request: Request, limit: int = 50) -> dict[str, Any]:
        owner_id = owner_for(request)
        reap_stale_workers()
        return {"jobs": [_public_job(j) for j in store.list_jobs(max(1, min(200, limit)), owner_id=owner_id)]}

    @app.get("/api/rl/jobs/{job_id}")
    def get_job(job_id: str, request: Request) -> dict[str, Any]:
        owner_id = owner_for(request)
        reap_stale_workers()
        job = owned_job(job_id, owner_id)
        metrics = store.get_metrics(job_id, after_id=0, limit=5000)
        rollout_meta = None
        rp = store.rollout_path(job_id)
        if rp.exists():
            try:
                rollout_meta = _read_rollout(rp).get("meta")
            except HTTPException:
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
    def stop_job(job_id: str, request: Request) -> dict[str, Any]:
        owner_id = owner_for(request)
        reap_stale_workers()
        before = owned_job(job_id, owner_id)
        job = store.request_stop(job_id, owner_id=owner_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if before["status"] in ("queued", "running"):
            stop_worker_process(job_id, before.get("worker_pid"))
            job = store.get_job(job_id, include_manifest=False, owner_id=owner_id)
        return {"ok": True, "job": _public_job(job)}  # type: ignore[arg-type]

    @app.post("/api/rl/jobs/{job_id}/resume")
    def resume_job(job_id: str, request: Request) -> dict[str, Any]:
        owner_id = owner_for(request)
        reap_stale_workers()
        owned_job(job_id, owner_id)
        try:
            job = store.prepare_resume(job_id, owner_id, max_workers=max_workers)
        except WorkerCapacityError as e:
            raise HTTPException(status_code=429, detail=str(e)) from e
        except JobStateError as e:
            raise HTTPException(status_code=409, detail=str(e)) from e
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        try:
            pid = app.state.spawn_worker(job_id, resume=True)
        except Exception as e:  # noqa: BLE001
            store.update_job(job_id, status="failed", error=f"Could not start worker: {e}", finished_at=time.time())
            raise HTTPException(status_code=503, detail="Could not start RL worker") from e
        store.add_log(job_id, f"resume requested; detached worker pid {pid}")
        return {"ok": True, "job": _public_job(store.get_job(job_id, include_manifest=False, owner_id=owner_id))}  # type: ignore[arg-type]

    @app.delete("/api/rl/jobs/{job_id}")
    def delete_job(job_id: str, request: Request) -> dict[str, Any]:
        owner_id = owner_for(request)
        reap_finished_workers()
        job = owned_job(job_id, owner_id)
        if job["status"] in ("queued", "running"):
            store.request_stop(job_id, owner_id=owner_id)
        stop_worker_process(job_id, job.get("worker_pid"))
        if not store.delete_job(job_id, owner_id=owner_id):
            raise HTTPException(status_code=404, detail="Job not found")
        shutil.rmtree(store.data_dir / "jobs" / job_id, ignore_errors=True)
        return {"ok": True, "job_id": job_id}

    @app.get("/api/rl/jobs/{job_id}/rollout")
    def get_rollout(job_id: str, request: Request) -> dict[str, Any]:
        owner_id = owner_for(request)
        owned_job(job_id, owner_id)
        rp = store.rollout_path(job_id)
        if not rp.exists():
            raise HTTPException(status_code=404, detail="No rollout yet")
        return _read_rollout(rp)

    # ── artifacts ────────────────────────────────────────────────────────────

    @app.get("/api/rl/jobs/{job_id}/artifacts")
    def artifacts(job_id: str, request: Request) -> dict[str, Any]:
        owner_id = owner_for(request)
        owned_job(job_id, owner_id)
        items = list_artifacts(str(store.artifacts_dir(job_id)))
        for it in items:
            it["url"] = f"/api/rl/jobs/{job_id}/artifacts/{it['name']}"
        return {"job_id": job_id, "artifacts": items}

    @app.get("/api/rl/jobs/{job_id}/artifacts/{name}")
    def download_artifact(job_id: str, name: str, request: Request) -> FileResponse:
        owner_id = owner_for(request)
        owned_job(job_id, owner_id)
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
    def reward_prompt(body: RewardPromptRequest, request: Request) -> dict[str, Any]:
        owner_for(request)
        try:
            return prompt_to_reward(body.prompt, body.preset)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status_code=503, detail=str(e))

    # ── WebSocket stream ─────────────────────────────────────────────────────

    @app.websocket("/api/rl/jobs/{job_id}/stream")
    async def job_stream(websocket: WebSocket, job_id: str) -> None:
        try:
            owner_id = _owner_from_headers(websocket.headers, internal_token)
        except HTTPException as e:
            await websocket.close(code=4401 if e.status_code == 401 else 4400, reason=str(e.detail))
            return
        await stream_job(websocket, job_id, store, owner_id=owner_id)

    return app


app = create_app()
