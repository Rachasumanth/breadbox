# QA — DHT12 Temp & Humidity Sensor (I2C) (`dht12`)

- **Batch:** batch-20 · **Archetype:** `dht`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 14 x 11.8 x 5.91 mm vs target [15, 12, 6] mm → within tolerance: **True**
- Triangles: 3492 · GLB: 124 KB

## Sub-agent visual QA
- Clean on first render: white vented DHT12 housing, "DHT12" marking seated on front face, 4 gold header pins visible at rear, subtle blue ANIM_Sense strip on top. No floating/intersecting parts.
- Stats within budget (3492 tris, 124 KB) and bbox within tolerance. Verdict **PASS**.
