"""Regression tests for issues surfaced by real detached RL runs."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from rl_engine.env import BreadboxRoverEnv
from rl_engine.main import _default_hyperparams, create_app
from rl_engine.store import JobStore
from rl_engine.tasks import make_task_config

TOKEN = "regression-secret"
ALICE = {"X-RL-Internal-Token": TOKEN, "X-RL-Owner-ID": "alice"}


def _strict_loads(text: str):
    def _reject(constant: str):
        raise ValueError(f"non-finite JSON constant: {constant}")

    return json.loads(text, parse_constant=_reject)


# ── environment / rollout recording ──────────────────────────────────────────


def test_rollout_frames_cover_the_whole_episode_and_stay_bounded(rover_manifest):
    env = BreadboxRoverEnv(rover_manifest, task="obstacle_avoidance", seed=1, domain_randomization=False, rollout=True)
    env.reset(seed=1)
    steps = 0
    for _ in range(env.max_steps):
        _, _, term, trunc, info = env.step(np.zeros(2, dtype=np.float32))
        steps += 1
        if term or trunc:
            break
    assert steps == env.max_steps
    frames = env.rollout_frames
    assert 100 <= len(frames) <= 320
    # Previously frames were appended per physics substep, so 320 frames covered only the
    # first ~2.6 s of a 20 s episode. They must now span the full episode.
    assert frames[-1]["t"] == pytest.approx(env.sim_time, abs=0.06)
    assert frames[-1]["t"] - frames[0]["t"] > 15.0
    assert frames[-1]["q"][0] == pytest.approx(info["x"], abs=0.02)
    # Monotonic timestamps and fixed qpos width for playback.
    ts = [f["t"] for f in frames]
    assert ts == sorted(ts) and len(set(ts)) == len(ts)
    assert all(len(f["q"]) == 10 for f in frames)


def test_rollout_stride_scales_for_longer_episodes(rover_manifest):
    cfg = make_task_config("obstacle_avoidance", {"max_steps": 800})
    env = BreadboxRoverEnv(rover_manifest, task_config=cfg, seed=1, domain_randomization=False, rollout=True)
    env.reset(seed=1)
    for _ in range(800):
        _, _, term, trunc, _ = env.step(np.zeros(2, dtype=np.float32))
        if term or trunc:
            break
    frames = env.rollout_frames
    assert len(frames) <= 320
    assert frames[-1]["t"] == pytest.approx(env.sim_time, abs=0.06)
    assert frames[-1]["t"] - frames[0]["t"] > 35.0


def test_collision_events_are_cooldown_limited(rover_manifest):
    # power_safe_driving does not terminate on collision, so a bouncing robot could
    # previously spam collision events on every re-contact.
    env = BreadboxRoverEnv(rover_manifest, task="power_safe_driving", seed=1, domain_randomization=False)
    env.reset(seed=1)
    info = {}
    for _ in range(150):  # 7.5 s of sim time
        _, _, term, trunc, info = env.step(np.array([1.0, 1.0], dtype=np.float32))
        if term or trunc:
            break
    assert info["collision_count"] >= 1
    assert info["collision_count"] <= 8, f"expected ~1 collision/s cooldown, got {info['collision_count']}"


# ── stale worker / zombie reaping ────────────────────────────────────────────


def test_stale_running_job_is_reaped_on_read_and_can_be_resumed(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store
    spawned: list[str] = []

    def fake_spawn(job_id: str, resume: bool = False) -> int:
        spawned.append(job_id)
        store.update_job(job_id, worker_pid=os.getpid())
        return os.getpid()

    app.state.spawn_worker = fake_spawn
    with TestClient(app) as client:
        job = store.create_job("stale", make_task_config("obstacle_avoidance"), {"total_timesteps": 256}, rover_manifest, owner_id="alice")
        store.update_job(job["id"], status="running", worker_pid=99999999)  # dead pid
        detail = client.get(f"/api/rl/jobs/{job['id']}", headers=ALICE)
        assert detail.status_code == 200
        j = detail.json()["job"]
        assert j["status"] == "failed"
        assert "resumed" in j["error"]
        assert j["worker_pid"] is None
        # A stale job must not leak worker capacity and can be resumed immediately.
        resumed = client.post(f"/api/rl/jobs/{job['id']}/resume", headers=ALICE)
        assert resumed.status_code == 200, resumed.text
        assert resumed.json()["job"]["status"] == "queued"
        assert spawned == [job["id"]]


def test_stop_on_dead_worker_releases_the_job(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    monkeypatch.setenv("RL_STALE_GRACE_SECONDS", "0")  # reap on demand
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store
    with TestClient(app) as client:
        job = store.create_job("dead", make_task_config("obstacle_avoidance"), {"total_timesteps": 256}, rover_manifest, owner_id="alice")
        store.update_job(job["id"], status="running", worker_pid=99999999)
        stopped = client.post(f"/api/rl/jobs/{job['id']}/stop", headers=ALICE)
        assert stopped.status_code == 200, stopped.text
        assert stopped.json()["job"]["status"] in ("failed", "paused")
        assert store.active_worker_count() == 0


def test_freshly_queued_job_is_not_reaped_during_spawn_grace(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    monkeypatch.setenv("RL_STALE_GRACE_SECONDS", "30")
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store
    with TestClient(app) as client:
        job = store.create_job("fresh-queued", make_task_config("obstacle_avoidance"), {"total_timesteps": 256}, rover_manifest, owner_id="alice")
        # queued row has no live pid yet (spawn happens right after insert)
        detail = client.get(f"/api/rl/jobs/{job['id']}", headers=ALICE)
        assert detail.json()["job"]["status"] == "queued"
        # Once the grace window has passed without a live worker it is reaped.
        store._conn.execute("UPDATE jobs SET updated_at = ? WHERE id = ?", (time.time() - 120, job["id"]))
        store._conn.commit()
        detail = client.get(f"/api/rl/jobs/{job['id']}", headers=ALICE)
        assert detail.json()["job"]["status"] == "failed"


def test_finished_worker_popen_handles_are_reaped(tmp_path, monkeypatch):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    app = create_app(str(tmp_path / "data"))
    proc = subprocess.Popen(
        [sys.executable, "-c", "pass"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    app.state.worker_processes[proc.pid] = proc
    with TestClient(app) as client:
        # wait for the short-lived child to exit, then any API request should reap it
        deadline = time.time() + 10
        while proc.poll() is None and time.time() < deadline:
            time.sleep(0.05)
        assert client.get("/health").status_code == 200
        assert proc.pid not in app.state.worker_processes
        assert proc.returncode == 0


# ── JSON strictness (WebSocket) ──────────────────────────────────────────────


def test_ws_stream_emits_strict_json_for_non_finite_metrics(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store
    with TestClient(app) as client:
        job = store.create_job("nan", make_task_config("obstacle_avoidance"), {"total_timesteps": 256}, rover_manifest, owner_id="alice")
        store.update_job(job["id"], status="completed")
        store.add_metric(job["id"], 256, {"mean_reward": float("inf"), "fps": 12.0, "value_loss": float("nan")})
        store.rollout_path(job["id"]).write_text(
            json.dumps({
                "job_id": job["id"], "step": 256, "task": "obstacle_avoidance", "goal": [1.0, 0.0],
                "frames": [{"t": 0.0, "q": [float("nan")] * 10}],
                "meta": {"reward": float("nan"), "success": False, "steps": 1},
            }),
            encoding="utf-8",
        )
        raw_messages: list[str] = []
        with client.websocket_connect(f"/api/rl/jobs/{job['id']}/stream", headers=ALICE) as ws:
            for _ in range(8):
                raw = ws.receive_text()
                raw_messages.append(raw)
                if '"done"' in raw:
                    break
        msgs = [_strict_loads(raw) for raw in raw_messages]
        types = [m["type"] for m in msgs]
        assert "metrics" in types and "rollout" in types and "done" in types
        metric = next(m for m in msgs if m["type"] == "metrics")["points"][0]
        assert metric["mean_reward"] is None and metric["value_loss"] is None
        rollout = next(m for m in msgs if m["type"] == "rollout")["rollout"]
        assert rollout["meta"]["reward"] is None
        assert rollout["frames"][0]["q"] == [None] * 10
        # REST rollout endpoint must also return strict JSON (no NaN tokens).
        rest = client.get(f"/api/rl/jobs/{job['id']}/rollout", headers=ALICE)
        assert rest.status_code == 200
        _strict_loads(rest.text)


# ── hyperparameter / task validation ─────────────────────────────────────────


def test_hyperparams_are_bounded_and_batch_size_is_a_divisor():
    hp = _default_hyperparams({
        "total_timesteps": 1024, "n_envs": 1, "n_steps": 256, "batch_size": 300,
        "learning_rate": float("nan"), "ent_coef": float("inf"), "n_epochs": 0,
        "seed": -5, "control_hz": 0,
    })
    rollout = hp["n_steps"] * hp["n_envs"]
    assert rollout % hp["batch_size"] == 0 and hp["batch_size"] >= 2
    assert hp["batch_size"] == 256
    assert hp["learning_rate"] == 5e-4
    assert hp["ent_coef"] == 0.003
    assert hp["n_epochs"] == 1
    assert hp["seed"] == 0
    assert hp["control_hz"] == 1
    assert hp["total_timesteps"] == 1024

    tiny = _default_hyperparams({"total_timesteps": 100, "n_envs": 1, "n_steps": 16, "batch_size": 1})
    assert tiny["total_timesteps"] == 256  # minimum budget
    assert tiny["batch_size"] >= 2 and (tiny["n_steps"] * tiny["n_envs"]) % tiny["batch_size"] == 0


def test_task_config_rejects_non_finite_overrides():
    with pytest.raises(ValueError):
        make_task_config("obstacle_avoidance", {"weights": {"progress": float("nan")}})
    with pytest.raises(ValueError):
        make_task_config("obstacle_avoidance", {"goal": [float("inf"), 0.0]})
    with pytest.raises(ValueError):
        make_task_config("obstacle_avoidance", {"max_steps": 0})


def test_submit_rejects_bad_goal_and_max_steps(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    app = create_app(str(tmp_path / "data"))

    def fake_spawn(job_id: str, resume: bool = False) -> int:
        return os.getpid()

    app.state.spawn_worker = fake_spawn
    with TestClient(app) as client:
        for task in (
            {"preset": "obstacle_avoidance", "goal": [float("nan"), 0.0]},
            {"preset": "obstacle_avoidance", "max_steps": 100000},
            {"preset": "obstacle_avoidance", "weights": {"progress": float("inf")}},
        ):
            # Non-standard JSON constants (NaN/Infinity) are accepted by Python's json.loads,
            # so send raw text to exercise the server-side finite checks.
            payload = '{"manifest": %s, "task": %s, "hyperparams": {"total_timesteps": 256}}' % (
                json.dumps(rover_manifest), json.dumps(task),
            )
            res = client.post(
                "/api/rl/jobs", headers={**ALICE, "Content-Type": "application/json"}, content=payload,
            )
            assert res.status_code == 422, (task, res.status_code, res.text)
