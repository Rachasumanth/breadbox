from __future__ import annotations

import json
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

FIX = Path(__file__).resolve().parents[3] / "packages" / "digital-twin" / "fixtures" / "parity"
BACKEND_DIR = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="session")
def rover_manifest() -> dict:
    return json.loads((FIX / "rover-manifest.json").read_text())


@pytest.fixture(scope="session")
def line_manifest() -> dict:
    return json.loads((FIX / "line-follower-manifest.json").read_text())


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class ApiServer:
    def __init__(self, data_dir: Path):
        self.data_dir = data_dir
        self.port = free_port()
        self.proc = None

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def start(self) -> None:
        env = dict(**__import__("os").environ)
        env["PYTHONPATH"] = str(BACKEND_DIR)
        env["BREADBOX_RL_DATA"] = str(self.data_dir)
        env["OMP_NUM_THREADS"] = "1"
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "rl_engine.main:app", "--host", "127.0.0.1", "--port", str(self.port), "--log-level", "warning"],
            cwd=str(BACKEND_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        deadline = time.time() + 20
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"{self.base}/health", timeout=1) as r:
                    if r.status == 200:
                        return
            except Exception:  # noqa: BLE001
                time.sleep(0.2)
        raise RuntimeError("RL API server did not start")

    def stop(self) -> None:
        if self.proc is not None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except Exception:  # noqa: BLE001
                self.proc.kill()
            self.proc = None


@pytest.fixture()
def api_server(tmp_path):
    srv = ApiServer(tmp_path / "rl-data")
    srv.start()
    yield srv
    srv.stop()
