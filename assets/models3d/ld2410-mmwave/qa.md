# QA — HLK-LD2410 24 GHz mmWave Presence Sensor (`ld2410-mmwave`)

- **Batch:** batch-17 · **Archetype:** `radar_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 22 x 22 x 7.8 mm vs target [22, 22, 7] mm → within tolerance: **True**
- Triangles: 7696 · GLB: 284 KB

## Sub-agent visual QA
- Defects found: large red ANIM_Sense slab covered patch antennas; trimpot and LED overlapped corner mounting holes; pin labels hidden under patches and generic; header was 4-pin instead of LD2410's 5-pin; IC intersected right patches.
- Fixes applied in batch-17/tweaks.py (`_fix_ld2410`): replaced slab with slim cyan frame, shrank patches, moved/shrunk trimpot and LED clear of holes, shifted IC clear of patches, rebuilt 5-pin header with 5V/GND/OUT/RX/TX labels, added LD2410 board marking.
- Verdict: PASS
