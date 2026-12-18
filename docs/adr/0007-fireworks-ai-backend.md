# ADR 0007: Fireworks OpenAI-compatible API as the AI backend

- **Status:** Accepted
- **Date:** 2026-12-18

Use https://api.fireworks.ai/inference/v1/chat/completions with tool calling, model routing via env (FIREWORKS_MODEL / FIREWORKS_MODEL_FRONTIER), and per-run usage/cost tracking. Keys live in .env (gitignored); no model ids hard-coded.
