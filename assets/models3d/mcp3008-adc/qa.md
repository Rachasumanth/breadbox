# QA — MCP3008 8-Ch 10-Bit ADC (SPI) (`mcp3008-adc`)

- **Batch:** batch-18 · **Archetype:** `dip_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 26 x 20 x 9.4 mm vs target [26.0, 20.0, 9.2] mm → within tolerance: **True**
- Triangles: 21972 · GLB: 801 KB

## Sub-agent visual QA
- Defects: oversized DIP block with a floating purple ANIM_Sense slab covering the MCP3008 marking, and only a 6-pin header (no analog input channels).
- Fix: rebuilt in tweaks.py as a DIP-16 breakout — blue PCB with mounting holes, DIP-16 MCP3008 chip with visible marking and legs, 8-pin analog header (CH0–CH7), 8-pin power/SPI header (VDD/VREF/AGND/CLK/DOUT/DIN/CS/DGND), green LED and slim purple sense strip.
- Verdict: **PASS**
