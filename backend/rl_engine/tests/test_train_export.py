from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

import numpy as np
import pytest

from rl_engine.store import JobStore
from rl_engine.tasks import make_task_config
from rl_engine.trainer import run_job


def _small_hp(**over):
    hp = {
        "total_timesteps": 1024,
        "n_envs": 1,
        "n_steps": 256,
        "batch_size": 256,
        "n_epochs": 2,
        "checkpoint_every": 512,
        "eval_every": 512,
        "log_interval": 256,
        "seed": 3,
        "domain_randomization": True,
    }
    hp.update(over)
    return hp


def test_short_ppo_training_produces_real_onnx_and_mcu_artifacts(tmp_path, rover_manifest):
    store = JobStore(str(tmp_path / "data"))
    job = store.create_job("unit train", make_task_config("obstacle_avoidance"), _small_hp(), rover_manifest)
    run_job(job["id"], store)
    j = store.get_job(job["id"], include_manifest=False)
    assert j is not None and j["status"] == "completed", j["error"] if j else None
    assert j["step"] == 1024 and j["progress"] == 1.0
    assert j["latest_reward"] is not None and np.isfinite(j["latest_reward"])
    assert j["fps"] and j["fps"] > 0

    metrics = store.get_metrics(job["id"])
    assert len(metrics) >= 3
    assert any(m["mean_reward"] is not None for m in metrics)
    assert all(m["step"] <= 1024 for m in metrics)
    # No duplicate final metric row (callback used to log at the final step and run_job logged again).
    assert len({m["step"] for m in metrics}) == len(metrics)
    # SB3 2.x logs train/policy_gradient_loss; policy_loss must not be permanently null.
    assert any(m["policy_loss"] is not None for m in metrics), "policy_loss should be populated from SB3 logger"
    # Live metrics are populated from the first log interval (partial episode reward fallback).
    assert metrics[0]["mean_reward"] is not None
    # The final checkpoint/export/eval happens once after the final PPO update.
    logs = [l["line"] for l in store.get_logs(job["id"])]
    assert sum("checkpoint + export at step 1024" in line for line in logs) == 1
    assert sum(line.startswith("eval @ 1024") for line in logs) == 1

    ckpts = store.get_checkpoints(job["id"])
    assert [c["step"] for c in ckpts] == [512, 1024]
    assert all(c["exists"] for c in ckpts)

    art = store.artifacts_dir(job["id"])
    for name in ["policy.onnx", "policy.json", "policy_weights.h", "breadbox_policy.h", "policy_obstacle_avoidance.ino", "firmware_bundle.zip"]:
        assert (art / name).exists(), f"missing artifact {name}"
    spec = json.loads((art / "policy.json").read_text())
    assert spec["task"] == "obstacle_avoidance"
    assert [o["name"] for o in spec["obs"]] == ["ultrasonic", "obstacle_left", "obstacle_right", "duty_l", "duty_r", "bias"]
    assert spec["hidden"] == [64, 64]
    assert spec["controlHz"] == 20

    # ONNX loads and preserves opset/IR/dynamic-batch contract with bounded actions
    import onnx
    import onnxruntime as ort
    onnx_model = onnx.load(str(art / "policy.onnx"))
    onnx.checker.check_model(onnx_model)
    assert onnx_model.ir_version == 8
    assert [(o.domain, o.version) for o in onnx_model.opset_import] == [("", 17)]
    assert [i.name for i in onnx_model.graph.input] == ["obs"]
    assert [o.name for o in onnx_model.graph.output] == ["act"]
    sess = ort.InferenceSession(str(art / "policy.onnx"), providers=["CPUExecutionProvider"])
    rng = np.random.default_rng(0)
    obs = rng.normal(0, 0.7, size=(4, len(spec["obs"]))).astype(np.float32)
    out = sess.run(None, {"obs": obs})[0]
    assert out.shape == (4, 2)
    assert np.all(out >= -1.0) and np.all(out <= 1.0)

    # Rollout exists with keyframes spanning the full evaluation episode
    rollout = json.loads(store.rollout_path(job["id"]).read_text())
    assert rollout["frames"] and "q" in rollout["frames"][0]
    assert len(rollout["frames"][0]["q"]) == 10
    assert len(rollout["frames"]) <= 320
    assert rollout["frames"][-1]["t"] - rollout["frames"][0]["t"] > 10.0, "frames must cover the whole episode"
    assert abs(rollout["frames"][-1]["q"][0] - rollout["meta"]["x"]) < 0.05

    # Bundle zip contains firmware + policy + README
    with zipfile.ZipFile(art / "firmware_bundle.zip") as zf:
        names = set(zf.namelist())
    assert {"README.txt", "policy.json", "firmware/policy_weights.h", "firmware/breadbox_policy.h", "firmware/policy_obstacle_avoidance.ino", "policy/policy.onnx"} <= names

    # Quantized C inference matches ONNX (float32 activations + int8 weights)
    if shutil.which("gcc"):
        obs_dim = len(spec["obs"])
        tests = rng.normal(0, 0.7, size=(6, obs_dim)).astype(np.float32)
        onnx_out = np.array([sess.run(None, {"obs": t.reshape(1, -1)})[0][0] for t in tests])
        lines = ['#include <stdio.h>', '#include "policy_weights.h"', '#include "breadbox_policy.h"', "int main(){ float act[2];"]
        for t in tests:
            lines.append(f"  {{ float obs[{obs_dim}] = {{" + ",".join(f"{v:.7g}f" for v in t) + "};")
            lines.append('    bb_policy_forward(obs, act); printf("%.6f %.6f\\n", act[0], act[1]); }')
        lines.append("  return 0; }")
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            (td / "main.c").write_text("\n".join(lines))
            shutil.copy(art / "policy_weights.h", td)
            shutil.copy(art / "breadbox_policy.h", td)
            rc = subprocess.run(["gcc", "-O2", "-o", str(td / "main"), str(td / "main.c"), "-lm"], capture_output=True, text=True)
            assert rc.returncode == 0, rc.stderr
            out_txt = subprocess.run([str(td / "main")], capture_output=True, text=True).stdout.strip().splitlines()
            c_out = np.array([[float(x) for x in line.split()] for line in out_txt])
        assert float(np.max(np.abs(c_out - onnx_out))) < 0.01, "quantized C policy diverges from ONNX"

    # Generated firmware compiles for Arduino Uno with arduino-cli (zero external libs)
    if shutil.which("arduino-cli"):
        with tempfile.TemporaryDirectory() as td:
            sk = Path(td) / "policy_obstacle_avoidance"
            sk.mkdir()
            shutil.copy(art / "policy_obstacle_avoidance.ino", sk / "policy_obstacle_avoidance.ino")
            shutil.copy(art / "policy_weights.h", sk)
            shutil.copy(art / "breadbox_policy.h", sk)
            res = subprocess.run(["arduino-cli", "compile", "--fqbn", "arduino:avr:uno", str(sk)], capture_output=True, text=True, timeout=180)
            assert res.returncode == 0, (res.stderr or res.stdout)[-800:]


