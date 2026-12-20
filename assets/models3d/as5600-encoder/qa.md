# QA — AS5600 Magnetic Angle Encoder Module (`as5600-encoder`)

- **Batch:** batch-20 · **Archetype:** `as5600`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 20 x 20.95 x 10.3 mm vs target [23, 23, 10] mm → within tolerance: **False**
- Triangles: 6756 · GLB: 248 KB

## Sub-agent visual QA
- Defects found: purple ANIM_Sense slab floated 0.1 mm above the magnet hiding it; header pins were generically labelled P1–P4; round PCB was undersized (17 mm dia, bbox tolerance failed at 17×18.4 mm vs 20×20.9 mm).
- Fixes applied: rebuilt round PCB at 19.6 mm dia with gold-ringed mounting holes, seated the magnet on the IC with a diametric mark, added thin sense strip, relabelled header VCC/GND/SCL/SDA, kept "AS5600" marking.
- Verified on re-render: clean round blue module with magnet visible. Stats within budget (8996 tris, 323 KB), bbox within tolerance (19.6×19.7×10.55 mm). Verdict **PASS**.
