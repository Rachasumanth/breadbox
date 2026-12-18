#!/usr/bin/env bash
# Optional queue-polling worker daemon (systemd-friendly); API also spawns per-job workers directly.
set -euo pipefail
cd "$(dirname "$0")/.."
exec .venv/bin/python -m rl_engine.worker --daemon
