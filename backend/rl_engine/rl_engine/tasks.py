"""RL task presets, reward shaping and prompt-to-reward (Fireworks)."""
from __future__ import annotations

import json
import math
import os
import urllib.request
from typing import Any

OBS_AVOID = ["ultrasonic", "obstacle_left", "obstacle_right", "duty_l", "duty_r", "bias"]
OBS_POWER = ["ultrasonic", "obstacle_left", "obstacle_right", "battery_v", "rail_v", "soc", "duty_l", "duty_r", "bias"]
OBS_WAYPOINT = [
    "ultrasonic", "obstacle_left", "obstacle_right",
    "goal_x", "goal_y", "goal_dist", "goal_angle",
    "yaw_rate", "wheel_l", "wheel_r", "duty_l", "duty_r", "battery_v", "bias",
]

TASK_PRESETS: dict[str, dict[str, Any]] = {
    "obstacle_avoidance": {
        "id": "obstacle_avoidance",
        "name": "Obstacle Avoidance Rover",
        "description": "Drive forward past the wall/obstacles using the ultrasonic cone, avoid collisions and brownouts.",
        "obs": OBS_AVOID,
        "goal": [2.4, 0.0],
        "max_steps": 400,
        "success_mode": "survive",
        "success_min_x": 0.55,
        "success_radius": 0.3,
        "terminate_on_collision": True,
        "terminate_on_brownout": True,
        "weights": {
            "progress": 6.0,
            "alive": 0.01,
            "collision": -20.0,
            "brownout": -15.0,
            "clearance": 0.05,
            "near_wall": -1.5,
            "smooth": -0.02,
            "current": -0.1,
            "success": 40.0,
        },
    },
    "waypoint_navigation": {
        "id": "waypoint_navigation",
        "name": "Waypoint Navigation",
        "description": "Reach the green goal marker (1.35, 0.65 m) around the obstacles; reward is distance progress + goal bonus.",
        "obs": OBS_WAYPOINT,
        "goal": [1.35, 0.65],
        "max_steps": 700,
        "success_mode": "goal",
        "success_radius": 0.3,
        "terminate_on_collision": True,
        "terminate_on_brownout": True,
        "weights": {
            "progress": 5.0,
            "alive": 0.01,
            "goal": 40.0,
            "collision": -22.0,
            "brownout": -15.0,
            "clearance": 0.04,
            "near_wall": -10.0,
            "heading": 0.02,
            "smooth": -0.02,
            "current": -0.1,
            "success": 25.0,
        },
    },
    "wall_following_maze": {
        "id": "wall_following_maze",
        "name": "Wall Following / Maze Solver",
        "description": "Follow the wall at ~25 cm while driving around the course to the goal at (1.55, 0.65 m).",
        "obs": OBS_WAYPOINT,
        "goal": [1.55, 0.65],
        "max_steps": 800,
        "success_mode": "goal",
        "success_radius": 0.32,
        "terminate_on_collision": True,
        "terminate_on_brownout": True,
        "weights": {
            "progress": 3.0,
            "alive": 0.02,
            "wall_follow": 0.9,
            "collision": -10.0,
            "brownout": -12.0,
            "heading": 0.01,
            "smooth": -0.02,
            "current": -0.1,
            "success": 20.0,
        },
    },
    "power_safe_driving": {
        "id": "power_safe_driving",
        "name": "Power-Safe Smooth Driving",
        "description": "Drive smoothly past 0.5 m while keeping motor current spikes low and the 5V rail above brownout; brownout ends the episode.",
        "obs": OBS_POWER,
        "goal": [2.2, 0.0],
        "max_steps": 300,
        "success_mode": "survive",
        "success_min_x": 0.5,
        "success_radius": 0.3,
        "terminate_on_collision": False,
        "terminate_on_brownout": True,
        "weights": {
            "progress": 5.0,
            "alive": 0.01,
            "collision": -2.0,
            "brownout": -25.0,
            "current_spike": -0.5,
            "current": -0.2,
            "smooth": -0.04,
            "soc": 0.02,
            "success": 25.0,
        },
    },
}

REWARD_KEYS = [
    "progress", "alive", "goal", "collision", "brownout", "clearance",
    "heading", "wall_follow", "current_spike", "current", "smooth", "soc", "success", "near_wall",
]


