"""SQLite (WAL) job store for the detached RL engine."""
from __future__ import annotations

import json
import os
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any

DEFAULT_DATA_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  task TEXT NOT NULL,
  preset TEXT NOT NULL,
  created_at REAL NOT NULL,
  started_at REAL,
  finished_at REAL,
  updated_at REAL NOT NULL,
  total_steps INTEGER NOT NULL DEFAULT 0,
  step INTEGER NOT NULL DEFAULT 0,
  progress REAL NOT NULL DEFAULT 0,
  elapsed_s REAL NOT NULL DEFAULT 0,
  hyperparams TEXT NOT NULL,
  task_config TEXT NOT NULL,
  manifest TEXT NOT NULL,
  prompt TEXT,
  error TEXT,
  stop_requested INTEGER NOT NULL DEFAULT 0,
  worker_pid INTEGER,
  latest_reward REAL,
  success_rate REAL,
  brownout_rate REAL,
  collision_rate REAL,
  fps REAL,
  device TEXT,
  summary TEXT,
  resumed_from TEXT
);
CREATE TABLE IF NOT EXISTS metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  step INTEGER NOT NULL,
  ts REAL NOT NULL,
  mean_reward REAL,
  success_rate REAL,
  brownout_rate REAL,
  collision_rate REAL,
  fps REAL,
  policy_loss REAL,
  value_loss REAL,
  entropy REAL,
  approx_kl REAL,
  episode_len REAL
);
CREATE INDEX IF NOT EXISTS idx_metrics_job ON metrics(job_id, id);
CREATE TABLE IF NOT EXISTS checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  step INTEGER NOT NULL,
  path TEXT NOT NULL,
  ts REAL NOT NULL,
  is_final INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  ts REAL NOT NULL,
  line TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_job ON logs(job_id, id);
