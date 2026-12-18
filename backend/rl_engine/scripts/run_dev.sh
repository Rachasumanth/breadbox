#!/usr/bin/env bash
# Start the RL engine API on :8000 (use a venv with requirements.txt installed).
set -euo pipefail
cd "$(dirname "$0")/.."
exec .venv/bin/python -m uvicorn rl_engine.main:app --host 0.0.0.0 --port "${RL_PORT:-8000}"
