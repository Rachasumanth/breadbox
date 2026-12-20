# QA — PAM8403 3W Class-D Audio Amplifier (`pam8403-amp`)

- **Batch:** batch-18 · **Archetype:** `dip_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 26 x 22 x 10.4 mm vs target [26.0, 22.0, 10.2] mm → within tolerance: **True**
- Triangles: 12510 · GLB: 456 KB

## Sub-agent visual QA
- Defects: oversized DIP block with floating purple ANIM_Sense slab covering the PAM8403 marking, and only a 4-pin input header (no speaker outputs).
- Fix: rebuilt in tweaks.py as a compact amplifier breakout — black PCB with mounting holes, PAM8403 IC, 4-pin input header (VCC/GND/L/R), 4-pin speaker output header (LO+/LO-/RO+/RO-), passives, green LED and slim purple sense strip.
- Verdict: **PASS**
