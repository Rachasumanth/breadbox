from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from rl_engine.main import create_app
from rl_engine.store import SCHEMA, JobStore
from rl_engine.tasks import make_task_config, prompt_to_reward

TOKEN = "test-internal-secret"
ALICE = {"X-RL-Internal-Token": TOKEN, "X-RL-Owner-ID": "alice"}
BOB = {"X-RL-Internal-Token": TOKEN, "X-RL-Owner-ID": "bob"}


def _make_job(store: JobStore, manifest: dict, owner: str, name: str, status: str = "completed") -> dict:
    job = store.create_job(
        name,
        make_task_config("obstacle_avoidance"),
        {"total_timesteps": 256, "n_envs": 1, "n_steps": 256},
        manifest,
        owner_id=owner,
    )
    store.update_job(job["id"], status=status)
    return store.get_job(job["id"], include_manifest=False)  # type: ignore[return-value]


def _submit(client: TestClient, manifest: dict, headers: dict[str, str], name: str):
    return client.post(
        "/api/rl/jobs",
        headers=headers,
        json={"manifest": manifest, "task": {"preset": "obstacle_avoidance"}, "hyperparams": {"total_timesteps": 256}, "name": name},
    )


def test_internal_auth_cors_and_owner_isolation(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    monkeypatch.setenv("RL_CORS_ORIGINS", "https://app.example.com")
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store
    alice = _make_job(store, rover_manifest, "alice", "alice job")
    bob = _make_job(store, rover_manifest, "bob", "bob job")

    with TestClient(app) as client:
        assert client.get("/health").status_code == 200  # probes remain public
        assert client.get("/api/rl/tasks").status_code == 401
        assert client.get("/api/rl/jobs").status_code == 401
        assert client.get("/api/rl/jobs", headers={"X-RL-Internal-Token": "wrong"}).status_code == 401
        assert client.get("/api/rl/tasks", headers=ALICE).status_code == 200

        alice_jobs = client.get("/api/rl/jobs", headers=ALICE)
        assert alice_jobs.status_code == 200
        assert [j["id"] for j in alice_jobs.json()["jobs"]] == [alice["id"]]
        assert "owner_id" not in alice_jobs.json()["jobs"][0]
        bob_jobs = client.get("/api/rl/jobs", headers=BOB)
        assert [j["id"] for j in bob_jobs.json()["jobs"]] == [bob["id"]]

        # IDs belonging to another tenant are indistinguishable from missing IDs.
        for method, path in [
            ("GET", f"/api/rl/jobs/{bob['id']}"),
            ("GET", f"/api/rl/jobs/{bob['id']}/artifacts"),
            ("GET", f"/api/rl/jobs/{bob['id']}/artifacts/policy.onnx"),
            ("GET", f"/api/rl/jobs/{bob['id']}/rollout"),
            ("POST", f"/api/rl/jobs/{bob['id']}/stop"),
            ("POST", f"/api/rl/jobs/{bob['id']}/resume"),
            ("DELETE", f"/api/rl/jobs/{bob['id']}"),
        ]:
            response = client.request(method, path, headers=ALICE)
            assert response.status_code == 404, (method, path, response.text)

        allowed = client.options(
            "/api/rl/jobs",
            headers={
                "Origin": "https://app.example.com",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "X-RL-Internal-Token,X-RL-Owner-ID",
            },
        )
        assert allowed.status_code == 200
        assert allowed.headers["access-control-allow-origin"] == "https://app.example.com"
        denied = client.options(
            "/api/rl/jobs",
            headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"},
        )
        assert "access-control-allow-origin" not in denied.headers

        with pytest.raises(WebSocketDisconnect) as denied_ws:
            with client.websocket_connect(f"/api/rl/jobs/{alice['id']}/stream"):
                pass
        assert denied_ws.value.code == 4401
        with client.websocket_connect(f"/api/rl/jobs/{bob['id']}/stream", headers=ALICE) as ws:
            assert ws.receive_json()["type"] == "error"
        with client.websocket_connect(f"/api/rl/jobs/{alice['id']}/stream", headers=ALICE) as ws:
            messages = [ws.receive_json(), ws.receive_json()]
        assert [m["type"] for m in messages] == ["status", "done"]
        # A terminal job previously emitted the same status twice in its first poll.
        assert sum(m["type"] == "status" for m in messages) == 1


def test_submit_resume_worker_cap_and_owner_assignment(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    monkeypatch.setenv("RL_MAX_WORKERS", "1")
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store

    def fake_spawn(job_id: str, resume: bool = False) -> int:
        store.update_job(job_id, worker_pid=99999999)
        return 99999999

    app.state.spawn_worker = fake_spawn
    with TestClient(app) as client:
        first = _submit(client, rover_manifest, ALICE, "first")
        assert first.status_code == 201, first.text
        first_id = first.json()["job_id"]
        assert store.get_job(first_id)["owner_id"] == "alice"
        assert "owner_id" not in first.json()["job"]

        # Capacity is global, not a per-tenant bypass.
        second = _submit(client, rover_manifest, BOB, "second")
        assert second.status_code == 429
        assert client.get("/api/rl/jobs", headers=BOB).json()["jobs"] == []

        store.update_job(first_id, status="paused")
        second = _submit(client, rover_manifest, BOB, "second")
        assert second.status_code == 201, second.text
        second_id = second.json()["job_id"]
        assert store.get_job(second_id)["owner_id"] == "bob"
        assert client.post(f"/api/rl/jobs/{first_id}/resume", headers=ALICE).status_code == 429
        store.update_job(second_id, status="paused")
        resumed = client.post(f"/api/rl/jobs/{first_id}/resume", headers=ALICE)
        assert resumed.status_code == 200, resumed.text
        assert store.get_job(first_id)["status"] == "queued"


def test_existing_sqlite_database_migrates_owner_without_losing_jobs(tmp_path, rover_manifest):
    db_dir = tmp_path / "legacy"
    db_dir.mkdir()
    conn = sqlite3.connect(db_dir / "jobs.db")
    old_schema = SCHEMA.replace("  owner_id TEXT NOT NULL DEFAULT 'local',\n", "")
    conn.executescript(old_schema)
    now = time.time()
    conn.execute(
        """INSERT INTO jobs (id, name, status, task, preset, created_at, updated_at, hyperparams, task_config, manifest)
           VALUES (?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?)""",
        (
            "rl_legacy",
            "legacy job",
            "Obstacle Avoidance Rover",
            "obstacle_avoidance",
            now,
            now,
            json.dumps({"total_timesteps": 256}),
            json.dumps(make_task_config("obstacle_avoidance")),
            json.dumps(rover_manifest),
        ),
    )
    conn.commit()
    conn.close()

    store = JobStore(str(db_dir))
    try:
        columns = {row["name"] for row in store._conn.execute("PRAGMA table_info(jobs)")}
        assert "owner_id" in columns
        legacy = store.get_job("rl_legacy")
        assert legacy is not None and legacy["owner_id"] == "local"
        assert store.get_job("rl_legacy", owner_id="someone-else") is None
        assert store.get_job("rl_legacy", owner_id="local")["name"] == "legacy job"  # type: ignore[index]
    finally:
        store.close()


def test_startup_reaps_only_dead_workers(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store
    stale = _make_job(store, rover_manifest, "alice", "stale", status="running")
    store.update_job(stale["id"], worker_pid=99999999)
    live = _make_job(store, rover_manifest, "alice", "live", status="running")
    store.update_job(live["id"], worker_pid=os.getpid())

    with TestClient(app) as client:
        stale_job = client.get(f"/api/rl/jobs/{stale['id']}", headers=ALICE).json()["job"]
        live_job = client.get(f"/api/rl/jobs/{live['id']}", headers=ALICE).json()["job"]
        assert stale_job["status"] == "failed"
        assert "resumed" in stale_job["error"]
        assert stale_job["worker_pid"] is None
        assert live_job["status"] == "running"
        assert live_job["worker_pid"] == os.getpid()


def test_stop_terminates_process_group_after_grace_period(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    monkeypatch.setenv("RL_STOP_GRACE_SECONDS", "0.05")
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store
    job = _make_job(store, rover_manifest, "alice", "hung", status="running")
    proc = subprocess.Popen(
        [sys.executable, "-c", "import time; time.sleep(60)"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    store.update_job(job["id"], worker_pid=proc.pid)
    try:
        with TestClient(app) as client:
            response = client.post(f"/api/rl/jobs/{job['id']}/stop", headers=ALICE)
            assert response.status_code == 200, response.text
            assert response.json()["job"]["status"] == "paused"
            assert proc.wait(timeout=5) is not None
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5)


def test_corrupt_rollout_and_delete_cleanup(tmp_path, monkeypatch, rover_manifest):
    monkeypatch.setenv("RL_INTERNAL_TOKEN", TOKEN)
    app = create_app(str(tmp_path / "data"))
    store: JobStore = app.state.store
    job = _make_job(store, rover_manifest, "alice", "delete me")
    job_id = job["id"]
    store.add_metric(job_id, 1, {"mean_reward": 1.0})
    store.add_log(job_id, "test")
    checkpoint = store.checkpoints_dir(job_id) / "ckpt.zip"
    checkpoint.write_bytes(b"checkpoint")
    store.add_checkpoint(job_id, 1, str(checkpoint), is_final=True)
    artifact = store.artifacts_dir(job_id) / "policy.json"
    artifact.write_text("{}", encoding="utf-8")
    store.rollout_path(job_id).write_text("{not-json", encoding="utf-8")

    with TestClient(app) as client:
        detail = client.get(f"/api/rl/jobs/{job_id}", headers=ALICE)
        assert detail.status_code == 200 and detail.json()["rollout_meta"] is None
        corrupt = client.get(f"/api/rl/jobs/{job_id}/rollout", headers=ALICE)
        assert corrupt.status_code == 422
        deleted = client.delete(f"/api/rl/jobs/{job_id}", headers=ALICE)
        assert deleted.status_code == 200 and deleted.json()["ok"] is True
        assert client.get(f"/api/rl/jobs/{job_id}", headers=ALICE).status_code == 404
        assert store.get_job(job_id) is None
        assert store.get_metrics(job_id) == []
        assert store.get_logs(job_id) == []
        assert store.get_checkpoints(job_id) == []
        assert not (Path(store.data_dir) / "jobs" / job_id).exists()


def test_prompt_model_must_be_explicitly_configured(monkeypatch):
    import rl_engine.tasks as tasks

    monkeypatch.setattr(tasks, "_read_fireworks_env", lambda: {"FIREWORKS_API_KEY": "not-a-real-key"})
    with pytest.raises(RuntimeError, match="FIREWORKS_MODEL"):
        prompt_to_reward("avoid walls")
