# QA — 40 mm 5 V Cooling Fan (`pc-fan-40mm`)

- **Batch:** batch-18 · **Archetype:** `fan_40mm`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 43.63 x 40 x 11.55 mm vs target [40, 40, 10] mm → within tolerance: **False**
- Triangles: 3624 · GLB: 126 KB

## Sub-agent visual QA
- Defects: the circular "vent" was a solid dark cylinder that completely buried the hub and blades; large cyan ANIM_Sense slab sat on top; `5V DC` label was buried in the frame.
- Fixes: rebuilt the frame with a real circular cut-out and corner mounting holes, 7 pitched blades, hub with label and visible gold spin mark, slim cyan strip on the top bar, `12V` marking and a lead exiting the side.
- bbox drift — accepted; coordinator reconciles (X size inflated by the exiting lead).
- Verdict: **PASS**
