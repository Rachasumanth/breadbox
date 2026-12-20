# QA — MQ-138 VOC / Formaldehyde Sensor (`mq-138-gas`)

- **Batch:** batch-16 · **Archetype:** `mq_gas`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 33 x 21 x 16.7 mm vs target [33, 21, 16.5] mm → within tolerance: **True**
- Triangles: 11414 · GLB: 398 KB

## Sub-agent visual QA
- Clean on first render: MQ cylindrical mesh-top sensor, header pins, trimpot, LED and blue PCB all plausible; no floating/intersecting parts; LED helper subtle.
- Verdict: **PASS**
