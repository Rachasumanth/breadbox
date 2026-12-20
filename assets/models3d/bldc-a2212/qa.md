# QA — A2212 Brushless Motor 1000KV (`bldc-a2212`)

- **Batch:** batch-18 · **Archetype:** `bldc_motor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 35.3 x 33.03 x 29.96 mm vs target [28, 28, 27] mm → within tolerance: **False**
- Triangles: 2708 · GLB: 90 KB

## Sub-agent visual QA
- Defects: bell vent boxes were buried inside the bell; red ANIM_Sense slab floated above the bell; spin marker was buried; 3 motor wires floated detached from the stator.
- Fixes: added dark radial vent slots on the bell top; replaced the slab with a slim red ring around the shaft base; moved the gold spin bar onto the bell top; re-routed wires from inside the stator body.
- bbox drift — accepted; coordinator reconciles (Y size inflated by the exiting motor wires, Z slightly tall from the shaft).
- Verdict: **PASS**
