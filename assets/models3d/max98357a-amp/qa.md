# QA — MAX98357A I2S Class-D Amplifier (`max98357a-amp`)

- **Batch:** batch-18 · **Archetype:** `dip_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 22 x 18 x 9.4 mm vs target [22.0, 18.0, 9.2] mm → within tolerance: **True**
- Triangles: 14238 · GLB: 520 KB

## Sub-agent visual QA
- Defects: oversized DIP block with floating purple ANIM_Sense slab covering the MAX98357 marking, and only a 4-pin header (no I2S pinout or speaker output).
- Fix: rebuilt in tweaks.py as a compact I2S amp breakout — black PCB with mounting holes, MAX98357 IC, 7-pin header (LRC/BCLK/DIN/GAIN/SD/GND/VIN), 2-pin speaker output header (SPK+/SPK-), passives, green LED, slim purple sense strip and visible MAX98357A marking.
- Verdict: **PASS**
