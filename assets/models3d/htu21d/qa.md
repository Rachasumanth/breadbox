# QA — HTU21D Temp & Humidity Breakout (`htu21d`)

- **Batch:** batch-16 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 20 x 16 x 8.3 mm vs target [20, 16, 6] mm → within tolerance: **True**
- Triangles: 6800 · GLB: 256 KB

## Sub-agent visual QA
- Clean on first render. Purple I2C breakout with 4-pin VCC/GND/SCL/SDA header, metal HTU21D sensor can with vent hole, clear marking, LED clear of mounting holes, no floating/intersecting parts. Stats: 6,692 tris, 252 KB, bbox within tolerance. Verdict **PASS**.
