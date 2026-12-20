# QA — TCA9548A I2C 8-Channel Multiplexer (`tca9548a-mux`)

- **Batch:** batch-18 · **Archetype:** `level_shifter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 26 x 20 x 9.4 mm vs target [26.0, 20.0, 9.2] mm → within tolerance: **True**
- Triangles: 19194 · GLB: 699 KB

## Sub-agent visual QA
- Defect: generic level-shifter board (two 6-pin rows, BSS138 SOT23s, "LV/HV" silkscreen, no mux IC, marking hidden) did not read as a TCA9548A I2C multiplexer.
- Fix: rebuilt in tweaks.py as an I2C breakout — 4-pin I2C header (VCC/GND/SDA/SCL), 8-pin channel header (CH0–CH7), central TCA9548A IC, passives, green LED, slim blue sense strip and visible TCA9548A marking.
- Verdict: **PASS**
