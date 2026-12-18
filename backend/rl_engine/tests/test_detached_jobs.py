from __future__ import annotations

import json
import time
import urllib.error
import urllib.request


def _post(url: str, data: dict) -> dict:
    req = urllib.request.Request(url, data=json.dumps(data).encode(), headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())


def _get(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.loads(r.read().decode())


def _wait(pred, timeout: float, interval: float = 0.4, desc: str = "condition"):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        last = pred()
        if last:
            return last
        time.sleep(interval)
    raise AssertionError(f"timeout waiting for {desc} (last={last})")


def test_detached_job_continues_after_api_restart(api_server, rover_manifest):
    api = api_server
    # 2048 steps so the job is still running when the API process is restarted
    res = _post(f"{api.base}/api/rl/jobs", {
        "manifest": rover_manifest,
        "task": {"preset": "obstacle_avoidance"},
        "hyperparams": {"total_timesteps": 2048, "n_envs": 1, "n_steps": 256, "n_epochs": 2, "checkpoint_every": 1024, "eval_every": 1024, "log_interval": 256, "seed": 2},
        "name": "detached-qa",
    })
    job_id = res["job_id"]
    worker_pid = res["job"]["worker_pid"]
    assert worker_pid and worker_pid != api.proc.pid, "worker must be a detached OS process"
    # wait until training has really started
    _wait(lambda: (lambda d: d if d["job"]["status"] == "running" and d["job"]["step"] >= 256 else None)(_get(f"{api.base}/api/rl/jobs/{job_id}")), 60, desc="job running with steps")

    # "client disconnects" + the API server itself is restarted; the detached worker keeps training
    api.stop()
    time.sleep(2.0)
    api.start()
    mid = _get(f"{api.base}/api/rl/jobs/{job_id}")
    assert mid["job"]["status"] in ("running", "completed"), mid["job"]
    final = _wait(lambda: (lambda d: d if d["job"]["status"] in ("completed", "failed") else None)(_get(f"{api.base}/api/rl/jobs/{job_id}")), 120, desc="job completion")
    j = final["job"]
    assert j["status"] == "completed", j.get("error")
    assert j["step"] == 2048 and j["progress"] == 1.0
    assert j["worker_pid"] == worker_pid
    names = {a["name"] for a in final["artifacts"]}
    assert {"policy.onnx", "policy.json", "policy_weights.h", "breadbox_policy.h", "firmware_bundle.zip"} <= names
    assert [c["step"] for c in final["checkpoints"]] == [1024, 2048]
    assert len(final["metrics"]) >= 4
    assert final["rollout_meta"] is not None and "reward" in final["rollout_meta"]


def test_stop_saves_checkpoint_and_resume_continues(api_server, rover_manifest):
    api = api_server
    res = _post(f"{api.base}/api/rl/jobs", {
        "manifest": rover_manifest,
        "task": {"preset": "obstacle_avoidance"},
        "hyperparams": {"total_timesteps": 6000, "n_envs": 1, "n_steps": 256, "n_epochs": 2, "checkpoint_every": 1024, "eval_every": 5000, "log_interval": 256, "seed": 4},
        "name": "stop-resume-qa",
    })
    job_id = res["job_id"]
    _wait(lambda: (lambda d: d if d["job"]["status"] == "running" and d["job"]["step"] >= 256 else None)(_get(f"{api.base}/api/rl/jobs/{job_id}")), 60, desc="job running")
    stopped = _post(f"{api.base}/api/rl/jobs/{job_id}/stop", {})
    assert stopped["ok"] is True
    paused = _wait(lambda: (lambda d: d if d["job"]["status"] == "paused" else None)(_get(f"{api.base}/api/rl/jobs/{job_id}")), 90, desc="job paused")
    step_before = paused["job"]["step"]
    assert step_before < 6000
    assert paused["checkpoints"], "stop must save a checkpoint"
    assert any(c["exists"] for c in paused["checkpoints"])
    assert any(a["name"] == "policy.onnx" for a in paused["artifacts"])

    resumed = _post(f"{api.base}/api/rl/jobs/{job_id}/resume", {})
    assert resumed["ok"] is True
    advanced = _wait(lambda: (lambda d: d if d["job"]["status"] == "running" and d["job"]["step"] > step_before + 256 else None)(_get(f"{api.base}/api/rl/jobs/{job_id}")), 90, desc="resumed job advancing")
    assert advanced["job"]["step"] > step_before
    # stop again gracefully so the worker exits
    _post(f"{api.base}/api/rl/jobs/{job_id}/stop", {})
    final = _wait(lambda: (lambda d: d if d["job"]["status"] == "paused" else None)(_get(f"{api.base}/api/rl/jobs/{job_id}")), 90, desc="resumed job stopped")
    assert final["job"]["step"] > step_before


def test_job_validation_errors(api_server, rover_manifest):
    api = api_server
    # non-mobile manifest rejected
    bad = json.loads(json.dumps(rover_manifest))
    bad["robot"]["mobile"] = False
    try:
        _post(f"{api.base}/api/rl/jobs", {"manifest": bad, "task": {"preset": "obstacle_avoidance"}, "hyperparams": {}})
        raise AssertionError("expected 422")
    except urllib.error.HTTPError as e:
        assert e.code == 422
    # unknown task rejected
    try:
        _post(f"{api.base}/api/rl/jobs", {"manifest": rover_manifest, "task": {"preset": "nope"}, "hyperparams": {}})
        raise AssertionError("expected 422")
    except urllib.error.HTTPError as e:
        assert e.code == 422
