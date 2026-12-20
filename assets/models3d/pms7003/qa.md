# QA — PMS7003 Mini Laser Dust Sensor (`pms7003`)

- **Batch:** batch-16 · **Archetype:** `dust_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 42 x 32 x 16.6 mm vs target [42, 32, 17] mm → within tolerance: **True**
- Triangles: 1992 · GLB: 69 KB

## Sub-agent visual QA
- Defects found: side connector socket and front air inlet holes were fully buried inside the rounded housing (not visible). Cyan ANIM_Sense window is small and subtle.
- Fixes applied in `batch-16/tweaks.py`: pulled the socket out to protrude on the +X side and moved inlet discs onto the front face. Size 43.5 x 32.4 x 16.2 (within tolerance).
- Verdict: **PASS**
