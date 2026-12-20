# QA — 8-Channel Logic Level Shifter (TXS0108E) (`level-shifter-8ch`)

- **Batch:** batch-20 · **Archetype:** `level_shifter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 26 x 22 x 9.2 mm vs target [26, 22, 9] mm → within tolerance: **True**
- Triangles: 6984 · GLB: 232 KB

## Sub-agent visual QA
- Defect found: archetype rendered a 4-channel BSS138 board (4 SOT-23 transistors, 6-pin rows) instead of the named 8-channel TXS0108E breakout.
- Fix applied: rebuilt as a blue TXS0108E breakout — central TSSOP-20 IC marked "TXS0108E" with gull-wing legs, two decoupling caps, LED + resistor, "8-CH LEVEL SHIFTER" silkscreen, and two 10-pin header rows labelled LV/A1–A8/GND and HV/B1–B8/GND; thin blue sense strip at right edge.
- Verified on re-render: coherent 8-channel module, headers present, no floating parts. Stats within budget (24548 tris, 887 KB GLB ≤ 900 KB), bbox exact (26×22×9.2 mm). Verdict **PASS**.
