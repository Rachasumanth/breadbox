"""Gymnasium environment built from the canonical Digital Twin Manifest.

Mirrors the client sandbox's closed loop: MuJoCo physics (same MJCF), analytic
raycast sensors, the electrical solver (battery sag / regulator foldback /
back-EMF / brownout) and domain randomization (mass ±10%, friction ±25%,
motor torque ±15%, ultrasonic noise).
"""
from __future__ import annotations

import math
import random
from typing import Any

import gymnasium as gym
import mujoco
import numpy as np
from gymnasium import spaces

from .electrical import ElectricalSolver
from .raycast import arena_to_colliders, cast_ir_line, cast_ultrasonic, gaussian, quat_conj, quat_rotate
from .tasks import make_task_config


def mat_to_quat(mat: np.ndarray) -> tuple[float, float, float, float]:
    """3x3 rotation matrix → quaternion (w, x, y, z)."""
    m = mat
    tr = m[0, 0] + m[1, 1] + m[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2.0
        return (0.25 * s, (m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s)
    if m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = math.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2.0
        return ((m[2, 1] - m[1, 2]) / s, 0.25 * s, (m[0, 1] + m[1, 0]) / s, (m[0, 2] + m[2, 0]) / s)
    if m[1, 1] > m[2, 2]:
        s = math.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2.0
        return ((m[0, 2] - m[2, 0]) / s, (m[0, 1] + m[1, 0]) / s, 0.25 * s, (m[1, 2] + m[2, 1]) / s)
    s = math.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2.0
    return ((m[1, 0] - m[0, 1]) / s, (m[0, 2] + m[2, 0]) / s, (m[1, 2] + m[2, 1]) / s, 0.25 * s)


def quat_to_yaw(q: np.ndarray | tuple[float, float, float, float]) -> float:
    w, x, y, z = q
    return math.atan2(2.0 * (w * z + x * y), 1.0 - 2.0 * (y * y + z * z))


class BreadboxRoverEnv(gym.Env):
    metadata = {"render_modes": []}

    def __init__(
        self,
        manifest: dict[str, Any],
        task: str = "obstacle_avoidance",
        task_config: dict[str, Any] | None = None,
        seed: int = 0,
        domain_randomization: bool = True,
        control_hz: int = 20,
        physics_hz: int = 240,
        rollout: bool = False,
    ):
        super().__init__()
        self.manifest = manifest
        self.robot = manifest["robot"]
        self.electrical = manifest["electrical"]
        self.arena = manifest["arena"]
        self.mjcf = manifest["mjcf"]
        if not self.robot.get("mobile") or not self.robot.get("motors"):
            raise ValueError("RL training requires a mobile robot with driven wheel motors")
        self.cfg = task_config if task_config is not None else make_task_config(task)
        self.task_name = self.cfg.get("id", task)
        self.weights: dict[str, float] = dict(self.cfg["weights"])
        self.goal = np.array(self.cfg.get("goal", [2.0, 0.0]), dtype=float)
        self.success_mode = self.cfg.get("success_mode", "survive")
        self.success_radius = float(self.cfg.get("success_radius", 0.28))
        self.terminate_on_collision = bool(self.cfg.get("terminate_on_collision", True))
        self.terminate_on_brownout = bool(self.cfg.get("terminate_on_brownout", True))
        self.max_steps = int(self.cfg.get("max_steps", 600))
        self.dt = 1.0 / control_hz
        self.physics_hz = physics_hz
        self.tick = 1.0 / physics_hz
        self.frame_skip = max(1, int(round(physics_hz / control_hz)))
        self.domain_randomization = domain_randomization
        self.record_rollout = rollout
        # Rollout playback keeps at most 320 keyframes, sampled evenly across the episode.
        self.rollout_stride = max(1, int(math.ceil(max(1, self.max_steps) / 320.0)))
        self.obs_names: list[str] = list(self.cfg["obs"])
        self.observation_space = spaces.Box(low=-20.0, high=20.0, shape=(len(self.obs_names),), dtype=np.float32)
        self.action_space = spaces.Box(low=-1.0, high=1.0, shape=(2,), dtype=np.float32)

        self.root_body_name = self.robot["rootBodyId"]
        self.motors = self.robot.get("motors", [])
        self.servos = self.robot.get("servos", [])
        self.ultra_sensor = next((s for s in manifest.get("sensors", []) if s["type"] == "ultrasonic"), None)
        self.colliders = arena_to_colliders(self.arena)
        self.rng = random.Random(seed)
        self.np_random = np.random.default_rng(seed)

        # Index the base model once (DOF addresses, actuators, sites, obstacle geoms)
        base = mujoco.MjModel.from_xml_string(self.mjcf)
        self._index_model(base)
        self.spawn_z = float(self.robot.get("spawnZ", 0.0325))
        self.spawn = self.arena.get("spawn", {"x": 0.0, "y": 0.0, "yaw": 0.0})
        self.solver = ElectricalSolver(manifest, substep_s=self.tick)
        # Faster solver settings for RL rollouts (same equilibrium, fewer iterations)
        self.solver.iterations = 14
        self.solver.relax = 0.5
        self._base_motor_params = [(m["kt"], m["stallTorque"]) for m in self.solver.motor_list]
        self.model: mujoco.MjModel | None = None
        self.data: mujoco.MjData | None = None
        self._episode_steps = 0
        self._reset_state()
        self.reset(seed=seed)

    # ── model indexing ────────────────────────────────────────────────────────

    def _index_model(self, model: mujoco.MjModel) -> None:
        T = mujoco.mjtObj
        self.root_body_id = mujoco.mj_name2id(model, T.mjOBJ_BODY, self.root_body_name)
        self.motor_joints = []
        for m in self.motors:
            jid = mujoco.mj_name2id(model, T.mjOBJ_JOINT, m["jointId"])
            self.motor_joints.append({
                "id": m["id"],
                "side": m.get("side", "center"),
                "jid": jid,
                "qposadr": int(model.jnt_qposadr[jid]),
                "dofadr": int(model.jnt_dofadr[jid]),
                "actuator": mujoco.mj_name2id(model, T.mjOBJ_ACTUATOR, m["actuatorId"]),
                "stallA": float(m["electrical"]["stallCurrentA"]),
                "stallTorque": float(m["electrical"]["stallTorqueNm"]),
            })
        self.servo_joints = []
        for s in self.servos:
            jid = mujoco.mj_name2id(model, T.mjOBJ_JOINT, s["jointId"])
            self.servo_joints.append({
                "id": s["id"],
                "jid": jid,
                "qposadr": int(model.jnt_qposadr[jid]),
                "actuator": mujoco.mj_name2id(model, T.mjOBJ_ACTUATOR, s["actuatorId"]),
            })
        self.ultra_site_id = None
        if self.ultra_sensor is not None:
            self.ultra_site_id = mujoco.mj_name2id(model, T.mjOBJ_SITE, self.ultra_sensor["siteName"])
        self.ir_sites = []
        for s in self.manifest.get("sensors", []):
            if s["type"] == "ir_line":
                sid = mujoco.mj_name2id(model, T.mjOBJ_SITE, s["siteName"])
                if sid >= 0:
                    self.ir_sites.append({"sensor": s, "site": sid})
        self.obstacle_geoms: set[int] = set()
        for g in range(model.ngeom):
            name = mujoco.mj_id2name(model, T.mjOBJ_GEOM, g) or ""
            if name.startswith("obs_"):
                self.obstacle_geoms.add(g)
        self.n_motor_actuators = len(self.motors)

    # ── episode setup ────────────────────────────────────────────────────────

    def _build_episode_model(self) -> tuple[mujoco.MjModel, dict[str, float]]:
        scales = {"mass": 1.0, "friction": 1.0, "torque": 1.0, "noise": 1.0, "soc": 0.85}
        model = mujoco.MjModel.from_xml_string(self.mjcf)
        if self.domain_randomization:
            r = self.np_random
            scales["mass"] = float(1.0 + (r.random() * 0.2 - 0.1))
            scales["friction"] = float(1.0 + (r.random() * 0.5 - 0.25))
            scales["torque"] = float(1.0 + (r.random() * 0.3 - 0.15))
            scales["noise"] = float(0.5 + r.random() * 1.5)
            scales["soc"] = float(0.5 + r.random() * 0.5) if self.task_name == "power_safe_driving" else 0.85
            if scales["mass"] != 1.0:
                model.body_mass[1:] *= scales["mass"]
                model.body_inertia[1:] *= scales["mass"]
            if scales["friction"] != 1.0:
                model.geom_friction[:, 0] *= scales["friction"]
            if scales["torque"] != 1.0:
                model.actuator_ctrlrange[: self.n_motor_actuators] *= scales["torque"]
                model.actuator_forcerange[: self.n_motor_actuators] *= scales["torque"]
            try:
                data_tmp = mujoco.MjData(model)
                mujoco.mj_setConst(model, data_tmp)
            except Exception:  # noqa: BLE001
                pass
        return model, scales

    def _reset_state(self) -> None:
        self.sim_time = 0.0
        self.step_count = 0
        self.prev_action = np.zeros(2, dtype=np.float32)
        self.ultra_queue: list[tuple[float, float]] = []
        self.last_rays: list[float] = []
        self.last_ultra_hit = False
        self.reset_hold = 0.0
        self.brownout_active = False
        self.brownout_count = 0
        self.collision_count = 0
        self.prev_collision = False
        self.last_collision_event_t = -10.0
        self.prev_root_vel = np.zeros(3)
        self.accel_smooth = np.zeros(3)
        self.prev_goal_dist = None
        self.rollout_frames: list[dict[str, Any]] = []
        self.total_reward = 0.0
        self.max_motor_current = 0.0

    def reset(self, *, seed: int | None = None, options: dict[str, Any] | None = None):
        if seed is not None:
            self.rng = random.Random(seed)
            self.np_random = np.random.default_rng(seed)
        model, scales = self._build_episode_model()
        self.model = model
        self.data = mujoco.MjData(model)
        data = self.data
        # spawn
        data.qpos[:] = 0.0
        data.qvel[:] = 0.0
        if len(data.qpos) >= 7:
            data.qpos[0] = float(self.spawn.get("x", 0.0))
            data.qpos[1] = float(self.spawn.get("y", 0.0))
            data.qpos[2] = self.spawn_z
            yaw = float(self.spawn.get("yaw", 0.0))
            data.qpos[3] = math.cos(yaw / 2.0)
            data.qpos[4] = 0.0
            data.qpos[5] = 0.0
            data.qpos[6] = math.sin(yaw / 2.0)
        data.ctrl[:] = 0.0
        mujoco.mj_forward(model, data)

        self._reset_state()
        self.solver.reset(initial_soc=scales["soc"])
        for i, (kt, st) in enumerate(self._base_motor_params):
            self.solver.motor_list[i]["kt"] = kt * scales["torque"]
            self.solver.motor_list[i]["stallTorque"] = st * scales["torque"]
        self.scales = scales
        self.episode_seed = int(self.np_random.integers(0, 1 << 30))
        self.prev_goal_dist = self._goal_dist()

        # seed ultrasonic latency queue with an initial reading
        self._read_sensors(0.0)
        obs = self._observation()
        info = {"task": self.task_name, "scales": scales}
        return obs, info

    # ── sensors ──────────────────────────────────────────────────────────────

    def _root_pose(self) -> tuple[np.ndarray, np.ndarray, float]:
        q = self.data.qpos
        pos = np.array(q[0:3], dtype=float)
        quat = np.array(q[3:7], dtype=float)
        return pos, quat, quat_to_yaw(quat)

    def _ultra_origin_quat(self) -> tuple[np.ndarray, tuple[float, float, float, float]]:
        data = self.data
        if self.ultra_site_id is not None and self.ultra_site_id >= 0:
            pos = np.array(data.site_xpos[self.ultra_site_id], dtype=float)
            quat = mat_to_quat(np.array(data.site_xmat[self.ultra_site_id]).reshape(3, 3))
            return pos, quat
        pos, quat, _ = self._root_pose()
        return pos + np.array([0.05, 0.0, 0.06]), tuple(quat)

    def _ultra_params(self) -> dict[str, float]:
        p = (self.ultra_sensor or {}).get("params", {})
        noise = float(p.get("noiseSigmaM", 0.004)) * self.scales.get("noise", 1.0) if self.domain_randomization else 0.0
        return {
            "fovDeg": float(p.get("fovDeg", 15)),
            "rayCount": int(p.get("rayCount", 9)),
            "minM": float(p.get("minM", 0.02)),
            "maxM": float(p.get("maxM", 4.0)),
            "noiseSigmaM": noise,
            "latencyMs": float(p.get("latencyMs", 30)),
        }

    def _read_sensors(self, sim_time: float) -> None:
        if self.ultra_sensor is not None:
            origin, quat = self._ultra_origin_quat()
            params = self._ultra_params()
            reading = cast_ultrasonic(self.arena, origin, quat, params, rng=self.rng, colliders=self.colliders)
            self.ultra_queue.append((sim_time, reading["distanceM"]))
            if len(self.ultra_queue) > 64:
                self.ultra_queue.pop(0)
            self.last_rays = reading["rays"]
            self.last_ultra_hit = reading["hit"]
            self._ultra_latency_s = params["latencyMs"] / 1000.0
            self._ultra_max_m = params["maxM"]

    def _delayed_ultra(self) -> float:
        if not self.ultra_queue:
            return 4.0
        cutoff = self.sim_time - getattr(self, "_ultra_latency_s", 0.03)
        val = self.ultra_queue[-1][1]
        for t, d in reversed(self.ultra_queue):
            if t <= cutoff:
                val = d
                break
        return val

    def _side_ray(self, offset_rad: float) -> float:
        if self.ultra_sensor is None:
            return 4.0
        pos, _, yaw = self._root_pose()
        y2 = yaw + offset_rad
        quat = (math.cos(y2 / 2.0), 0.0, 0.0, math.sin(y2 / 2.0))
        origin = (float(pos[0]), float(pos[1]), float(pos[2]) + 0.05)
        params = {"fovDeg": 15.0, "rayCount": 1, "minM": 0.02, "maxM": 4.0, "noiseSigmaM": 0.0}
        r = cast_ultrasonic(self.arena, origin, quat, params, rng=None, colliders=self.colliders)
        return float(r["distanceM"])

    def _goal_vec(self, pos: np.ndarray, yaw: float) -> tuple[float, float]:
        dx = float(self.goal[0] - pos[0])
        dy = float(self.goal[1] - pos[1])
        g_fwd = dx * math.cos(yaw) + dy * math.sin(yaw)
        g_left = -dx * math.sin(yaw) + dy * math.cos(yaw)
        return g_fwd, g_left

    def _goal_dist(self) -> float:
        pos, _, _ = self._root_pose()
        return float(math.hypot(self.goal[0] - pos[0], self.goal[1] - pos[1]))

    # ── observation ──────────────────────────────────────────────────────────

    def _observation(self) -> np.ndarray:
        pos, quat, yaw = self._root_pose()
        data = self.data
        qvel = data.qvel
        vx, vy = float(qvel[0]), float(qvel[1])
        yaw_rate = float(qvel[5]) if len(qvel) >= 6 else 0.0
        speed_body = vx * math.cos(yaw) + vy * math.sin(yaw)
        wheels = {mj["id"]: float(qvel[mj["dofadr"]]) for mj in self.motor_joints}
        left_id = next((mj["id"] for mj in self.motor_joints if mj["side"] == "left"), self.motor_joints[0]["id"])
        right_id = next((mj["id"] for mj in self.motor_joints if mj["side"] == "right"), self.motor_joints[-1]["id"])
        g_fwd, g_left = self._goal_vec(pos, yaw)
        elec = self.solver.last or {}
        rail_v = next(iter(elec.get("rails", {}).values()), {}).get("voltageV", 5.0) if elec else 5.0
        # IMU proper acceleration in body frame
        accel_world = (np.array([vx, vy, float(qvel[2])]) - self.prev_root_vel) / self.tick
        self.prev_root_vel = np.array([vx, vy, float(qvel[2])])
        self.accel_smooth = self.accel_smooth * 0.7 + accel_world * 0.3
        proper = np.array([self.accel_smooth[0], self.accel_smooth[1], self.accel_smooth[2] + 9.81])
        body_acc = quat_rotate(quat_conj(tuple(quat)), tuple(proper))
        left_ray = self._side_ray(math.pi / 6.0) if any(n in self.obs_names for n in ("obstacle_left", "obstacle_right")) else 4.0
        right_ray = self._side_ray(-math.pi / 6.0) if any(n in self.obs_names for n in ("obstacle_left", "obstacle_right")) else 4.0

        vals: list[float] = []
        for name in self.obs_names:
            if name == "ultrasonic":
                vals.append(self._delayed_ultra() / 4.0)
            elif name == "ultrasonic_cm":
                vals.append(self._delayed_ultra() * 100.0 / 400.0)
            elif name == "obstacle_left":
                vals.append(left_ray / 4.0)
            elif name == "obstacle_right":
                vals.append(right_ray / 4.0)
            elif name == "obstacle_front":
                vals.append(self._delayed_ultra() / 4.0)
            elif name == "speed":
                vals.append(speed_body / 2.0)
            elif name == "yaw_rate":
                vals.append(yaw_rate / 4.0)
            elif name == "wheel_l":
                vals.append(wheels.get(left_id, 0.0) / 50.0)
            elif name == "wheel_r":
                vals.append(wheels.get(right_id, 0.0) / 50.0)
            elif name == "duty_l":
                vals.append(float(self.prev_action[0]))
            elif name == "duty_r":
                vals.append(float(self.prev_action[1]))
            elif name == "battery_v":
                vals.append((float(elec.get("batteryV", 7.4)) - 7.4) / 1.0)
            elif name == "rail_v":
                vals.append((float(rail_v) - 5.0) / 0.5)
            elif name == "soc":
                vals.append(float(elec.get("soc", 1.0)))
            elif name == "goal_x":
                vals.append(g_fwd / 2.0)
            elif name == "goal_y":
                vals.append(g_left / 2.0)
            elif name == "goal_dist":
                vals.append(math.hypot(g_fwd, g_left) / 2.0)
            elif name == "goal_angle":
                vals.append(math.atan2(g_left, g_fwd) / math.pi)
            elif name == "bias":
                vals.append(1.0)
            elif name == "imu_ax":
                vals.append(body_acc[0] / 9.81)
            elif name == "imu_ay":
                vals.append(body_acc[1] / 9.81)
            elif name == "imu_az":
                vals.append(body_acc[2] / 9.81)
            elif name == "gyro_z":
                vals.append(yaw_rate / 4.0)
            elif name.startswith("ultra_ray_"):
                idx = int(name[len("ultra_ray_"):])
                d = self.last_rays[idx] if idx < len(self.last_rays) else 4.0
                vals.append(d / 4.0)
            else:
                vals.append(0.0)
        return np.clip(np.array(vals, dtype=np.float32), -20.0, 20.0)

    def last_ultra_m(self) -> float:
        return self._delayed_ultra()

    # ── physics + electrical step ────────────────────────────────────────────

    def _collision_now(self) -> bool:
        data = self.data
        ncon = int(data.ncon)
        for i in range(ncon):
            c = data.contact[i]
            g1, g2 = int(c.geom1), int(c.geom2)
            if (g1 in self.obstacle_geoms or g2 in self.obstacle_geoms) and float(c.dist) < 0.004:
                return True
        return False

    def _motor_duties(self, action: np.ndarray) -> dict[str, dict[str, float]]:
        duties: dict[str, dict[str, float]] = {}
        for mj in self.motor_joints:
            side = mj["side"]
            a = action[0] if side == "left" else action[1] if side == "right" else action[0]
            duties[mj["id"]] = {"duty": float(max(-1.0, min(1.0, a))), "brake": False}
        return duties

    def _servo_inputs(self) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        for sj in self.servo_joints:
            rad = float(self.data.qpos[sj["qposadr"]])
            actual = max(0.0, min(180.0, rad * 180.0 / math.pi + 90.0))
            out[sj["id"]] = {"targetDeg": 90.0, "actualDeg": actual, "stalled": False}
        return out

    def step(self, action):
        action = np.clip(np.asarray(action, dtype=np.float32), -1.0, 1.0)
        if action.shape != (2,):
            action = np.array([float(action.reshape(-1)[0]), float(action.reshape(-1)[-1])], dtype=np.float32)
        data = self.data
        model = self.model
        duties = self._motor_duties(action)
        servo_inputs = self._servo_inputs()
        collision_now = False
        new_collision = False
        new_brownout = False
        elec = self.solver.last
        max_current = 0.0
        prev_goal_dist = self.prev_goal_dist

        for _ in range(self.frame_skip):
            qvel = data.qvel
            omega = {mj["id"]: float(qvel[mj["dofadr"]]) for mj in self.motor_joints}
            self._read_sensors(self.sim_time)
            inputs = {
                "motors": duties,
                "wheels": omega,
                "servos": servo_inputs,
                "relays": {},
                "pumps": {},
            }
            elec = self.solver.step(self.tick, inputs)
            if elec["brownout"] and not self.brownout_active:
                self.brownout_active = True
                self.brownout_count += 1
                self.reset_hold = 0.05
                new_brownout = True
            elif not elec["brownout"]:
                self.brownout_active = False
            hold = self.reset_hold > 0
            if hold:
                self.reset_hold = max(0.0, self.reset_hold - self.tick)
            for mj in self.motor_joints:
                mo = elec["motors"].get(mj["id"])
                torque = 0.0 if (hold or mo is None) else float(mo["torqueNm"])
                data.ctrl[mj["actuator"]] = torque
                if mo is not None:
                    max_current = max(max_current, abs(float(mo["currentA"])))
            for sj in self.servo_joints:
                data.ctrl[sj["actuator"]] = 0.0
            mujoco.mj_step(model, data)
            self.sim_time += self.tick
            collision_now = self._collision_now()
            if collision_now:
                # Count one collision event per contact with a 1 s cooldown so bouncing
                # against an obstacle cannot spam events (matters for non-terminating tasks).
                if not self.prev_collision and (self.sim_time - self.last_collision_event_t) > 1.0:
                    new_collision = True
                    self.collision_count += 1
                    self.last_collision_event_t = self.sim_time
            self.prev_collision = collision_now

        # after control step
        pos, quat, yaw = self._root_pose()
        goal_dist = float(math.hypot(self.goal[0] - pos[0], self.goal[1] - pos[1]))
        speed_fwd = float(data.qvel[0] * math.cos(yaw) + data.qvel[1] * math.sin(yaw))
        self.max_motor_current = max(self.max_motor_current, max_current)
        obs = self._observation()
        success = False
        terminated = False
        truncated = False
        if new_brownout and self.terminate_on_brownout:
            terminated = True
        if new_collision and self.terminate_on_collision:
            terminated = True
        if abs(float(pos[0])) > 3.2 or abs(float(pos[1])) > 2.2 or float(pos[0]) < -1.4:
            terminated = True
        if self.success_mode == "goal" and goal_dist <= self.success_radius and not terminated:
            success = True
            terminated = True
        self.step_count += 1
        self._episode_steps += 1
        if self.step_count >= self.max_steps:
            truncated = True
            if self.success_mode == "survive" and not terminated and not new_collision and not new_brownout:
                success = float(pos[0]) >= float(self.cfg.get("success_min_x", 0.0))

        # Record at most one keyframe per control step, strided so the whole episode is
        # represented (previously frames were appended inside the physics substep loop,
        # filling the 320-frame budget within the first ~2.6 s of a 20 s episode).
        if self.record_rollout and len(self.rollout_frames) < 320:
            if (self.step_count % self.rollout_stride == 0) or terminated or truncated:
                q = data.qpos
                frame = [round(float(v), 4) for v in q[:10]]
                if all(math.isfinite(v) for v in frame):
                    self.rollout_frames.append({"t": round(self.sim_time, 3), "q": frame})

        reward = self._compute_reward(prev_goal_dist, goal_dist, speed_fwd, action, new_collision, new_brownout, max_current, success, elec)
        self.total_reward += reward
        self.prev_goal_dist = goal_dist
        self.prev_action = action.copy()
        info = {
            "task": self.task_name,
            "success": bool(success),
            "collision": bool(new_collision),
            "brownout": bool(new_brownout),
            "brownout_count": self.brownout_count,
            "collision_count": self.collision_count,
            "goal_dist": goal_dist,
            "x": float(pos[0]),
            "y": float(pos[1]),
            "reward": float(reward),
        }
        return obs, float(reward), bool(terminated), bool(truncated), info

    def _compute_reward(self, prev_dist, dist, speed_fwd, action, new_collision, new_brownout, max_current, success, elec) -> float:
        w = self.weights
        r = 0.0
        if "progress" in w:
            if self.success_mode == "goal":
                r += w["progress"] * (prev_dist - dist)
            else:
                r += w["progress"] * speed_fwd * self.dt
        if "alive" in w:
            r += w["alive"]
        if "clearance" in w:
            min_ray = min(self.last_rays) if self.last_rays else 4.0
            r += w["clearance"] * min(1.0, min_ray / 0.5)
        if "near_wall" in w:
            ultra = self._delayed_ultra()
            if ultra < 0.45:
                r += w["near_wall"] * ((0.45 - ultra) / 0.45)
        if "heading" in w:
            pos, _, yaw = self._root_pose()
            g_fwd, g_left = self._goal_vec(pos, yaw)
            r += w["heading"] * (g_fwd / max(1e-6, math.hypot(g_fwd, g_left)))
        if "wall_follow" in w and self.ultra_sensor is not None:
            left_ray = self._side_ray(math.pi / 6.0)
            right_ray = self._side_ray(-math.pi / 6.0)
            side = min(left_ray, right_ray)
            r += w["wall_follow"] * math.exp(-(((side - 0.25) / 0.18) ** 2)) * 0.05
        if "current" in w and self.motor_joints:
            stall = max(mj["stallA"] for mj in self.motor_joints)
            r += w["current"] * (max_current / max(1e-6, stall))
        if "current_spike" in w and self.motor_joints:
            stall = max(mj["stallA"] for mj in self.motor_joints)
            if max_current > 0.85 * stall:
                r += w["current_spike"]
        if "smooth" in w:
            r += w["smooth"] * float(np.abs(action - self.prev_action).sum())
        if "soc" in w and elec is not None:
            r += w["soc"] * float(elec.get("soc", 1.0)) * 0.1
        if new_collision and "collision" in w:
            r += w["collision"]
        if new_brownout and "brownout" in w:
            r += w["brownout"]
        if success:
            if "success" in w:
                r += w["success"]
            if self.success_mode == "goal" and "goal" in w:
                r += w["goal"]
        return float(r)

    def render_state(self) -> dict[str, Any]:
        """Compact state snapshot for rollout playback."""
        data = self.data
        return {
            "qpos": [round(float(v), 4) for v in data.qpos[:10]],
            "ultrasonic": round(self._delayed_ultra(), 3),
            "batteryV": round(float((self.solver.last or {}).get("batteryV", 0.0)), 3),
        }
