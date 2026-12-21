"""PPO trainer: SB3 + vectorized MuJoCo envs, metrics → SQLite, eval rollouts, checkpoints, exports."""
from __future__ import annotations

import json
import os
import time
import traceback
from typing import Any, Callable

import numpy as np

from .safejson import finite_or_none, sanitize_json


class StopTraining(Exception):
    pass


def make_env_factory(manifest: dict[str, Any], task_config: dict[str, Any], seed: int, domain_randomization: bool):
    from .env import BreadboxRoverEnv

    def _init():
        return BreadboxRoverEnv(manifest, task_config=task_config, seed=seed, domain_randomization=domain_randomization)

    return _init


def make_vec_env(manifest: dict[str, Any], task_config: dict[str, Any], n_envs: int, seed: int, domain_randomization: bool):
    from stable_baselines3.common.monitor import Monitor
    from stable_baselines3.common.vec_env import DummyVecEnv, SubprocVecEnv

    def factory(rank: int):
        inner = make_env_factory(manifest, task_config, seed + rank, domain_randomization)

        def _init():
            return Monitor(inner())

        return _init

    n = max(1, int(n_envs))
    if n == 1:
        return DummyVecEnv([factory(0)])
    return SubprocVecEnv([factory(i) for i in range(n)])


class TrainingCallback:
    """SB3 BaseCallback-compatible metrics/checkpoint/eval hook (created lazily to keep import light)."""

    @staticmethod
    def build(**kwargs):
        from stable_baselines3.common.callbacks import BaseCallback

        class _Callback(BaseCallback):
            def __init__(self):
                super().__init__()
                self.store = kwargs["store"]
                self.job_id = kwargs["job_id"]
                self.total_timesteps = kwargs["total_timesteps"]
                self.log_interval = kwargs["log_interval"]
                self.checkpoint_every = kwargs["checkpoint_every"]
                self.eval_every = kwargs["eval_every"]
                self.manifest = kwargs["manifest"]
                self.task_config = kwargs["task_config"]
                self.hyperparams = kwargs["hyperparams"]
                self.artifacts_dir = kwargs["artifacts_dir"]
                self.control_hz = kwargs["control_hz"]
                self.job_name = kwargs["job_name"]
                self.base_elapsed = float(kwargs.get("base_elapsed", 0.0) or 0.0)
                self.t0 = time.time()
                self.last_log_step = 0
                self.last_log_time = self.t0
                self.last_ckpt_step = 0
                self.last_eval_step = 0
                self.ep_reward: list[float] = []
                self.ep_len: list[float] = []
                self.ep_success: list[float] = []
                self.ep_brownout: list[float] = []
                self.ep_collision: list[float] = []
                self.cur_reward: dict[int, float] = {}
                self.cur_succ: dict[int, float] = {}
                self.cur_bo: dict[int, float] = {}
                self.cur_coll: dict[int, float] = {}
                self.latest_summary: dict[str, Any] = {}
                self.last_fps = 0.0

            def _on_step(self) -> bool:
                infos = self.locals.get("infos") or []
                for i, info in enumerate(infos):
                    if not isinstance(info, dict):
                        continue
                    self.cur_reward[i] = self.cur_reward.get(i, 0.0) + float(info.get("reward", 0.0) or 0.0)
                    self.cur_succ.setdefault(i, 0.0)
                    self.cur_bo.setdefault(i, 0.0)
                    self.cur_coll.setdefault(i, 0.0)
                    if info.get("brownout"):
                        self.cur_bo[i] = 1.0
                    if info.get("collision"):
                        self.cur_coll[i] = 1.0
                    if info.get("success"):
                        self.cur_succ[i] = 1.0
                    ep = info.get("episode")
                    if ep is not None:
                        self.ep_reward.append(float(ep.get("r", 0.0)))
                        self.ep_len.append(float(ep.get("l", 0.0)))
                        self.ep_success.append(self.cur_succ.get(i, 0.0))
                        self.ep_brownout.append(self.cur_bo.get(i, 0.0))
                        self.ep_collision.append(self.cur_coll.get(i, 0.0))
                        self.cur_reward[i] = 0.0
                        self.cur_succ[i] = 0.0
                        self.cur_bo[i] = 0.0
                        self.cur_coll[i] = 0.0
                        if len(self.ep_reward) > 200:
                            self.ep_reward = self.ep_reward[-200:]
                            self.ep_len = self.ep_len[-200:]
                            self.ep_success = self.ep_success[-200:]
                            self.ep_brownout = self.ep_brownout[-200:]
                            self.ep_collision = self.ep_collision[-200:]
                if self.store.stop_requested(self.job_id):
                    raise StopTraining()
                step = int(self.num_timesteps)
                # Periodic hooks only fire strictly before the final step; run_job performs the
                # final log/checkpoint/eval once after the last PPO update (avoiding duplicate
                # exports/evals and a stale pre-update final rollout).
                if step < self.total_timesteps:
                    if step - self.last_log_step >= self.log_interval:
                        self.log_metrics(step)
                    if step - self.last_ckpt_step >= self.checkpoint_every:
                        self.checkpoint(step, final=False)
                    if step - self.last_eval_step >= self.eval_every:
                        self.evaluate(step)
                return True

            def log_metrics(self, step: int) -> None:
                now = time.time()
                dt = max(1e-6, now - self.last_log_time)
                if step > self.last_log_step:
                    self.last_fps = (step - self.last_log_step) / dt
                elif self.last_fps <= 0:
                    self.last_fps = step / max(1e-6, now - self.t0)
                fps = self.last_fps
                def mean(xs):
                    return float(np.mean(xs)) if xs else None
                # SB3 logger values (policy_loss etc.) are available via self.model.logger.name_to_value
                def tv(key: str):
                    try:
                        v = self.model.logger.name_to_value.get(key)
                        return float(v) if v is not None else None
                    except Exception:  # noqa: BLE001
                        return None
                # Until the first episode finishes, report the in-progress episode reward so
                # the live metrics stream is populated from the first log interval.
                mean_reward = mean(self.ep_reward[-50:])
                if mean_reward is None and self.cur_reward:
                    mean_reward = mean(list(self.cur_reward.values()))
                success_rate = mean(self.ep_success[-50:])
                if success_rate is None and self.cur_succ:
                    success_rate = mean(list(self.cur_succ.values()))
                brownout_rate = mean(self.ep_brownout[-50:])
                if brownout_rate is None and self.cur_bo:
                    brownout_rate = mean(list(self.cur_bo.values()))
                collision_rate = mean(self.ep_collision[-50:])
                if collision_rate is None and self.cur_coll:
                    collision_rate = mean(list(self.cur_coll.values()))
                # SB3 2.x logs the PPO actor loss as train/policy_gradient_loss (older: train/policy_loss).
                policy_loss = tv("train/policy_gradient_loss")
                if policy_loss is None:
                    policy_loss = tv("train/policy_loss")
                m = {
                    "mean_reward": finite_or_none(mean_reward),
                    "success_rate": finite_or_none(success_rate),
                    "brownout_rate": finite_or_none(brownout_rate),
                    "collision_rate": finite_or_none(collision_rate),
                    "fps": finite_or_none(fps),
                    "policy_loss": finite_or_none(policy_loss),
                    "value_loss": finite_or_none(tv("train/value_loss")),
                    "entropy": finite_or_none(tv("train/entropy_loss")),
                    "approx_kl": finite_or_none(tv("train/approx_kl")),
                    "episode_len": finite_or_none(mean(self.ep_len[-50:])),
                }
                self.store.add_metric(self.job_id, step, m)
                self.latest_summary = {k: v for k, v in m.items() if v is not None}
                progress = min(1.0, step / max(1, self.total_timesteps))
                self.store.update_job(
                    self.job_id,
                    step=step,
                    progress=progress,
                    elapsed_s=self.base_elapsed + (now - self.t0),
                    latest_reward=m["mean_reward"],
                    success_rate=m["success_rate"],
                    brownout_rate=m["brownout_rate"],
                    collision_rate=m["collision_rate"],
                    fps=fps,
                )
                self.last_log_step = step
                self.last_log_time = now

            def checkpoint(self, step: int, final: bool) -> None:
                from .export import export_policy_artifacts

                ckpt_dir = self.store.checkpoints_dir(self.job_id)
                path = ckpt_dir / f"ckpt_{step}.zip"
                try:
                    self.model.save(str(path))
                except Exception as e:  # noqa: BLE001
                    self.store.add_log(self.job_id, f"checkpoint save failed at {step}: {e}")
                    return
                self.store.add_checkpoint(self.job_id, step, str(path), is_final=final)
                try:
                    info = export_policy_artifacts(
                        self.model,
                        self.manifest,
                        self.task_config,
                        self.artifacts_dir,
                        job_name=self.job_name,
                        trained_steps=step,
                        control_hz=self.control_hz,
                    )
                    summary = {"export": {"onnx_bytes": info["onnx"]["size_bytes"], "weights_params": info["weights"]["total_params"], "approx_bytes": info["weights"]["approx_bytes"], "hidden": info["policy_spec"].get("hidden")}}
                    self.store.update_job(self.job_id, summary=json.dumps(summary))
                    self.store.add_log(self.job_id, f"checkpoint + export at step {step} (onnx {info['onnx']['size_bytes']} B, weights {info['weights']['total_params']} params)")
                except Exception as e:  # noqa: BLE001
                    self.store.add_log(self.job_id, f"artifact export failed at {step}: {e}")
                self.last_ckpt_step = step

            def evaluate(self, step: int) -> None:
                from .env import BreadboxRoverEnv

                try:
                    eval_env = BreadboxRoverEnv(self.manifest, task_config=self.task_config, seed=12345, domain_randomization=False, rollout=True)
                    obs, _ = eval_env.reset(seed=12345)
                    done = False
                    total_r = 0.0
                    info: dict[str, Any] = {}
                    max_eval = max(1, min(int(self.task_config.get("max_steps", 600)), 2000))
                    steps = 0
                    while not done and steps < max_eval:
                        action, _ = self.model.predict(obs, deterministic=True)
                        action = np.asarray(action, dtype=np.float32).reshape(-1)[:2]
                        obs, r, term, trunc, info = eval_env.step(action)
                        total_r += float(r)
                        done = bool(term or trunc)
                        steps += 1
                    rollout = sanitize_json({
                        "job_id": self.job_id,
                        "step": int(step),
                        "task": self.task_config.get("id"),
                        "goal": self.task_config.get("goal", [2.0, 0.0]),
                        "frames": eval_env.rollout_frames,
                        "meta": {
                            "reward": round(total_r, 3),
                            "success": bool(info.get("success")),
                            "collision_count": int(info.get("collision_count", 0)),
                            "brownout_count": int(info.get("brownout_count", 0)),
                            "goal_dist": round(float(info.get("goal_dist", 0.0)), 3),
                            "x": round(float(info.get("x", 0.0)), 3),
                            "y": round(float(info.get("y", 0.0)), 3),
                            "steps": steps,
                        },
                    })
                    tmp = self.store.rollout_path(self.job_id).with_suffix(".tmp")
                    tmp.write_text(json.dumps(rollout, allow_nan=False), encoding="utf-8")
                    os.replace(tmp, self.store.rollout_path(self.job_id))
                    # Surface the deterministic evaluation rollout in the job summary so
                    # clients/agents that only read job status see real reward/success.
                    self.store.update_job(
                        self.job_id,
                        latest_reward=finite_or_none(rollout["meta"]["reward"]),
                        success_rate=1.0 if rollout["meta"]["success"] else 0.0,
                        collision_rate=1.0 if int(rollout["meta"].get("collision_count", 0)) > 0 else 0.0,
                        brownout_rate=1.0 if int(rollout["meta"].get("brownout_count", 0)) > 0 else 0.0,
                    )
                    self.store.add_log(self.job_id, f"eval @ {step}: reward {rollout['meta']['reward']} success={rollout['meta']['success']} x={rollout['meta']['x']} goal_dist={rollout['meta']['goal_dist']}")
                except Exception as e:  # noqa: BLE001
                    self.store.add_log(self.job_id, f"eval failed at {step}: {e}")
                self.last_eval_step = step

        return _Callback()


