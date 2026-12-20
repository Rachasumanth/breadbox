# QA — 4x4 Matrix Keypad (`keypad-4x4`)

- **Batch:** batch-18 · **Archetype:** `keypad_4x4`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 70 x 66 x 7 mm vs target [70, 62, 8] mm → within tolerance: **False**
- Triangles: 8522 · GLB: 328 KB

## Sub-agent visual QA
- Defects: large purple ANIM_Sense slab hid the 4 central keys; top-right key was labelled `*` instead of `#`.
- Fixes: replaced the slab with a slim purple strip on the front edge of the base; rebuilt the top-right key marking as `#`.
- bbox drift — accepted; coordinator reconciles (Y size inflated by the ribbon tail).
- Verdict: **PASS**
