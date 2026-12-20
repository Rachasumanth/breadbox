# QA — Raspberry Pi Camera Module v2 (IMX219) (`raspberry-pi-camera-v2`)

- **Batch:** batch-18 · **Archetype:** `pi_camera`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 25 x 24 x 8.65 mm vs target [25, 24, 12] mm → within tolerance: **False**
- Triangles: 2304 · GLB: 83 KB

## Sub-agent visual QA
- Defects: large cyan ANIM_Sense slab sat on top of the lens and hid the glass aperture.
- Fixes: replaced the slab with a slim cyan ring around the lens base.
- Verdict: **PASS**
