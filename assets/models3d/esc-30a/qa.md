# QA — 30A Brushless ESC (BLHeli) (`esc-30a`)

- **Batch:** batch-18 · **Archetype:** `esc_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 57.2 x 26.52 x 11.28 mm vs target [55, 26, 12] mm → within tolerance: **True**
- Triangles: 4404 · GLB: 154 KB

## Sub-agent visual QA
- Defects: large red ANIM_Sense slab in the centre; 3-pin signal header was buried mid-board under the heatshrink (only bare pins poked through); motor and battery wires were buried inside the heatshrink with only tiny stubs at the ends.
- Fixes: replaced the slab with a slim red strip; rebuilt the 3-pin header at the front edge with S/+/- labels; re-routed the 3 motor wires and 2 battery wires so they visibly exit both ends.
- bbox drift — accepted; coordinator reconciles (X size inflated by the exiting wire leads).
- Verdict: **PASS**
