"""SQLite (WAL) job store for the detached RL engine."""
from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from .safejson import finite_or_none, sanitize_json

DEFAULT_DATA_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data"))
DEFAULT_OWNER_ID = "local"
ACTIVE_STATUSES = ("queued", "running")
TERMINAL = ("completed", "failed")

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'local',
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
JOB_FIELDS = {
    "owner_id", "name", "status", "task", "preset", "created_at", "started_at", "finished_at",
    "updated_at", "total_steps", "step", "progress", "elapsed_s", "hyperparams", "task_config",
    "manifest", "prompt", "error", "stop_requested", "worker_pid", "latest_reward", "success_rate",
    "brownout_rate", "collision_rate", "fps", "device", "summary", "resumed_from",
}


class WorkerCapacityError(RuntimeError):
    """Raised when the global detached-worker capacity is already reserved."""


class JobStateError(RuntimeError):
    """Raised when a job changes to an incompatible state during a transition."""


def _row_to_job(row: sqlite3.Row, include_manifest: bool = True) -> dict[str, Any]:
    d = dict(row)
    for k in JSON_FIELDS:
        if k in d and isinstance(d[k], str):
            try:
                d[k] = json.loads(d[k])
            except Exception:  # noqa: BLE001
                pass
    d["stop_requested"] = bool(d.get("stop_requested"))
    # Legacy rows (or direct inserts) can contain non-finite REAL values; keep the API JSON-safe.
    for k in ("latest_reward", "success_rate", "brownout_rate", "collision_rate", "fps"):
        if k in d and d[k] is not None:
            d[k] = finite_or_none(d[k])
    for k in ("progress", "elapsed_s"):
        if k in d and d[k] is not None and finite_or_none(d[k]) is None:
            d[k] = 0.0
    if not include_manifest:
        d.pop("manifest", None)
    return d


