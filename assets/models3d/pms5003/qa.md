# QA — PMS5003 Laser Dust Sensor (PM1/2.5/10) (`pms5003`)

- **Batch:** batch-16 · **Archetype:** `dust_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 50 x 38.11 x 21.6 mm vs target [50, 38, 22] mm → within tolerance: **True**
- Triangles: 1992 · GLB: 69 KB

## Sub-agent visual QA
- Defects found: side connector socket and front air inlet holes were fully buried inside the rounded housing (not visible). Cyan ANIM_Sense window is small and subtle.
- Fixes applied in `batch-16/tweaks.py`: pulled the socket out to protrude on the +X side and moved inlet discs onto the front face. Size 51.5 x 38.4 x 21.2 (within tolerance).
- Verdict: **PASS**
