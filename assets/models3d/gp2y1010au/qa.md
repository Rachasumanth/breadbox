# QA — GP2Y1010AU0F Optical Dust Sensor (`gp2y1010au`)

- **Batch:** batch-16 · **Archetype:** `dust_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 46 x 30 x 17.6 mm vs target [46, 30, 18] mm → within tolerance: **True**
- Triangles: 1992 · GLB: 69 KB

## Sub-agent visual QA
- Defects found: side connector socket and front air inlet holes were fully buried inside the rounded housing (not visible). Cyan ANIM_Sense window is small and subtle.
- Fixes applied in `batch-16/tweaks.py`: pulled the socket out to protrude on the +X side and moved inlet discs onto the front face. Size 47.5 x 30.4 x 17.2 (within tolerance).
- Verdict: **PASS**
