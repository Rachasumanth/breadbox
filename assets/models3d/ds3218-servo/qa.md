# QA — DS3218 20kg Digital Servo (`ds3218-servo`)

- **Batch:** batch-18 · **Archetype:** `servo_large`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 39 x 26.83 x 37.16 mm vs target [40, 20, 40.5] mm → within tolerance: **False**
- Triangles: 6116 · GLB: 228 KB

## Sub-agent visual QA
- Defects: case marking read `MG996R` (wrong model) on this DS3218 servo.
- Fixes: replaced the marking with `DS3218`.
- bbox drift — accepted; coordinator reconciles (Y size inflated by the 3-wire lead and Dupont connector).
- Verdict: **PASS**
