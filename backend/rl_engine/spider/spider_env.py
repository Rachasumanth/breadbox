"""Gymnasium environment for the Breadbox 8-DOF quadruped RL robot spider."""
from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import gymnasium as gym
import mujoco
import numpy as np
from gymnasium import spaces

SPIDER_XML_PATH = Path(__file__).with_name("spider.xml")

JOINT_NAMES: tuple[str, ...] = (
    "servo_fl_hip",
    "servo_fl_knee",
    "servo_fr_hip",
    "servo_fr_knee",
    "servo_rl_hip",
    "servo_rl_knee",
    "servo_rr_hip",
    "servo_rr_knee",
)

ACTUATOR_NAMES: tuple[str, ...] = tuple(f"act_{name}" for name in JOINT_NAMES)
FOOT_GEOM_NAMES: tuple[str, ...] = ("fl_foot", "fr_foot", "rl_foot", "rr_foot")

NEUTRAL_DEG = 90.0
RANGE_DEG: tuple[float, ...] = (30.0, 35.0, 30.0, 35.0, 30.0, 35.0, 30.0, 35.0)
RANGE_RAD: np.ndarray = np.deg2rad(np.array(RANGE_DEG, dtype=np.float32))

CONTROL_HZ = 20
PHYSICS_HZ = 240
GAIT_HZ = 1.5
TARGET_HEIGHT_M = 0.080

# Exact observation spec shared with policy.json and SimWorker.ts / policyRuntime.ts.
# Each entry applies: clip(raw_value * scale, -clip, +clip).
OBS_SPEC: list[dict[str, Any]] = [
    *[
        {
            "name": f"joint_pos_{name}",
            "scale": round(float(1.0 / RANGE_RAD[i]), 6),
            "clip": 2.0,
        }
        for i, name in enumerate(JOINT_NAMES)
    ],
    *[
        {"name": f"joint_vel_{name}", "scale": 0.2, "clip": 5.0}
        for name in JOINT_NAMES
    ],
    {"name": "base_roll", "scale": 1.0, "clip": 3.14},
    {"name": "base_pitch", "scale": 1.0, "clip": 3.14},
    {"name": "base_height", "scale": 10.0, "clip": 3.0},
    {"name": "base_vx_local", "scale": 2.0, "clip": 5.0},
    {"name": "base_vy_local", "scale": 2.0, "clip": 5.0},
    {"name": "base_wx", "scale": 0.5, "clip": 5.0},
    {"name": "base_wy", "scale": 0.5, "clip": 5.0},
    {"name": "base_wz", "scale": 0.5, "clip": 5.0},
    {"name": "phase_sin", "scale": 1.0, "clip": 1.0},
    {"name": "phase_cos", "scale": 1.0, "clip": 1.0},
]

OBS_DIM = len(OBS_SPEC)
ACTION_DIM = len(JOINT_NAMES)


def quat_to_rpy(q: np.ndarray) -> tuple[float, float, float]:
    """MuJoCo quaternion (w, x, y, z) -> (roll, pitch, yaw) radians."""
    w, x, y, z = float(q[0]), float(q[1]), float(q[2]), float(q[3])
    roll = math.atan2(2.0 * (w * x + y * z), 1.0 - 2.0 * (x * x + y * y))
    sinp = max(-1.0, min(1.0, 2.0 * (w * y - z * x)))
    pitch = math.asin(sinp)
    yaw = math.atan2(2.0 * (w * z + x * y), 1.0 - 2.0 * (y * y + z * z))
    return roll, pitch, yaw


