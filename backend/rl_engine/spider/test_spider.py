"""Tests for the Breadbox 8-DOF RL Robot Spider MJCF, env, and exported policy."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import mujoco
import numpy as np
import onnx
import onnxruntime as ort
import pytest

RL_ENGINE_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = RL_ENGINE_ROOT.parent.parent
if str(RL_ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(RL_ENGINE_ROOT))

from spider.spider_env import (  # noqa: E402
    ACTION_DIM,
    ACTUATOR_NAMES,
    CONTROL_HZ,
    FOOT_GEOM_NAMES,
    GAIT_HZ,
    JOINT_NAMES,
    NEUTRAL_DEG,
    OBS_DIM,
    OBS_SPEC,
    RANGE_DEG,
    SPIDER_XML_PATH,
    SpiderLocomotionEnv,
)

ONNX_PATH = REPO_ROOT / "apps" / "web" / "public" / "policies" / "rl-robot-spider.onnx"
JSON_PATH = REPO_ROOT / "apps" / "web" / "public" / "policies" / "rl-robot-spider.json"
HEADER_TS_PATH = REPO_ROOT / "packages" / "projects" / "src" / "rlSpiderPolicyHeader.ts"


def test_spider_xml_contract_and_stability() -> None:
    model = mujoco.MjModel.from_xml_path(str(SPIDER_XML_PATH))
    data = mujoco.MjData(model)

    assert model.nu == 8
    for idx, jname in enumerate(JOINT_NAMES):
        jid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_JOINT, jname)
        aid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_ACTUATOR, ACTUATOR_NAMES[idx])
        assert jid >= 0, f"missing joint {jname}"
        assert aid >= 0, f"missing actuator {ACTUATOR_NAMES[idx]}"
        assert int(model.actuator_trnid[aid, 0]) == jid

    # Stand neutrally for 1 s — must remain upright, finite, and near 0.08m height
    for _ in range(240):
        mujoco.mj_step(model, data)
    assert np.all(np.isfinite(data.qpos))
    assert np.all(np.isfinite(data.qvel))
    assert 0.068 <= float(data.qpos[2]) <= 0.092
    assert abs(float(data.qpos[3])) > 0.99

    # Lifting each individual leg knee with +0.4 rad should raise that foot above neutral or apply lift
    for leg_idx, foot_name in enumerate(FOOT_GEOM_NAMES):
        fid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_GEOM, foot_name)
        mujoco.mj_resetData(model, data)
        # Lock chassis at spawn height by checking pure joint kinematics via mj_forward
        knee_jid = mujoco.mj_name2id(model, mujoco.mjtObj.mjOBJ_JOINT, JOINT_NAMES[leg_idx * 2 + 1])
        qadr = int(model.jnt_qposadr[knee_jid])
        mujoco.mj_forward(model, data)
        z0 = float(data.geom_xpos[fid][2])
        data.qpos[qadr] = 0.4
        mujoco.mj_forward(model, data)
        z1 = float(data.geom_xpos[fid][2])
        assert z1 > z0 + 0.02, f"{foot_name} did not lift on positive knee angle ({z0:.4f} -> {z1:.4f})"


def test_spider_env_obs_and_step() -> None:
    env = SpiderLocomotionEnv(max_steps=40, domain_randomization=False)
    obs, info = env.reset(seed=7)
    assert obs.shape == (OBS_DIM,)
    assert obs.dtype == np.float32
    assert np.all(np.isfinite(obs))
    # Initial phase at t=0: sin(0)=0, cos(0)=1
    assert abs(float(obs[24])) < 1e-5
    assert abs(float(obs[25]) - 1.0) < 1e-5

    for _ in range(10):
        obs, reward, terminated, truncated, info = env.step(np.zeros(ACTION_DIM, dtype=np.float32))
        assert obs.shape == (OBS_DIM,)
        assert np.all(np.isfinite(obs))
        assert np.isfinite(reward)
        assert not terminated
        assert not truncated
    assert 0.068 <= float(info["z"]) <= 0.095


def test_exported_onnx_and_spec_rollout() -> None:
    assert ONNX_PATH.exists(), f"Missing {ONNX_PATH}"
    assert JSON_PATH.exists(), f"Missing {JSON_PATH}"

    onnx_model = onnx.load(str(ONNX_PATH))
    onnx.checker.check_model(onnx_model)
    assert onnx_model.opset_import[0].version == 17

    spec = json.loads(JSON_PATH.read_text(encoding="utf-8"))
    assert spec["schemaVersion"] == 1
    assert spec["id"] == "rl-robot-spider"
    assert spec["task"] == "spider_locomotion"
    assert spec["obsDim"] == OBS_DIM == 26
    assert spec["actionDim"] == ACTION_DIM == 8
    assert spec["controlHz"] == CONTROL_HZ
    assert spec["gaitHz"] == GAIT_HZ
    assert len(spec["obs"]) == OBS_DIM
    assert [t["name"] for t in spec["obs"]] == [t["name"] for t in OBS_SPEC]
    assert spec["action"]["type"] == "servo_joints"
    assert spec["action"]["jointNames"] == list(JOINT_NAMES)
    assert spec["action"]["neutralDeg"] == NEUTRAL_DEG
    assert spec["action"]["rangeDeg"] == list(RANGE_DEG)

    # Run a full deterministic 300-step (15 s) rollout through ONNX Runtime
    sess = ort.InferenceSession(str(ONNX_PATH), providers=["CPUExecutionProvider"])
    env = SpiderLocomotionEnv(max_steps=300, domain_randomization=False)
    obs, _ = env.reset(seed=0)
    total_reward = 0.0
    steps = 0
    fell = False
    last_info = {}
    while True:
        act = sess.run(None, {"obs": obs.astype(np.float32).reshape(1, -1)})[0][0]
        assert act.shape == (ACTION_DIM,)
        assert np.all(np.isfinite(act))
        assert np.all(act >= -1.0001) and np.all(act <= 1.0001)
        obs, reward, terminated, truncated, info = env.step(act)
        assert np.all(np.isfinite(obs))
        total_reward += float(reward)
        steps += 1
        last_info = info
        if terminated:
            fell = bool(info.get("fell", True))
            break
        if truncated:
            break

    assert not fell, f"Spider fell at step {steps}: {last_info}"
    assert steps == 300
    assert float(last_info["x"]) > 0.3, f"Insufficient forward progress: {last_info['x']:.3f}m"
    assert abs(float(last_info["y"])) < 0.6, f"Excessive lateral drift: {last_info['y']:.3f}m"
    assert total_reward > 0.0


def test_exported_cpp_header_ts() -> None:
    assert HEADER_TS_PATH.exists(), f"Missing {HEADER_TS_PATH}"
    text = HEADER_TS_PATH.read_text(encoding="utf-8")
    assert "export const RL_SPIDER_POLICY_HEADER =" in text
    assert "#define SPIDER_OBS_DIM 26" in text
    assert "#define SPIDER_ACT_DIM 8" in text
    assert "PROGMEM" in text
    assert "spider_policy_forward" in text
    # Ensure every C++ float literal has a decimal point or exponent (no invalid `30f` literals)
    bad_floats = re.findall(r"(?<![\w.])\d+f\b", text)
    assert not bad_floats, f"Invalid C++ float literals without decimal/exponent: {bad_floats[:10]}"
    # Sanity check header size is compact (fits comfortably in Uno R3 32KB flash)
    match = re.search(r"spider_w1\[(\d+)\]", text)
    assert match is not None and int(match.group(1)) == 64 * 64
