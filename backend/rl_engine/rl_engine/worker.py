"""Detached RL worker process: `python -m rl_engine.worker --job-id <id>` (or --daemon)."""
from __future__ import annotations

import argparse
import os
import time

from .store import JobStore
from .trainer import run_job


def main() -> None:
    ap = argparse.ArgumentParser(description="Breadbox RL job worker")
    ap.add_argument("--job-id", help="Run a single job and exit")
    ap.add_argument("--resume", action="store_true", help="Resume from the latest checkpoint")
    ap.add_argument("--daemon", action="store_true", help="Poll the queue and run queued jobs forever")
    ap.add_argument("--data-dir", default=None, help="Override RL data directory")
    args = ap.parse_args()
    # keep each env process single-threaded to avoid oversubscription on CPU VMs
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("MKL_NUM_THREADS", "1")
    store = JobStore(args.data_dir)
    try:
        if args.job_id:
            run_job(args.job_id, store, resume=args.resume)
            return
        if args.daemon:
            while True:
                ran = False
                for job in reversed(store.list_jobs(100)):
                    if job["status"] == "queued":
                        run_job(job["id"], store)
                        ran = True
                        break
                if not ran:
                    time.sleep(2.0)
            return
        ap.print_help()
    finally:
        store.close()


if __name__ == "__main__":
    main()