def make_task_config(preset: str, overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    if preset not in TASK_PRESETS:
        raise ValueError(f"Unknown RL task preset '{preset}'. Expected one of {list(TASK_PRESETS)}")
    cfg = json.loads(json.dumps(TASK_PRESETS[preset]))
    if overrides:
        for k, v in overrides.items():
            if k == "weights" and isinstance(v, dict):
                for wk, wv in v.items():
                    if wk not in REWARD_KEYS:
                        continue
                    try:
                        fv = float(wv)
                    except (TypeError, ValueError):
                        raise ValueError(f"Reward weight '{wk}' must be a finite number")
                    if not math.isfinite(fv):
                        raise ValueError(f"Reward weight '{wk}' must be a finite number")
                    cfg["weights"][wk] = fv
            elif k == "goal" and isinstance(v, (list, tuple)) and len(v) == 2:
                try:
                    gx, gy = float(v[0]), float(v[1])
                except (TypeError, ValueError):
                    raise ValueError("goal must contain two finite numbers")
                if not (math.isfinite(gx) and math.isfinite(gy)):
                    raise ValueError("goal must contain two finite numbers")
                cfg["goal"] = [gx, gy]
            elif k == "max_steps":
                try:
                    ms = int(v)
                except (TypeError, ValueError):
                    raise ValueError("max_steps must be a positive integer")
                if ms < 1:
                    raise ValueError("max_steps must be a positive integer")
                cfg["max_steps"] = ms
            elif k in ("success_radius", "success_min_x", "terminate_on_collision", "terminate_on_brownout", "obs", "name"):
                cfg[k] = v
    return cfg


def _read_fireworks_env() -> dict[str, str]:
    out: dict[str, str] = {}
    for key in ("FIREWORKS_API_KEY", "FIREWORKS_BASE_URL", "FIREWORKS_MODEL"):
        if os.environ.get(key):
            out[key] = os.environ[key]
    if "FIREWORKS_API_KEY" not in out:
        # fall back to repo .env (never committed)
        env_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".env"))
        if os.path.exists(env_path):
            with open(env_path, encoding="utf-8") as env_file:
                for line in env_file:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    k, v = line.split("=", 1)
                    if k in ("FIREWORKS_API_KEY", "FIREWORKS_BASE_URL", "FIREWORKS_MODEL") and not os.environ.get(k):
                        out[k] = v.strip()
    return out


def prompt_to_reward(prompt: str, preset: str = "obstacle_avoidance") -> dict[str, Any]:
    """Use the Fireworks LLM to turn a natural-language student prompt into reward weights."""
    env = _read_fireworks_env()
    if not env.get("FIREWORKS_API_KEY"):
        raise RuntimeError("FIREWORKS_API_KEY is not configured on the RL backend")
    base_url = env.get("FIREWORKS_BASE_URL", "https://api.fireworks.ai/inference/v1").rstrip("/")
    model = env.get("FIREWORKS_MODEL")
    if not model:
        raise RuntimeError("FIREWORKS_MODEL is not configured on the RL backend")
    base = TASK_PRESETS.get(preset, TASK_PRESETS["obstacle_avoidance"])
    system = (
        "You design reward-shaping weights for a small differential-drive student robot trained with PPO in MuJoCo. "
        "Return ONLY a JSON object with a 'weights' object containing numeric values for any of these keys: "
        + ", ".join(REWARD_KEYS)
        + ". Positive progress/alive/goal/success values reward motion; negative collision/brownout/current/smooth values penalise faults. "
        "Also return 'goal' as [x, y] in metres (arena is roughly x in [-0.5, 2.0], y in [-0.8, 0.8]) and a one-sentence 'summary'."
    )
    user = (
        f"Task preset: {base['name']} ({base['description']})\n"
        f"Current weights: {json.dumps(base['weights'])}\n"
        f"Current goal: {json.dumps(base['goal'])}\n"
        f"Student request: {prompt.strip()}"
    )
    body = json.dumps({
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "temperature": 0.2,
        "max_tokens": 900,
        # Avoid spending the whole completion budget on reasoning when a reasoning
        # model is configured; reward shaping needs the JSON response itself.
        "reasoning_effort": "none",
        "response_format": {"type": "json_object"},
    }).encode("utf-8")
    req = urllib.request.Request(f"{base_url}/chat/completions", data=body, headers={
        "Content-Type": "application/json",
        "Authorization": f"Bearer {env['FIREWORKS_API_KEY']}",
    }, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(f"Fireworks reward prompt failed: {e}") from e
    content = data["choices"][0]["message"].get("content") or ""
    # Tolerate markdown fences / leading prose and extract the JSON object.
    text = content.strip()
    if text.startswith("```"):
        text = text.strip("`").strip()
        if text.lower().startswith("json"):
            text = text[4:].strip()
    if not text.startswith("{"):
        start = text.find("{")
        end = text.rfind("}")
        if start >= 0 and end > start:
            text = text[start : end + 1]
    if not text:
        raise RuntimeError("Fireworks reward prompt returned empty content")
    parsed = json.loads(text)
    weights = base["weights"].copy()
    for k, v in (parsed.get("weights") or {}).items():
        if k in REWARD_KEYS and isinstance(v, (int, float)):
            weights[k] = float(max(-50.0, min(50.0, v)))
    goal = base["goal"]
    if isinstance(parsed.get("goal"), (list, tuple)) and len(parsed["goal"]) == 2:
        try:
            gx = float(parsed["goal"][0]); gy = float(parsed["goal"][1])
            if -1.0 <= gx <= 2.6 and -1.2 <= gy <= 1.2:
                goal = [round(gx, 3), round(gy, 3)]
        except Exception:  # noqa: BLE001
            pass
    return {
        "preset": base["id"],
        "weights": weights,
        "goal": goal,
        "summary": str(parsed.get("summary", ""))[:300],
        "source": "fireworks",
    }
