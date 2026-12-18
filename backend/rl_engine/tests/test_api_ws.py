from __future__ import annotations

import asyncio
import json
import urllib.request

import onnxruntime as ort
import pytest


def _post(url: str, data: dict) -> dict:
    req = urllib.request.Request(url, data=json.dumps(data).encode(), headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())


def _get(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.loads(r.read().decode())


def _get_bytes(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read()


async def _collect_ws(uri: str, timeout: float = 120.0) -> list[dict]:
    import websockets

    msgs: list[dict] = []
    async with websockets.connect(uri, max_size=8 * 1024 * 1024) as ws:
        while True:
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=timeout)
            except (asyncio.TimeoutError, Exception):  # noqa: BLE001
                break
            m = json.loads(raw)
            msgs.append(m)
            if m.get("type") == "done":
                break
    return msgs


def test_health_and_tasks(api_server):
    h = _get(f"{api_server.base}/health")
    assert h["ok"] is True and h["service"] == "breadbox-rl-engine"
    assert h["versions"]["mujoco"].startswith("4.")
    assert h["device"] in ("cpu", "cuda")
    tasks = _get(f"{api_server.base}/api/rl/tasks")["tasks"]
    ids = {t["id"] for t in tasks}
    assert {"obstacle_avoidance", "waypoint_navigation", "wall_following_maze", "power_safe_driving"} <= ids


def test_websocket_streams_real_training_metrics_and_artifacts(api_server, rover_manifest):
    api = api_server
    res = _post(f"{api.base}/api/rl/jobs", {
        "manifest": rover_manifest,
        "task": {"preset": "obstacle_avoidance"},
        "hyperparams": {"total_timesteps": 1024, "n_envs": 1, "n_steps": 256, "n_epochs": 2, "checkpoint_every": 512, "eval_every": 512, "log_interval": 256, "seed": 5},
        "name": "ws-qa",
    })
    job_id = res["job_id"]
    msgs = asyncio.run(_collect_ws(f"ws://127.0.0.1:{api.port}/api/rl/jobs/{job_id}/stream", timeout=120))
    types = [m["type"] for m in msgs]
    assert "status" in types and "metrics" in types and "rollout" in types and "done" in types, types[:20]
    points = [p for m in msgs if m["type"] == "metrics" for p in m["points"]]
    assert len(points) >= 2
    assert any(p["mean_reward"] is not None for p in points)
    assert all(p["step"] <= 1024 for p in points)
    assert any(p["fps"] and p["fps"] > 0 for p in points)
    rollouts = [m["rollout"] for m in msgs if m["type"] == "rollout"]
    assert rollouts, "expected at least one rollout broadcast"
    ro = rollouts[-1]
    assert ro["frames"] and len(ro["frames"][0]["q"]) == 10
    assert "meta" in ro and "reward" in ro["meta"]
    done = [m for m in msgs if m["type"] == "done"][-1]
    assert done["job"]["status"] == "completed"

    # artifacts REST
    arts = _get(f"{api.base}/api/rl/jobs/{job_id}/artifacts")["artifacts"]
    names = {a["name"] for a in arts}
    assert {"policy.onnx", "policy.json", "policy_weights.h", "breadbox_policy.h", "firmware_bundle.zip"} <= names
    onnx_bytes = _get_bytes(f"{api.base}/api/rl/jobs/{job_id}/artifacts/policy.onnx")
    assert len(onnx_bytes) > 500
    import tempfile, os
    with tempfile.NamedTemporaryFile(suffix=".onnx", delete=False) as f:
        f.write(onnx_bytes)
        path = f.name
    try:
        sess = ort.InferenceSession(path, providers=["CPUExecutionProvider"])
        spec = json.loads(_get_bytes(f"{api.base}/api/rl/jobs/{job_id}/artifacts/policy.json"))
        import numpy as np
        out = sess.run(None, {"obs": np.zeros((1, len(spec["obs"])), dtype=np.float32)})[0]
        assert out.shape == (1, 2)
    finally:
        os.unlink(path)
    weights_h = _get_bytes(f"{api.base}/api/rl/jobs/{job_id}/artifacts/policy_weights.h").decode()
    assert "BB_POLICY_OBS_DIM 6" in weights_h and "bb_w0" in weights_h
    bundle = _get_bytes(f"{api.base}/api/rl/jobs/{job_id}/artifacts/firmware_bundle.zip")
    assert bundle[:2] == b"PK"
    rollout = _get(f"{api.base}/api/rl/jobs/{job_id}/rollout")
    assert rollout["job_id"] == job_id
    job = _get(f"{api.base}/api/rl/jobs/{job_id}")["job"]
    assert job["status"] == "completed" and job["step"] == 1024
    # path traversal rejected / unknown artifact 404
    with pytest.raises(Exception):
        _get_bytes(f"{api.base}/api/rl/jobs/{job_id}/artifacts/..%2F..%2Fjobs.db")