def test_power_safe_task_exports_limited_pwm_firmware(tmp_path, rover_manifest):
    store = JobStore(str(tmp_path / "data"))
    job = store.create_job("power safe", make_task_config("power_safe_driving"), _small_hp(total_timesteps=512, checkpoint_every=512, eval_every=512), rover_manifest)
    run_job(job["id"], store)
    j = store.get_job(job["id"], include_manifest=False)
    assert j["status"] == "completed", j["error"] if j else None
    art = store.artifacts_dir(job["id"])
    ino = next(art.glob("policy_power_safe_driving.ino")).read_text()
    assert "#define BB_MAX_PWM 191" in ino  # 0.75 × 255
    spec = json.loads((art / "policy.json").read_text())
    assert [o["name"] for o in spec["obs"]] == ["ultrasonic", "obstacle_left", "obstacle_right", "battery_v", "rail_v", "soc", "duty_l", "duty_r", "bias"]


def test_task_config_overrides_and_validation():
    cfg = make_task_config("waypoint_navigation", {"weights": {"progress": 9.0, "bogus": 1.0}, "goal": [1.0, 0.2], "max_steps": 123})
    assert cfg["weights"]["progress"] == 9.0
    assert "bogus" not in cfg["weights"]
    assert cfg["goal"] == [1.0, 0.2]
    assert cfg["max_steps"] == 123
    with pytest.raises(ValueError):
        make_task_config("not_a_task")
