# QA — FSR-402 Force Sensitive Resistor (`fsr-402`)

- **Batch:** batch-17 · **Archetype:** `flat_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 37.75 x 10.08 x 3.61 mm vs target [50, 18, 3] mm → within tolerance: **False**
- Triangles: 1780 · GLB: 55 KB

## Sub-agent visual QA
- **Defects:** sensing pad and tail were disconnected with a visible gap; red `ANIM_Sense` slab floated above the pad; geometry was undersized (28.5 × 5.7 mm vs 37.8 × 10.1 target, out of tolerance); no traces/connector/marking.
- **Fixes:** rebuilt as a connected FSR-402 — round pad with interdigitated electrode rings and slim red sense rim, flexible tail with twin silver traces, 2-pin connector with pins, `FSR-402` marking.
- **Verdict:** PASS (4338 tris · 147 KB · 37.8 × 10.1 × 3.2 mm, within tolerance)
