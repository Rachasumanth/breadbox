"""WebSocket streaming of live metrics, logs, status and rollouts for a job."""
from __future__ import annotations

import asyncio
import json
import os
import time
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from .safejson import sanitize_json

TERMINAL = ("completed", "failed")


async def stream_job(websocket: WebSocket, job_id: str, store, owner_id: str | None = None) -> None:
    await websocket.accept()
    job = store.get_job(job_id, include_manifest=False, owner_id=owner_id)
    if not job:
        await websocket.send_json({"type": "error", "message": "Job not found"})
        await websocket.close(code=4404)
        return

    async def send(payload: dict[str, Any]) -> bool:
        try:
            await websocket.send_json(payload)
            return True
        except Exception:  # noqa: BLE001
            return False

    await send({"type": "status", "job": job})
    last_status_job = job
    last_metric_id = 0
    last_log_id = 0
    existing = store.get_metrics(job_id, after_id=0, limit=5000)
    if existing:
        last_metric_id = existing[-1]["id"]
        await send({"type": "metrics", "points": existing})
    logs = store.get_logs(job_id, after_id=0, limit=500)
    if logs:
        last_log_id = logs[-1]["id"]
        await send({"type": "logs", "lines": logs})
    rollout_path = store.rollout_path(job_id)
    last_rollout_mtime = 0.0

    def read_rollout() -> dict[str, Any] | None:
        try:
            # Starlette's send_json allows NaN/Infinity, which browsers reject; sanitise first.
            return sanitize_json(json.loads(rollout_path.read_text(encoding="utf-8")))
        except Exception:  # noqa: BLE001
            return None

    if rollout_path.exists():
        last_rollout_mtime = rollout_path.stat().st_mtime
        ro = read_rollout()
        if ro is not None:
            await send({"type": "rollout", "rollout": ro})

    try:
        while True:
            # wait up to 250 ms for client messages (also lets us notice disconnects)
            try:
                raw = await asyncio.wait_for(websocket.receive_text(), timeout=0.25)
                if raw == "ping":
                    await send({"type": "pong", "ts": time.time()})
            except asyncio.TimeoutError:
                pass
            except WebSocketDisconnect:
                break

            job = store.get_job(job_id, include_manifest=False, owner_id=owner_id)
            if job is None:
                await send({"type": "error", "message": "Job disappeared"})
                break
            # Poll frequently for metrics, but only broadcast status when something
            # actually changed; unchanged 4 Hz snapshots needlessly saturate WS proxies.
            if job != last_status_job:
                await send({"type": "status", "job": job})
                last_status_job = job

            new_metrics = store.get_metrics(job_id, after_id=last_metric_id, limit=1000)
            if new_metrics:
                last_metric_id = new_metrics[-1]["id"]
                await send({"type": "metrics", "points": new_metrics})

            new_logs = store.get_logs(job_id, after_id=last_log_id, limit=200)
            if new_logs:
                last_log_id = new_logs[-1]["id"]
                await send({"type": "logs", "lines": new_logs})

            if rollout_path.exists():
                mt = rollout_path.stat().st_mtime
                if mt != last_rollout_mtime:
                    last_rollout_mtime = mt
                    ro = read_rollout()
                    if ro is not None:
                        await send({"type": "rollout", "rollout": ro})

            if job["status"] in TERMINAL:
                # final flush then close so reconnecting clients can just fetch the job
                new_metrics = store.get_metrics(job_id, after_id=last_metric_id, limit=1000)
                if new_metrics:
                    await send({"type": "metrics", "points": new_metrics})
                if rollout_path.exists():
                    mt = rollout_path.stat().st_mtime
                    if mt != last_rollout_mtime:
                        last_rollout_mtime = mt
                        ro = read_rollout()
                        if ro is not None:
                            await send({"type": "rollout", "rollout": ro})
                await send({"type": "done", "job": job})
                await asyncio.sleep(0.05)
                break
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001
        pass
    finally:
        try:
            await websocket.close()
        except Exception:  # noqa: BLE001
            pass
