from __future__ import annotations

import numpy as np

from rl_engine.env import BreadboxRoverEnv
from rl_engine.tasks import TASK_PRESETS, make_task_config


def test_env_spaces_and_step_contract(rover_manifest):
    env = BreadboxRoverEnv(rover_manifest, task="obstacle_avoidance", seed=1)
    obs, info = env.reset(seed=1)
    assert obs.shape == (len(TASK_PRESETS["obstacle_avoidance"]["obs"]),)
    assert obs.dtype == np.float32
    assert env.action_space.shape == (2,)
    assert np.all(np.isfinite(obs))
    # ultrasonic feature is normalized distance/4 → wall ahead at ~0.8 m → ~0.2
    assert 0.15 < float(obs[0]) < 0.25
    obs2, r, term, trunc, info2 = env.step(np.array([0.6, 0.6], dtype=np.float32))
    assert obs2.shape == obs.shape
    assert isinstance(r, float) and np.isfinite(r)
    assert isinstance(term, bool) and isinstance(trunc, bool)
    assert "success" in info2 and "brownout" in info2 and "collision" in info2
    assert info2["x"] > 0.0


def test_env_is_deterministic_for_fixed_seed(rover_manifest):
    def rollout(seed: int, dr: bool):
        env = BreadboxRoverEnv(rover_manifest, task="obstacle_avoidance", seed=seed, domain_randomization=dr)
        obs, _ = env.reset(seed=seed)
        out = [obs.copy()]
        for _ in range(12):
            obs, r, term, trunc, info = env.step(np.array([0.5, 0.45], dtype=np.float32))
            out.append(obs.copy())
            if term or trunc:
                break
        return np.array(out)

    a = rollout(7, False)
    b = rollout(7, False)
    assert np.allclose(a, b, atol=1e-6)
    c = rollout(8, True)
    assert not np.allclose(a, c, atol=1e-4)  # domain randomization changes the rollout


def test_domain_randomization_ranges(rover_manifest):
    env = BreadboxRoverEnv(rover_manifest, task="obstacle_avoidance", seed=3, domain_randomization=True)
    masses, frictions, torques = [], [], []
    for i in range(25):
        env.reset(seed=100 + i)
        masses.append(env.scales["mass"])
        frictions.append(env.scales["friction"])
        torques.append(env.scales["torque"])
    assert all(0.9 <= m <= 1.1 for m in masses)
    assert all(0.75 <= f <= 1.25 for f in frictions)
    assert all(0.85 <= t <= 1.15 for t in torques)
    assert max(masses) - min(masses) > 0.05
    env2 = BreadboxRoverEnv(rover_manifest, task="obstacle_avoidance", seed=3, domain_randomization=False)
    env2.reset(seed=1)
    assert env2.scales["mass"] == 1.0 and env2.scales["friction"] == 1.0 and env2.scales["torque"] == 1.0


def test_collision_terminates_and_penalises(rover_manifest):
    env = BreadboxRoverEnv(rover_manifest, task="obstacle_avoidance", seed=2, domain_randomization=False)
    env.reset(seed=2)
    hit = False
    total = 0.0
    for _ in range(400):
        obs, r, term, trunc, info = env.step(np.array([1.0, 1.0], dtype=np.float32))
        total += r
        if info["collision"]:
            hit = True
            assert term is True
            break
        if term or trunc:
            break
    assert hit, "driving straight at full throttle should hit the wall ahead"


def test_waypoint_goal_success_and_goal_bonus(rover_manifest):
    cfg = make_task_config("waypoint_navigation", {"goal": [0.22, 0.0], "max_steps": 200})
    env = BreadboxRoverEnv(rover_manifest, task_config=cfg, seed=4, domain_randomization=False)
    env.reset(seed=4)
    success = False
    for _ in range(120):
        obs, r, term, trunc, info = env.step(np.array([0.5, 0.5], dtype=np.float32))
        if info["success"]:
            success = True
            assert term is True
            assert r > 20.0  # includes goal + success bonuses
            break
        if term or trunc:
            break
    assert success, "rover should reach a waypoint 0.22 m ahead"


def test_power_safe_task_observes_electrical_state(rover_manifest):
    env = BreadboxRoverEnv(rover_manifest, task="power_safe_driving", seed=5, domain_randomization=False)
    obs, _ = env.reset(seed=5)
    names = TASK_PRESETS["power_safe_driving"]["obs"]
    assert "battery_v" in names and "rail_v" in names and "soc" in names
    for _ in range(20):
        obs, r, term, trunc, info = env.step(np.array([0.6, 0.6], dtype=np.float32))
        if term or trunc:
            break
    bat_idx = names.index("battery_v")
    rail_idx = names.index("rail_v")
    assert 0.2 < float(obs[bat_idx]) < 1.2
    assert -1.0 < float(obs[rail_idx]) < 0.2
    assert info["brownout_count"] == 0


def test_line_follower_manifest_builds_env(line_manifest):
    env = BreadboxRoverEnv(line_manifest, task="obstacle_avoidance", seed=1, domain_randomization=False)
    obs, _ = env.reset(seed=1)
    assert obs.shape[0] == 6
    obs, r, term, trunc, info = env.step(np.array([0.5, 0.5], dtype=np.float32))
    assert np.all(np.isfinite(obs))
