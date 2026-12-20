# QA — MAX30102 Pulse Oximeter & HR Sensor (`max30102`)

- **Batch:** batch-17 · **Archetype:** `bio_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 30 x 22 x 10.2 mm vs target [30, 22, 10] mm → within tolerance: **True**
- Triangles: 6392 · GLB: 239 KB

## Sub-agent visual QA
- **Defects:** floating red `ANIM_Sense` slab covered the optical window; generic `P1..P4` pin labels instead of real pinout.
- **Fixes:** replaced slab with slim red sense frame + red LED / IR detector apertures seated on the dark glass; relabelled header `VIN GND SCL SDA`.
- **Verdict:** PASS (7648 tris · 282 KB · 30 × 22 × 10.4 mm, within tolerance)
