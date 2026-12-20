# QA — PCF8574 I2C GPIO Expander (`pcf8574-io-expander`)

- **Batch:** batch-18 · **Archetype:** `level_shifter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 26 x 20 x 9.4 mm vs target [26.0, 20.0, 9.2] mm → within tolerance: **True**
- Triangles: 16282 · GLB: 591 KB

## Sub-agent visual QA
- Defect: generic level-shifter board (two 6-pin rows, BSS138 SOT23s, "LV/HV" silkscreen, no PCF8574 IC, marking hidden) did not read as an I/O expander module.
- Fix: rebuilt in tweaks.py as an I2C breakout — 4-pin I2C header (VCC/GND/SDA/SCL), 8-pin I/O header (P0–P7), central PCF8574 IC, passives, green LED, slim blue sense strip and visible PCF8574 marking.
- Verdict: **PASS**
