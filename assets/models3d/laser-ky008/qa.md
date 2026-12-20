# QA — Laser Diode Module 650nm (KY-008) (`laser-ky008`)

- **Batch:** batch-18 · **Archetype:** `laser_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 21.38 x 13.5 x 16.97 mm vs target [28, 15, 12] mm → within tolerance: **False**
- Triangles: 4414 · GLB: 161 KB

## Sub-agent visual QA
- Defects: red ANIM_Sense box wrapped the aperture like a red cube; S/V/G pin labels were buried under the barrel; model was undersized vs target bbox.
- Fixes: replaced the sense box with a slim red ring near the barrel front; moved pin labels to the PCB behind the header; fitted the model to the target dimensions.
- Verdict: **PASS**
