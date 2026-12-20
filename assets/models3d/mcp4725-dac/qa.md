# QA — MCP4725 12-Bit DAC Breakout (`mcp4725-dac`)

- **Batch:** batch-18 · **Archetype:** `level_shifter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 26 x 20 x 9.4 mm vs target [26.0, 20.0, 9.2] mm → within tolerance: **True**
- Triangles: 10234 · GLB: 374 KB

## Sub-agent visual QA
- Defect: generic level-shifter board (two 6-pin rows, BSS138 SOT23s, "LV/HV" silkscreen, no DAC IC, marking hidden) did not read as an MCP4725 DAC breakout.
- Fix: rebuilt in tweaks.py as an I2C breakout — 4-pin I2C header (VCC/GND/SDA/SCL), 2-pin analog output header (VOUT/GND), central MCP4725 IC, passives, green LED, slim blue sense strip and visible MCP4725 marking.
- Verdict: **PASS**
