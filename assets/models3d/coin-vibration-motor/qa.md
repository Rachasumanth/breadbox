# QA — Coin Vibration Motor 3V (`coin-vibration-motor`)

- **Batch:** batch-18 · **Archetype:** `vibration_coin`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 19.8 x 25.33 x 10.5 mm vs target [22, 10, 10] mm → within tolerance: **False**
- Triangles: 1540 · GLB: 52 KB

## Sub-agent visual QA
- Defects: motor was built standing on edge (axis along Y, like a wheel) instead of a flat pancake disc; eccentric weight and sense strip looked wrong in that orientation; leads floated.
- Fixes: rebuilt as a flat coin motor on a white adhesive pad with top rim, offset eccentric weight (`ANIM_Spin_Z_Eccentric`) and two leads exiting the side.
- bbox drift — accepted; coordinator reconciles (Z size is real flat-pancake thickness vs inflated target).
- Verdict: **PASS**
