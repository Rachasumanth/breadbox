#!/usr/bin/env bash
# Start the RL engine API on :8000 (use a venv with requirements.txt installed).
set -euo pipefail
cd "$(dirname "$0")/.."
exec .venv/bin/python -m uvicorn rl_engine.main:app --host "${RL_HOST:-127.0.0.1}" --port "${RL_PORT:-8000}"
