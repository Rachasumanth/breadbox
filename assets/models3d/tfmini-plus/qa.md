# QA — TFmini Plus LiDAR Module (`tfmini-plus`)

- **Batch:** batch-17 · **Archetype:** `lidar_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 43 x 19 x 13.67 mm vs target [43, 19, 16] mm → within tolerance: **True**
- Triangles: 1400 · GLB: 50 KB

## Sub-agent visual QA
- Defects found: model was a blank black brick — both optics, the label text, the rear cable and ANIM_Sense were all buried inside the body, leaving an empty white rectangle.
- Fixes applied in batch-17/tweaks.py (`_fix_tfmini`): rebuilt as TFmini Plus — rounded black body, two front optical lenses (large glass lens with bezel + slim cyan sense ring, small emitter lens), top "TFmini Plus" label, rear 4-pin connector with short 4-color wire pigtail.
- Verdict: PASS
