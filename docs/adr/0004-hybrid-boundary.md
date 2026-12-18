# ADR 0004: Hybrid client/cloud execution boundary

- **Status:** Accepted
- **Date:** 2026-12-18

Rendering, AVR emulation and device models run locally; compilation, heavy CAD, sourcing sync and LLM calls run in cloud services. ESP32 QEMU worker deferred to M2 behind an McuRuntime boundary.
