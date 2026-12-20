# QA — Sensirion SPS30 PM Sensor (`sps30-dust`)

- **Batch:** batch-18 · **Archetype:** `dust_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 45 x 45 x 22.6 mm vs target [45, 45, 23] mm → within tolerance: **True**
- Triangles: 1992 · GLB: 69 KB

## Sub-agent visual QA
- Defects: side cable socket and front air-inlet ports were buried inside the housing (invisible).
- Fixes: rebuilt the socket protruding slightly from the right side; replaced the inlets with flush dark port discs on the front face.
- Verdict: **PASS**
