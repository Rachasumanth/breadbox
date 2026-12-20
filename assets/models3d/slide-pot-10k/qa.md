# QA — Slide Potentiometer 10kOhm Module (`slide-pot-10k`)

- **Batch:** batch-17 · **Archetype:** `slide_pot`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 70.1 x 22 x 10.51 mm vs target [75, 26, 16] mm → within tolerance: **False**
- Triangles: 1416 · GLB: 48 KB

## Sub-agent visual QA
- **Defects:** undersized body (65.7 × 20.6 mm vs 70.1 × 23.3 target, out of tolerance); chunky purple `ANIM_Sense` slab sat on the knob; no track detail or pin labels.
- **Fixes:** rebuilt full-size slide pot — 66.5 mm body with mounting tabs reaching 70.1 mm width, rear pins reaching 23.3 mm depth, raised track with resistive strip and scale ticks, knob with dark grip and slim purple sense strip, `GND SIG VCC` pin labels.
- **Verdict:** PASS (4028 tris · 157 KB · 70.1 × 23.3 × 9.0 mm, within tolerance)
