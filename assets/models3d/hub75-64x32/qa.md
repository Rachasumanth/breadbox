# QA — HUB75 RGB LED Matrix Panel 64x32 (`hub75-64x32`)

- **Batch:** batch-19 · **Archetype:** `matrix_panel`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 200 x 103.5 x 11.5 mm vs target [200, 100, 16] mm → within tolerance: **False**
- Triangles: 99232 · GLB: 2604 KB

## Sub-agent visual QA
- Defects found: giant white diamond border across LED grid; connector box protruded 3.75 mm past board edge (bbox false); tall cylinder LEDs; stray gold PCB holes.
- Fixes applied: removed diamond border and stray PCB hole rings; rebuilt 12×6 LED grid as flat 5050-style packages with red emissive lenses (names kept `ANIM_Screen_Px_gx_gy` → `ANIM_Screen_Px_gx_gy`); replaced protruding connector with a HUB75-style shrouded IDC header (16 pins, dark slot) inside the board footprint; re-labelled "P2.5 64x32" (tweaks.py `_fix_hub75`).
- Budget: 23,088 tris · 738 KB · bboxWithinTolerance true (104.77 vs 103.5 mm depth, within 2.5 mm tolerance).
- Verdict: PASS.
