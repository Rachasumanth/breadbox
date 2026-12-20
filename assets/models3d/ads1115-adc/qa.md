# QA — ADS1115 16-Bit 4-Ch ADC Module (`ads1115-adc`)

- **Batch:** batch-18 · **Archetype:** `level_shifter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 26 x 20 x 9.4 mm vs target [26.0, 20.0, 9.2] mm → within tolerance: **True**
- Triangles: 12724 · GLB: 464 KB

## Sub-agent visual QA
- Defect: generic level-shifter board (two 6-pin rows, four BSS138 SOT23s, "LV/HV" silkscreen, no ADC IC, marking hidden) did not read as an ADS1115 breakout.
- Fix: rebuilt in tweaks.py as a proper I2C breakout — blue PCB with mounting holes, 6-pin header (VDD/GND/SCL/SDA/ADDR/ALRT), 4-pin analog header (A0–A3), central ADS1115 IC, passives, green LED and slim blue sense strip.
- Verdict: **PASS**
