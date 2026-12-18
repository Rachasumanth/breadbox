"""Pydantic request/response models for the RL engine API."""
from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class JobSubmit(BaseModel):
    manifest: dict[str, Any]
    task: dict[str, Any] = Field(default_factory=dict)
    hyperparams: dict[str, Any] = Field(default_factory=dict)
    name: str | None = None
    prompt: str | None = None


class StopResponse(BaseModel):
    ok: bool
    job: dict[str, Any] | None = None


class RewardPromptRequest(BaseModel):
    prompt: str
    preset: str = "obstacle_avoidance"
