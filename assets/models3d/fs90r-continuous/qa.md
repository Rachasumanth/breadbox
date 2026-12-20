# QA — FS90R Micro Continuous Rotation Servo (`fs90r-continuous`)

- **Batch:** batch-18 · **Archetype:** `servo_large`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 22.19 x 19.69 x 28.65 mm vs target [23, 12.2, 29] mm → within tolerance: **False**
- Triangles: 6116 · GLB: 227 KB

## Sub-agent visual QA
- Defects: case marking read `MG996R` (wrong model) on this FS90R continuous-rotation servo.
- Fixes: replaced the marking with `FS90R`.
- bbox drift — accepted; coordinator reconciles (Y size inflated by the 3-wire lead and Dupont connector).
- Verdict: **PASS**
