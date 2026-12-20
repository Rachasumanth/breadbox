# QA — Reed Switch Module (KY-025) (`reed-switch-module`)

- **Batch:** batch-17 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 30 x 16 x 10.2 mm vs target [30, 16, 10] mm → within tolerance: **True**
- Triangles: 10000 · GLB: 373 KB

## Sub-agent visual QA
- **Defects:** generic board had no reed switch at all; 14-char default marking overflowed the PCB and sat under parts; blue `ANIM_Sense` box overlapped the left-bottom mounting hole; trimpot overlapped the right-bottom hole; blank IC.
- **Fixes:** rebuilt as a KY-025 module — glass reed tube with internal metal reeds, end seals and axial leads, slim cyan sense frame around the tube, labelled `LM393` comparator, trimpot and LED clear of holes, `VCC GND DO AO` labels, `KY-025` board marking.
- **Verdict:** PASS (10832 tris · 398 KB · 30.7 × 16 × 10.4 mm, within tolerance)