def run_job(job_id: str, store, resume: bool = False) -> None:
    job = store.get_job(job_id)
    if not job:
        return
    started = time.time()
    base_elapsed = float(job.get("elapsed_s") or 0.0)
    vec = None
    try:
        manifest = job["manifest"]
        task_config = job["task_config"]
        hp = job["hyperparams"]
        total = int(hp.get("total_timesteps", 20000))
        n_envs = int(hp.get("n_envs", 4))
        seed = int(hp.get("seed", 0))
        domain_randomization = bool(hp.get("domain_randomization", True))
        control_hz = int(hp.get("control_hz", 20))
        if store.stop_requested(job_id):
            store.update_job(job_id, status="paused", finished_at=time.time(), stop_requested=False)
            store.add_log(job_id, "worker exited before training: stop was requested while queued")
            return
        store.update_job(job_id, status="running", started_at=job.get("started_at") or started, finished_at=None, error=None, worker_pid=os.getpid(), device="cpu")
        store.add_log(job_id, f"worker started (pid {os.getpid()}, resume={resume}, total_timesteps={total}, n_envs={n_envs})")

        from stable_baselines3 import PPO
        import torch.nn as nn

        vec = make_vec_env(manifest, task_config, n_envs, seed, domain_randomization)
        ckpts = store.get_checkpoints(job_id)
        ckpt_path = ckpts[-1]["path"] if (resume and ckpts and os.path.exists(ckpts[-1]["path"])) else None
        if ckpt_path:
            model = PPO.load(ckpt_path, env=vec, device="cpu")
            store.add_log(job_id, f"resumed from {os.path.basename(ckpt_path)} at step {int(model.num_timesteps)}")
        else:
            n_steps = int(hp.get("n_steps", 256))
            batch_size = int(hp.get("batch_size", 256))
            rollout_size = max(2, n_steps * n_envs)
            batch_size = max(2, min(rollout_size, batch_size))
            if rollout_size % batch_size != 0:
                # SB3 splits each rollout into minibatches; snap to a real divisor so the
                # final minibatch is not silently truncated.
                for cand in range(batch_size, 1, -1):
                    if rollout_size % cand == 0:
                        batch_size = cand
                        break
            model = PPO(
                "MlpPolicy",
                vec,
                learning_rate=float(hp.get("learning_rate", 3e-4)),
                n_steps=n_steps,
                batch_size=batch_size,
                n_epochs=int(hp.get("n_epochs", 4)),
                gamma=0.99,
                gae_lambda=0.95,
                clip_range=0.2,
                ent_coef=float(hp.get("ent_coef", 0.0)),
                vf_coef=0.5,
                max_grad_norm=0.5,
                seed=seed,
                verbose=0,
                device="cpu",
                policy_kwargs=dict(net_arch=dict(pi=[64, 64], vf=[64, 64]), activation_fn=nn.Tanh),
            )
        remaining = max(0, total - int(model.num_timesteps))
        log_interval = int(hp.get("log_interval", max(256, min(2048, n_envs * 128))))
        checkpoint_every = int(hp.get("checkpoint_every", max(2048, total // 4)))
        eval_every = int(hp.get("eval_every", max(1024, total // 6)))
        cb = TrainingCallback.build(
            store=store,
            job_id=job_id,
            total_timesteps=total,
            log_interval=log_interval,
            checkpoint_every=checkpoint_every,
            eval_every=eval_every,
            manifest=manifest,
            task_config=task_config,
            hyperparams=hp,
            artifacts_dir=str(store.artifacts_dir(job_id)),
            control_hz=control_hz,
            job_name=job["name"],
            base_elapsed=base_elapsed,
        )
        stopped = False
        try:
            model.learn(total_timesteps=remaining, callback=cb, reset_num_timesteps=False, progress_bar=False)
        except StopTraining:
            stopped = True
        final_step = int(model.num_timesteps)
        cb.log_metrics(final_step)
        cb.checkpoint(final_step, final=True)
        cb.evaluate(final_step)
        elapsed_total = base_elapsed + (time.time() - started)
        if stopped:
            store.update_job(job_id, status="paused", step=final_step, progress=min(1.0, final_step / max(1, total)), elapsed_s=elapsed_total, finished_at=time.time())
            store.add_log(job_id, f"stopped gracefully at step {final_step}; latest checkpoint saved")
        else:
            store.update_job(job_id, status="completed", step=final_step, progress=1.0, elapsed_s=elapsed_total, finished_at=time.time())
            store.add_log(job_id, f"training completed at step {final_step} in {elapsed_total:.1f}s")
    except Exception as e:  # noqa: BLE001
        store.update_job(job_id, status="failed", error=f"{type(e).__name__}: {e}", finished_at=time.time(), elapsed_s=base_elapsed + (time.time() - started))
        store.add_log(job_id, "FAILED: " + traceback.format_exc()[-1800:])
    finally:
        try:
            if vec is not None:
                vec.close()
        except Exception:  # noqa: BLE001
            pass
