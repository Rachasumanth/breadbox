# ADR 0003: Tiered simulation instead of immediate tri-engine co-simulation

- **Status:** Accepted
- **Date:** 2026-12-18

T0 static ERC/mechanical, T1 avr8js + behavioral devices + kinematic visuals, T2 algebraic DC power solver, T3 (later) ngspice/MuJoCo coupling. Avoids research-grade coupling on the MVP critical path.
