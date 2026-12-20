# QA — 4-Channel Optocoupler Isolation Board (PC817) (`optocoupler-module`)

- **Batch:** batch-20 · **Archetype:** `dip_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 55 x 28 x 14.2 mm vs target [55, 28, 14] mm → within tolerance: **True**
- Triangles: 24404 · GLB: 854 KB

## Sub-agent visual QA
- Defects found: purple ANIM_Sense slab straddled the two middle PC817 chips hiding their markings; header pins were generically labelled P1–P4.
- Fixes applied: replaced ANIM_Sense with a thin strip between the chips and header; relabelled header IN1–IN4.
- Verified on re-render: blue 4-channel board with four PC817 DIP-4 optocouplers, legible markings, 4-pin header, LED, mounting holes. Stats within budget (23700 tris, 829 KB), bbox within tolerance. Verdict **PASS**.
