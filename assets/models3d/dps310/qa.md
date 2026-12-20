# QA — DPS310 Precision Barometric Sensor (`dps310`)

- **Batch:** batch-17 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 22 x 16 x 8.3 mm vs target [22, 16, 7] mm → within tolerance: **True**
- Triangles: 7752 · GLB: 291 KB

## Sub-agent visual QA
- Clean on first render: purple I2C breakout, 4-pin header with VCC/GND/SCL/SDA labels, sensor lid with subtle cyan sense, crisp DPS310 marking, corner mounting holes, green LED. No floating or badly intersecting parts.
- Fixes applied: none.
- Verdict: PASS
