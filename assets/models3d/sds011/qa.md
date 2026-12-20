# QA — SDS011 PM2.5 Air Quality Sensor (`sds011`)

- **Batch:** batch-16 · **Archetype:** `dust_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 71 x 70 x 22.6 mm vs target [71, 70, 23] mm → within tolerance: **True**
- Triangles: 1992 · GLB: 69 KB

## Sub-agent visual QA
- Defects found: side connector socket and front air inlet holes were fully buried inside the rounded housing (not visible). Cyan ANIM_Sense window is small and subtle.
- Fixes applied in `batch-16/tweaks.py`: pulled the socket out to protrude on the +X side and moved inlet discs onto the front face. Size 72.5 x 70.4 x 22.2 (within tolerance).
- Verdict: **PASS**
