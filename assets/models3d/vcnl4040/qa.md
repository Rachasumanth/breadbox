# QA — VCNL4040 Proximity + Ambient Light Sensor (`vcnl4040`)

- **Batch:** batch-17 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 20 x 16 x 8.3 mm vs target [20, 16, 6] mm → within tolerance: **True**
- Triangles: 7208 · GLB: 271 KB

## Sub-agent visual QA
- Clean on first render: purple I2C breakout with 4-pin header (VCC/GND/SCL/SDA), sensor lid with subtle cyan sense, crisp VCNL4040 marking, corner mounting holes, green LED. No floating or badly intersecting parts.
- Fixes applied: none.
- Verdict: PASS
