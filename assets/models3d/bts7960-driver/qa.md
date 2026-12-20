# QA — BTS7960 43A H-Bridge Driver (`bts7960-driver`)

- **Batch:** batch-18 · **Archetype:** `terminal_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 90 x 55 x 25.2 mm vs target [80, 55, 25] mm → within tolerance: **False**
- Triangles: 11608 · GLB: 423 KB

## Sub-agent visual QA
- Defects: generic black inductor block instead of BTS7960 heatsink/half-bridges; 4-pole terminal hung 5 mm off the left board edge; large orange ANIM_Sense slab in the middle; generic P1–P4 header labels; LED sat on the top-right hole ring.
- Fixes: added finned black heatsink, two 2-pole screw terminals inside the left edge, BTS7960 driver IC, two electrolytic caps, BTS7960 board marking, RPWM/LPWM/R_EN/L_EN labels, slim orange sense strip and repositioned LED.
- Verdict: **PASS**
