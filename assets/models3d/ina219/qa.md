# QA — INA219 DC Current & Voltage Sensor (`ina219`)

- **Batch:** batch-17 · **Archetype:** `i2c_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 26 x 20 x 8.3 mm vs target [26, 20, 8] mm → within tolerance: **True**
- Triangles: 6838 · GLB: 257 KB

## Sub-agent visual QA
- **Defects:** blue `ANIM_Sense` box swallowed the generic sensor can; status LED sat inside the bottom-right mounting-hole ring; module lacked the INA219 shunt/terminal.
- **Fixes:** rebuilt as a proper INA219 breakout — labelled INA219 IC with slim cyan sense frame, R100 shunt resistor, 2-pin `IN+/IN-` screw terminal; moved LED clear of the hole.
- **Verdict:** PASS (11318 tris · 427 KB · 26 × 20 × 8.5 mm, within tolerance)
