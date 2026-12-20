# QA — HB100 10.5 GHz Doppler Radar Module (`hb100-radar`)

- **Batch:** batch-17 · **Archetype:** `radar_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 40 x 35 x 10.2 mm vs target [40, 35, 10] mm → within tolerance: **True**
- Triangles: 7804 · GLB: 286 KB

## Sub-agent visual QA
- Defects found: LED and trimpot overlapped corner mounting holes; ANIM_Sense was buried inside the metal can (only red slivers peeked out); pin labels were generic P1..P4.
- Fixes applied in batch-17/tweaks.py (`_fix_hb100`): replaced hidden sense box with slim cyan ring around the can base, moved LED and shrank/moved trimpot clear of holes, relabeled header +5V/GND/IF/GND.
- Verdict: PASS
