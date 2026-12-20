# QA — PCF8591 8-Bit ADC + DAC Module (`pcf8591-adc-dac`)

- **Batch:** batch-18 · **Archetype:** `level_shifter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 26 x 20 x 9.4 mm vs target [26.0, 20.0, 9.2] mm → within tolerance: **True**
- Triangles: 14338 · GLB: 523 KB

## Sub-agent visual QA
- Defect: generic level-shifter board (two 6-pin rows, BSS138 SOT23s, "LV/HV" silkscreen, no ADC/DAC IC, marking hidden) did not read as a PCF8591 module.
- Fix: rebuilt in tweaks.py as an I2C breakout — 4-pin I2C header (VCC/GND/SDA/SCL), 5-pin analog header (A0–A3/OUT), central PCF8591 IC, blue trim pot, passives, green LED, slim blue sense strip and visible PCF8591 marking.
- Verdict: **PASS**