"""

JSON_FIELDS = ("hyperparams", "task_config", "manifest")
TERMINAL = ("completed", "failed")


def _row_to_job(row: sqlite3.Row, include_manifest: bool = True) -> dict[str, Any]:
    d = dict(row)
    for k in JSON_FIELDS:
        if k in d and isinstance(d[k], str):
            try:
                d[k] = json.loads(d[k])
            except Exception:  # noqa: BLE001
                pass
    d["stop_requested"] = bool(d.get("stop_requested"))
    if not include_manifest:
        d.pop("manifest", None)
    return d


class JobStore:
    def __init__(self, data_dir: str | None = None):
        self.data_dir = Path(data_dir or os.environ.get("BREADBOX_RL_DATA", DEFAULT_DATA_DIR)).resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        (self.data_dir / "jobs").mkdir(exist_ok=True)
        self.db_path = self.data_dir / "jobs.db"
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA busy_timeout=15000")
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(SCHEMA)

    # ── paths ────────────────────────────────────────────────────────────────

    def job_dir(self, job_id: str) -> Path:
        d = self.data_dir / "jobs" / job_id
        d.mkdir(parents=True, exist_ok=True)
        return d

    def artifacts_dir(self, job_id: str) -> Path:
        d = self.job_dir(job_id) / "artifacts"
        d.mkdir(parents=True, exist_ok=True)
        return d

    def checkpoints_dir(self, job_id: str) -> Path:
        d = self.job_dir(job_id) / "checkpoints"
        d.mkdir(parents=True, exist_ok=True)
        return d

    def rollout_path(self, job_id: str) -> Path:
        return self.job_dir(job_id) / "rollout.json"

    def log_path(self, job_id: str) -> Path:
        return self.job_dir(job_id) / "worker.log"

    # ── jobs ─────────────────────────────────────────────────────────────────

    def create_job(self, name: str, task_config: dict[str, Any], hyperparams: dict[str, Any], manifest: dict[str, Any], prompt: str | None = None) -> dict[str, Any]:
        job_id = "rl_" + uuid.uuid4().hex[:12]
        now = time.time()
        with self._connect() as conn:
            conn.execute(
                """INSERT INTO jobs (id, name, status, task, preset, created_at, updated_at, total_steps, hyperparams, task_config, manifest, prompt, device)
                   VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    job_id,
                    name,
                    task_config.get("name", task_config.get("id", "task")),
                    task_config.get("id", "obstacle_avoidance"),
                    now,
                    now,
                    int(hyperparams.get("total_timesteps", 20000)),
                    json.dumps(hyperparams),
                    json.dumps(task_config),
                    json.dumps(manifest),
                    prompt,
                    hyperparams.get("device", "cpu"),
                ),
            )
        job = self.get_job(job_id)
        assert job is not None
        return job

    def get_job(self, job_id: str, include_manifest: bool = True) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return _row_to_job(row, include_manifest) if row else None

    def list_jobs(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
        out = []
        for r in rows:
            d = _row_to_job(r, include_manifest=False)
            out.append(d)
        return out

    def update_job(self, job_id: str, **fields: Any) -> None:
        if not fields:
            return
        fields["updated_at"] = time.time()
        cols = []
        vals = []
        for k, v in fields.items():
            if k in JSON_FIELDS and not isinstance(v, str):
                v = json.dumps(v)
            if isinstance(v, bool):
                v = 1 if v else 0
            cols.append(f"{k} = ?")
            vals.append(v)
        vals.append(job_id)
        with self._connect() as conn:
            conn.execute(f"UPDATE jobs SET {', '.join(cols)} WHERE id = ?", vals)

    def request_stop(self, job_id: str) -> dict[str, Any] | None:
        job = self.get_job(job_id, include_manifest=False)
        if not job:
            return None
        with self._connect() as conn:
            conn.execute("UPDATE jobs SET stop_requested = 1, updated_at = ? WHERE id = ?", (time.time(), job_id))
            if job["status"] == "queued":
                conn.execute("UPDATE jobs SET status = 'paused', finished_at = ?, updated_at = ? WHERE id = ?", (time.time(), time.time(), job_id))
        return self.get_job(job_id, include_manifest=False)

    def stop_requested(self, job_id: str) -> bool:
        with self._connect() as conn:
            row = conn.execute("SELECT stop_requested FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return bool(row and row["stop_requested"])

    def reset_stop(self, job_id: str) -> None:
        with self._connect() as conn:
            conn.execute("UPDATE jobs SET stop_requested = 0 WHERE id = ?", (job_id,))

    # ── metrics ──────────────────────────────────────────────────────────────

    def add_metric(self, job_id: str, step: int, m: dict[str, Any]) -> int:
        with self._connect() as conn:
            cur = conn.execute(
                """INSERT INTO metrics (job_id, step, ts, mean_reward, success_rate, brownout_rate, collision_rate, fps, policy_loss, value_loss, entropy, approx_kl, episode_len)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    job_id,
                    int(step),
                    time.time(),
                    m.get("mean_reward"),
                    m.get("success_rate"),
                    m.get("brownout_rate"),
                    m.get("collision_rate"),
                    m.get("fps"),
                    m.get("policy_loss"),
                    m.get("value_loss"),
                    m.get("entropy"),
                    m.get("approx_kl"),
                    m.get("episode_len"),
                ),
            )
            return int(cur.lastrowid)

    def get_metrics(self, job_id: str, after_id: int = 0, limit: int = 2000) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM metrics WHERE job_id = ? AND id > ? ORDER BY id ASC LIMIT ?", (job_id, after_id, limit)).fetchall()
        return [dict(r) for r in rows]

    # ── checkpoints / logs ───────────────────────────────────────────────────

    def add_checkpoint(self, job_id: str, step: int, path: str, is_final: bool = False) -> None:
        with self._connect() as conn:
            row = conn.execute("SELECT id FROM checkpoints WHERE job_id = ? AND step = ? ORDER BY id DESC LIMIT 1", (job_id, int(step))).fetchone()
            if row:
                conn.execute("UPDATE checkpoints SET path = ?, ts = ?, is_final = MAX(is_final, ?) WHERE id = ?", (path, time.time(), 1 if is_final else 0, row["id"]))
            else:
                conn.execute("INSERT INTO checkpoints (job_id, step, path, ts, is_final) VALUES (?, ?, ?, ?, ?)", (job_id, int(step), path, time.time(), 1 if is_final else 0))

    def get_checkpoints(self, job_id: str) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM checkpoints WHERE job_id = ? ORDER BY step ASC, id ASC", (job_id,)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["exists"] = os.path.exists(d["path"])
            d["size_bytes"] = os.path.getsize(d["path"]) if d["exists"] else 0
            out.append(d)
        return out

    def add_log(self, job_id: str, line: str) -> None:
        with self._connect() as conn:
            conn.execute("INSERT INTO logs (job_id, ts, line) VALUES (?, ?, ?)", (job_id, time.time(), line[:2000]))

    def get_logs(self, job_id: str, after_id: int = 0, limit: int = 500) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM logs WHERE job_id = ? AND id > ? ORDER BY id ASC LIMIT ?", (job_id, after_id, limit)).fetchall()
        return [dict(r) for r in rows]


def get_store() -> JobStore:
    return JobStore()
