"""Helpers for keeping persisted/streamed RL data strict-JSON compliant.

Training metrics and rollout frames can become non-finite if physics diverges or a
manifest contains extreme parameters. Python's ``json`` module happily serialises
``NaN``/``Infinity`` (and Starlette's WebSocket ``send_json`` uses that default),
which browsers reject with ``JSON.parse`` errors. Sanitising at the persistence and
streaming boundaries keeps every API/WS payload valid JSON.
"""
from __future__ import annotations

import math
from typing import Any


def finite_or_none(value: Any) -> Any:
    """Return a finite float (or None for non-finite numbers); pass other types through."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        f = float(value)
        return f if math.isfinite(f) else None
    # numpy scalar types (np.float32 etc.) are not always subclasses of float
    item = getattr(value, "item", None)
    if callable(item) and type(value).__module__.startswith("numpy"):
        try:
            return finite_or_none(item())
        except Exception:  # noqa: BLE001
            return None
    return value


def sanitize_json(value: Any) -> Any:
    """Recursively replace non-finite floats with None so json.dumps(allow_nan=False) succeeds."""
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {k: sanitize_json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [sanitize_json(v) for v in value]
    if isinstance(value, (str, int, bool)) or value is None:
        return value
    item = getattr(value, "item", None)
    if callable(item) and type(value).__module__.startswith("numpy"):
        try:
            return sanitize_json(item())
        except Exception:  # noqa: BLE001
            return None
    return value
