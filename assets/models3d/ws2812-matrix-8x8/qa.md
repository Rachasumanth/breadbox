# QA — WS2812B RGB Matrix 8x8 Panel (`ws2812-matrix-8x8`)

- **Batch:** batch-19 · **Archetype:** `matrix_panel`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 64 x 64.98 x 11.5 mm vs target [64, 64, 10] mm → within tolerance: **True**
- Triangles: 15054 · GLB: 423 KB

## Sub-agent visual QA
- Defects found: giant white diamond silk border cutting across the LED grid; gold PCB corner holes overlapped the corner LEDs; tall cylinder LEDs read as pegs instead of 5050 packages; bottom connector overlapped the bottom LED row; marking hidden by LEDs.
- Fixes applied: removed diamond border and misplaced PCB hole rings; rebuilt 64 LEDs as flat 5050-style black packages with red emissive lenses (names kept `ANIM_Screen_Px_gx_gy`); compact 3-pin connector moved clear of the grid at the bottom edge; marking "WS2812 8x8" moved to top margin (tweaks.py `_fix_ws2812_matrix`).
- Budget: 20,940 tris · 670 KB · bboxWithinTolerance true.
- Verdict: PASS.