class JobStore:
    """A small SQLite store with one connection per process and serialized access.

    FastAPI executes sync endpoints in worker threads while WebSockets use the event-loop
    thread. SQLite connections must therefore not be shared without a lock. Detached
    training processes have their own JobStore (and connection), with WAL allowing the
    API and workers to coexist.
    """

    def __init__(self, data_dir: str | None = None):
        self.data_dir = Path(data_dir or os.environ.get("BREADBOX_RL_DATA", DEFAULT_DATA_DIR)).resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        (self.data_dir / "jobs").mkdir(exist_ok=True)
        self.db_path = self.data_dir / "jobs.db"
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._conn.execute("PRAGMA busy_timeout=15000")
        self._closed = False
        self._init_db()

    def _init_db(self) -> None:
        with self._lock:
            self._conn.executescript(SCHEMA)
            # Serialize the schema check with other API/worker processes that may start
            # simultaneously. Existing databases gain a safe local-owner default.
            try:
                self._conn.execute("BEGIN IMMEDIATE")
                columns = {row["name"] for row in self._conn.execute("PRAGMA table_info(jobs)")}
                if "owner_id" not in columns:
                    self._conn.execute("ALTER TABLE jobs ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local'")
                self._conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_owner ON jobs(owner_id, created_at)")
                self._conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, updated_at)")
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise

    def close(self) -> None:
        with self._lock:
            if not self._closed:
                self._conn.close()
                self._closed = True

    def __del__(self) -> None:
        try:
            self.close()
        except Exception:  # noqa: BLE001
            pass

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

    @staticmethod
    def _active_count(conn: sqlite3.Connection) -> int:
        row = conn.execute("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')").fetchone()
        return int(row["n"])

    def active_worker_count(self) -> int:
        with self._lock:
            return self._active_count(self._conn)

    def create_job(
        self,
        name: str,
        task_config: dict[str, Any],
        hyperparams: dict[str, Any],
        manifest: dict[str, Any],
        prompt: str | None = None,
        owner_id: str = DEFAULT_OWNER_ID,
        max_workers: int | None = None,
    ) -> dict[str, Any]:
        job_id = "rl_" + uuid.uuid4().hex[:12]
        now = time.time()
        with self._lock:
            try:
                # BEGIN IMMEDIATE makes the count + queued-row insertion an atomic
                # reservation even when multiple API processes share the database.
                self._conn.execute("BEGIN IMMEDIATE")
                if max_workers is not None and self._active_count(self._conn) >= max_workers:
                    raise WorkerCapacityError(f"RL worker capacity reached ({max_workers})")
                self._conn.execute(
                    """INSERT INTO jobs (id, owner_id, name, status, task, preset, created_at, updated_at, total_steps, hyperparams, task_config, manifest, prompt, device)
                       VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        job_id,
                        owner_id,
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
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise
        job = self.get_job(job_id)
        assert job is not None
        return job

    def get_job(self, job_id: str, include_manifest: bool = True, owner_id: str | None = None) -> dict[str, Any] | None:
        with self._lock:
            if owner_id is None:
                row = self._conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
            else:
                row = self._conn.execute("SELECT * FROM jobs WHERE id = ? AND owner_id = ?", (job_id, owner_id)).fetchone()
        return _row_to_job(row, include_manifest) if row else None

    def list_active_jobs(self, limit: int = 1000) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM jobs WHERE status IN ('queued', 'running') ORDER BY created_at ASC LIMIT ?", (limit,)
            ).fetchall()
        return [_row_to_job(row, include_manifest=False) for row in rows]

    def active_counts(self) -> dict[str, int]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT status, COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running') GROUP BY status"
            ).fetchall()
        return {str(r["status"]): int(r["n"]) for r in rows}

    def list_jobs(self, limit: int = 50, owner_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            if owner_id is None:
                rows = self._conn.execute("SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM jobs WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?", (owner_id, limit)
                ).fetchall()
        return [_row_to_job(row, include_manifest=False) for row in rows]

    @staticmethod
    def _encode_fields(fields: dict[str, Any]) -> tuple[list[str], list[Any]]:
        cols = []
        vals = []
        for k, v in fields.items():
            if k in JSON_FIELDS and not isinstance(v, str):
                v = json.dumps(v)
            if isinstance(v, bool):
                v = 1 if v else 0
            elif isinstance(v, float) and finite_or_none(v) is None:
                # NaN/Inf would break strict JSON responses and SQLite comparisons.
                v = None
            cols.append(f"{k} = ?")
            vals.append(v)
        return cols, vals

    def update_job(self, job_id: str, **fields: Any) -> None:
        if not fields:
            return
        unknown = set(fields) - JOB_FIELDS
        if unknown:
            raise ValueError(f"Unknown job fields: {sorted(unknown)}")
        fields["updated_at"] = time.time()
        cols, vals = self._encode_fields(fields)
        vals.append(job_id)
        with self._lock, self._conn:
            self._conn.execute(f"UPDATE jobs SET {', '.join(cols)} WHERE id = ?", vals)

    def update_job_if_active(self, job_id: str, **fields: Any) -> bool:
        """Update a job only while it is still queued/running.

        Used by the stale-worker reaper and stop fallback so a late reaper can never
        overwrite a terminal status written concurrently by the worker itself.
        """
        if not fields:
            return False
        unknown = set(fields) - JOB_FIELDS
        if unknown:
            raise ValueError(f"Unknown job fields: {sorted(unknown)}")
        fields["updated_at"] = time.time()
        cols, vals = self._encode_fields(fields)
        vals.append(job_id)
        with self._lock, self._conn:
            cur = self._conn.execute(
                f"UPDATE jobs SET {', '.join(cols)} WHERE id = ? AND status IN ('queued', 'running')", vals
            )
            return cur.rowcount > 0

    def prepare_resume(self, job_id: str, owner_id: str, max_workers: int | None = None) -> dict[str, Any] | None:
        """Atomically validate and reserve capacity for a paused/failed job."""
        with self._lock:
            try:
                self._conn.execute("BEGIN IMMEDIATE")
                row = self._conn.execute("SELECT * FROM jobs WHERE id = ? AND owner_id = ?", (job_id, owner_id)).fetchone()
                if not row:
                    self._conn.rollback()
                    return None
                if row["status"] not in ("paused", "failed"):
                    raise JobStateError(f"Job is {row['status']}; only paused/failed jobs can be resumed")
                if max_workers is not None and self._active_count(self._conn) >= max_workers:
                    raise WorkerCapacityError(f"RL worker capacity reached ({max_workers})")
                now = time.time()
                self._conn.execute(
                    "UPDATE jobs SET status = 'queued', stop_requested = 0, error = NULL, finished_at = NULL, updated_at = ? WHERE id = ?",
                    (now, job_id),
                )
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise
        return self.get_job(job_id, include_manifest=False, owner_id=owner_id)

    def request_stop(self, job_id: str, owner_id: str | None = None) -> dict[str, Any] | None:
        with self._lock, self._conn:
            if owner_id is None:
                row = self._conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
            else:
                row = self._conn.execute("SELECT * FROM jobs WHERE id = ? AND owner_id = ?", (job_id, owner_id)).fetchone()
            if not row:
                return None
            if row["status"] in ACTIVE_STATUSES:
                now = time.time()
                if row["status"] == "queued":
                    # Conditional so a concurrently finishing worker's terminal status is never clobbered.
                    self._conn.execute(
                        "UPDATE jobs SET stop_requested = 1, status = 'paused', finished_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'",
                        (now, now, job_id),
                    )
                else:
                    self._conn.execute(
                        "UPDATE jobs SET stop_requested = 1, updated_at = ? WHERE id = ? AND status = 'running'",
                        (now, job_id),
                    )
        return self.get_job(job_id, include_manifest=False, owner_id=owner_id)

    def delete_job(self, job_id: str, owner_id: str | None = None) -> bool:
        with self._lock:
            try:
                self._conn.execute("BEGIN IMMEDIATE")
                if owner_id is None:
                    row = self._conn.execute("SELECT id FROM jobs WHERE id = ?", (job_id,)).fetchone()
                else:
                    row = self._conn.execute("SELECT id FROM jobs WHERE id = ? AND owner_id = ?", (job_id, owner_id)).fetchone()
                if not row:
                    self._conn.rollback()
                    return False
                self._conn.execute("DELETE FROM metrics WHERE job_id = ?", (job_id,))
                self._conn.execute("DELETE FROM checkpoints WHERE job_id = ?", (job_id,))
                self._conn.execute("DELETE FROM logs WHERE job_id = ?", (job_id,))
                self._conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
                self._conn.commit()
                return True
            except Exception:
                self._conn.rollback()
                raise

    def stop_requested(self, job_id: str) -> bool:
        with self._lock:
            row = self._conn.execute("SELECT stop_requested FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return bool(row and row["stop_requested"])

    def reset_stop(self, job_id: str) -> None:
        with self._lock, self._conn:
            self._conn.execute("UPDATE jobs SET stop_requested = 0 WHERE id = ?", (job_id,))

    # ── metrics ──────────────────────────────────────────────────────────────

    def add_metric(self, job_id: str, step: int, m: dict[str, Any]) -> int:
        with self._lock, self._conn:
            cur = self._conn.execute(
                """INSERT INTO metrics (job_id, step, ts, mean_reward, success_rate, brownout_rate, collision_rate, fps, policy_loss, value_loss, entropy, approx_kl, episode_len)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    job_id,
                    int(step),
                    time.time(),
                    finite_or_none(m.get("mean_reward")),
                    finite_or_none(m.get("success_rate")),
                    finite_or_none(m.get("brownout_rate")),
                    finite_or_none(m.get("collision_rate")),
                    finite_or_none(m.get("fps")),
                    finite_or_none(m.get("policy_loss")),
                    finite_or_none(m.get("value_loss")),
                    finite_or_none(m.get("entropy")),
                    finite_or_none(m.get("approx_kl")),
                    finite_or_none(m.get("episode_len")),
                ),
            )
            return int(cur.lastrowid)

    def get_metrics(self, job_id: str, after_id: int = 0, limit: int = 2000) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM metrics WHERE job_id = ? AND id > ? ORDER BY id ASC LIMIT ?", (job_id, after_id, limit)
            ).fetchall()
        return [sanitize_json(dict(r)) for r in rows]

    # ── checkpoints / logs ───────────────────────────────────────────────────

    def add_checkpoint(self, job_id: str, step: int, path: str, is_final: bool = False) -> None:
        with self._lock, self._conn:
            row = self._conn.execute(
                "SELECT id FROM checkpoints WHERE job_id = ? AND step = ? ORDER BY id DESC LIMIT 1", (job_id, int(step))
            ).fetchone()
            if row:
                self._conn.execute(
                    "UPDATE checkpoints SET path = ?, ts = ?, is_final = MAX(is_final, ?) WHERE id = ?",
                    (path, time.time(), 1 if is_final else 0, row["id"]),
                )
            else:
                self._conn.execute(
                    "INSERT INTO checkpoints (job_id, step, path, ts, is_final) VALUES (?, ?, ?, ?, ?)",
                    (job_id, int(step), path, time.time(), 1 if is_final else 0),
                )

    def get_checkpoints(self, job_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM checkpoints WHERE job_id = ? ORDER BY step ASC, id ASC", (job_id,)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            try:
                d["exists"] = os.path.exists(d["path"])
                d["size_bytes"] = os.path.getsize(d["path"]) if d["exists"] else 0
            except OSError:
                d["exists"] = False
                d["size_bytes"] = 0
            out.append(d)
        return out

    def add_log(self, job_id: str, line: str) -> None:
        with self._lock, self._conn:
            self._conn.execute("INSERT INTO logs (job_id, ts, line) VALUES (?, ?, ?)", (job_id, time.time(), line[:2000]))

    def get_logs(self, job_id: str, after_id: int = 0, limit: int = 500) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM logs WHERE job_id = ? AND id > ? ORDER BY id ASC LIMIT ?", (job_id, after_id, limit)
            ).fetchall()
        return [dict(r) for r in rows]


def get_store() -> JobStore:
    return JobStore()