def quat_to_rot_transpose_vec(q: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Rotate world-frame vector v into body frame using unit quaternion (w, x, y, z)."""
    w, x, y, z = float(q[0]), float(q[1]), float(q[2]), float(q[3])
    # Conjugate quaternion (w, -x, -y, -z) applied to v
    qx, qy, qz = -x, -y, -z
    vx, vy, vz = float(v[0]), float(v[1]), float(v[2])
    # t = 2 * cross(q_vec, v)
    tx = 2.0 * (qy * vz - qz * vy)
    ty = 2.0 * (qz * vx - qx * vz)
    tz = 2.0 * (qx * vy - qy * vx)
    return np.array(
        [
            vx + w * tx + (qy * tz - qz * ty),
            vy + w * ty + (qz * tx - qx * tz),
            vz + w * tz + (qx * ty - qy * tx),
        ],
        dtype=np.float32,
    )


def build_obs_from_state(
    joint_pos: np.ndarray,
    joint_vel: np.ndarray,
    root_pos: np.ndarray,
    root_quat: np.ndarray,
    root_lin_vel_world: np.ndarray,
    root_ang_vel_body: np.ndarray,
    sim_time: float,
    gait_hz: float = GAIT_HZ,
) -> np.ndarray:
    """Build the exact 26-dim observation vector matching OBS_SPEC."""
    roll, pitch, _yaw = quat_to_rpy(root_quat)
    v_local = quat_to_rot_transpose_vec(root_quat, root_lin_vel_world)
    phase = 2.0 * math.pi * gait_hz * float(sim_time)

    raw = np.empty(OBS_DIM, dtype=np.float32)
    raw[0:8] = joint_pos
    raw[8:16] = joint_vel
    raw[16] = roll
    raw[17] = pitch
    raw[18] = float(root_pos[2])
    raw[19] = float(v_local[0])
    raw[20] = float(v_local[1])
    raw[21] = float(root_ang_vel_body[0])
    raw[22] = float(root_ang_vel_body[1])
    raw[23] = float(root_ang_vel_body[2])
    raw[24] = math.sin(phase)
    raw[25] = math.cos(phase)

    for i, term in enumerate(OBS_SPEC):
        v = float(raw[i])
        if not math.isfinite(v):
            v = 0.0
        v *= float(term["scale"])
        c = float(term["clip"])
        if v > c:
            v = c
        elif v < -c:
            v = -c
        raw[i] = v
    return raw


class SpiderLocomotionEnv(gym.Env):
    """8-DOF quadruped spider forward-walking (+X) MuJoCo Gymnasium environment."""

    metadata = {"render_modes": []}

    def __init__(
        self,
        xml_path: str | Path = SPIDER_XML_PATH,
        control_hz: int = CONTROL_HZ,
        physics_hz: int = PHYSICS_HZ,
        max_steps: int = 300,
        domain_randomization: bool = True,
        gait_hz: float = GAIT_HZ,
        seed: int = 0,
    ) -> None:
        super().__init__()
        self.xml_path = Path(xml_path)
        self.control_hz = int(control_hz)
        self.physics_hz = int(physics_hz)
        self.frame_skip = max(1, int(round(self.physics_hz / self.control_hz)))
        self.dt = self.frame_skip / float(self.physics_hz)
        self.max_steps = int(max_steps)
        self.domain_randomization = bool(domain_randomization)
        self.gait_hz = float(gait_hz)
        self.np_random = np.random.default_rng(seed)

        self.observation_space = spaces.Box(
            low=-10.0, high=10.0, shape=(OBS_DIM,), dtype=np.float32
        )
        self.action_space = spaces.Box(
            low=-1.0, high=1.0, shape=(ACTION_DIM,), dtype=np.float32
        )

        self.model = mujoco.MjModel.from_xml_path(str(self.xml_path))
        self.data = mujoco.MjData(self.model)

        self._base_body_mass = self.model.body_mass.copy()
        self._base_geom_friction = self.model.geom_friction.copy()
        self._base_gain = self.model.actuator_gainprm.copy()
        self._base_bias = self.model.actuator_biasprm.copy()

        T = mujoco.mjtObj
        self.chassis_id = mujoco.mj_name2id(self.model, T.mjOBJ_BODY, "chassis")
        self.joint_qpos_adr = np.array(
            [
                self.model.jnt_qposadr[mujoco.mj_name2id(self.model, T.mjOBJ_JOINT, n)]
                for n in JOINT_NAMES
            ],
            dtype=np.int32,
        )
        self.joint_dof_adr = np.array(
            [
                self.model.jnt_dofadr[mujoco.mj_name2id(self.model, T.mjOBJ_JOINT, n)]
                for n in JOINT_NAMES
            ],
            dtype=np.int32,
        )
        self.actuator_ids = np.array(
            [mujoco.mj_name2id(self.model, T.mjOBJ_ACTUATOR, n) for n in ACTUATOR_NAMES],
            dtype=np.int32,
        )
        self.foot_geom_ids = np.array(
            [mujoco.mj_name2id(self.model, T.mjOBJ_GEOM, n) for n in FOOT_GEOM_NAMES],
            dtype=np.int32,
        )
        assert np.all(self.joint_qpos_adr >= 0), "Missing spider joint in MJCF"
        assert np.all(self.actuator_ids >= 0), "Missing spider actuator in MJCF"
        assert np.all(self.foot_geom_ids >= 0), "Missing spider foot geom in MJCF"

        self._steps = 0
        self._phase_time_offset = 0.0
        self._prev_action = np.zeros(ACTION_DIM, dtype=np.float32)
        self._prev_x = 0.0

    def _apply_randomization(self) -> None:
        self.model.body_mass[:] = self._base_body_mass
        self.model.geom_friction[:] = self._base_geom_friction
        self.model.actuator_gainprm[:] = self._base_gain
        self.model.actuator_biasprm[:] = self._base_bias
        if not self.domain_randomization:
            return
        r = self.np_random
        mass_scale = float(r.uniform(0.92, 1.08))
        fric_scale = float(r.uniform(0.85, 1.15))
        kp_scale = float(r.uniform(0.90, 1.10))
        self.model.body_mass[:] = self._base_body_mass * mass_scale
        self.model.geom_friction[:, 0] = self._base_geom_friction[:, 0] * fric_scale
        self.model.actuator_gainprm[:, 0] = self._base_gain[:, 0] * kp_scale
        self.model.actuator_biasprm[:, 1] = self._base_bias[:, 1] * kp_scale

    def _sim_time(self) -> float:
        return float(self.data.time) + self._phase_time_offset

    def _get_obs(self) -> np.ndarray:
        return build_obs_from_state(
            joint_pos=self.data.qpos[self.joint_qpos_adr],
            joint_vel=self.data.qvel[self.joint_dof_adr],
            root_pos=self.data.qpos[0:3],
            root_quat=self.data.qpos[3:7],
            root_lin_vel_world=self.data.qvel[0:3],
            root_ang_vel_body=self.data.qvel[3:6],
            sim_time=self._sim_time(),
            gait_hz=self.gait_hz,
        )

    def reset(
        self, *, seed: int | None = None, options: dict[str, Any] | None = None
    ) -> tuple[np.ndarray, dict[str, Any]]:
        if seed is not None:
            super().reset(seed=seed)
            self.np_random = np.random.default_rng(seed)

        self._apply_randomization()
        mujoco.mj_resetData(self.model, self.data)
        self.data.qpos[0:3] = np.array([0.0, 0.0, 0.086], dtype=np.float64)
        self.data.qpos[3:7] = np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float64)

        if self.domain_randomization:
            r = self.np_random
            self.data.qpos[self.joint_qpos_adr] = r.uniform(-0.04, 0.04, size=ACTION_DIM)
            # Random initial gait phase so the policy doesn't overfit to t=0 only
            self._phase_time_offset = float(r.uniform(0.0, 1.0 / self.gait_hz))
        else:
            self._phase_time_offset = 0.0

        self.data.ctrl[:] = 0.0
        mujoco.mj_forward(self.model, self.data)

        # Short settle (0.1 s) so feet rest softly on the ground
        for _ in range(max(1, int(0.1 * self.physics_hz))):
            mujoco.mj_step(self.model, self.data)
        self.data.time = 0.0

        self._steps = 0
        self._prev_action[:] = 0.0
        self._prev_x = float(self.data.qpos[0])
        return self._get_obs(), {"x": float(self.data.qpos[0]), "y": float(self.data.qpos[1])}

    def step(
        self, action: np.ndarray
    ) -> tuple[np.ndarray, float, bool, bool, dict[str, Any]]:
        act = np.clip(np.asarray(action, dtype=np.float32), -1.0, 1.0)
        if not np.all(np.isfinite(act)):
            act = np.zeros(ACTION_DIM, dtype=np.float32)

        target_rad = act * RANGE_RAD
        self.data.ctrl[self.actuator_ids] = target_rad

        for _ in range(self.frame_skip):
            mujoco.mj_step(self.model, self.data)

        self._steps += 1
        qpos = self.data.qpos
        qvel = self.data.qvel
        x_now = float(qpos[0])
        y_now = float(qpos[1])
        z_now = float(qpos[2])

        finite = bool(np.all(np.isfinite(qpos)) and np.all(np.isfinite(qvel)))
        if not finite:
            obs = np.zeros(OBS_DIM, dtype=np.float32)
            return obs, -10.0, True, False, {"x": self._prev_x, "y": 0.0, "z": 0.0, "fell": True, "nan": True}

        roll, pitch, yaw = quat_to_rpy(qpos[3:7])
        v_local = quat_to_rot_transpose_vec(qpos[3:7], qvel[0:3])
        vx_local = float(v_local[0])
        vy_local = float(v_local[1])
        dx = x_now - self._prev_x
        self._prev_x = x_now
        vx_world = dx / self.dt

        # Primary objective: crisp, fast, straight forward locomotion along +X
        r_forward = 6.5 * max(-0.3, min(vx_world, 0.40)) + 2.5 * max(-0.3, min(vx_local, 0.40))
        r_alive = 1.0
        p_lateral = 2.0 * abs(vy_local) + 1.5 * min(abs(y_now), 2.0)
        p_heading = 3.5 * abs(yaw) + 0.6 * abs(float(qvel[5]))
        p_tilt = 1.0 * (roll * roll + pitch * pitch)
        p_height = 5.0 * max(0.0, abs(z_now - TARGET_HEIGHT_M) - 0.020) ** 2
        p_smooth = 0.06 * float(np.mean((act - self._prev_action) ** 2))
        p_energy = 0.01 * float(np.mean(act * act))

        # Diagonal-trot phase prior (reward shaping only; policy MLP outputs full actions directly).
        phase = 2.0 * math.pi * self.gait_hz * self._sim_time()
        s_p = math.sin(phase)
        c_p = math.cos(phase)
        ref_trot = np.array(
            [
                -0.65 * s_p,
                0.70 * max(0.0, c_p) - 0.20,
                -0.65 * s_p,
                0.70 * max(0.0, -c_p) - 0.20,
                0.65 * s_p,
                0.70 * max(0.0, -c_p) - 0.20,
                0.65 * s_p,
                0.70 * max(0.0, c_p) - 0.20,
            ],
            dtype=np.float32,
        )
        r_trot_prior = 1.8 * math.exp(-4.0 * float(np.mean((act - ref_trot) ** 2)))

        reward = (
            r_forward
            + r_alive
            + r_trot_prior
            - p_lateral
            - p_heading
            - p_tilt
            - p_height
            - p_smooth
            - p_energy
        )

        self._prev_action[:] = act

        fell = z_now < 0.038 or abs(roll) > 1.0 or abs(pitch) > 1.0
        if fell:
            reward -= 3.0

        terminated = fell
        truncated = self._steps >= self.max_steps
        info = {
            "x": x_now,
            "y": y_now,
            "z": z_now,
            "vx": vx_world,
            "roll": roll,
            "pitch": pitch,
            "yaw": yaw,
            "fell": fell,
            "nan": False,
        }
        return self._get_obs(), float(reward), terminated, truncated, info
