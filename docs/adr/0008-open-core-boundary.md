# ADR 0008: Open-core licensing boundary

- **Status:** Accepted
- **Date:** 2026-12-18

packages/* and apps/api are AGPL-3.0-only; cloud/agent-service is proprietary and talks to core through the tool registry/API; catalog data and docs are CC-BY-4.0. Directory + SPDX header boundary enforced before external contributors.
