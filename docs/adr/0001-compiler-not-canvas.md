# ADR 0001: Project is a compiler input, not a canvas

- **Status:** Accepted
- **Date:** 2026-12-18

Single canonical ProjectDoc feeds netlist, verifiers, simulation and artifact builders. UI, API and agent are clients of the same tool functions. Rejected: UI-owned state with an AI side channel.
