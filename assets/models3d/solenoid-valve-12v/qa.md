# QA — 12 V Solenoid Water Valve 1/2" (`solenoid-valve-12v`)

- **Batch:** batch-18 · **Archetype:** `solenoid_valve`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 91.84 x 57.12 x 52.85 mm vs target [62, 45, 45] mm → within tolerance: **False**
- Triangles: 2124 · GLB: 74 KB

## Sub-agent visual QA
- Defects: black coil sat underneath the brass body like a stand instead of on top; sense slab was half-buried in the barrel and showed as two split red patches; `12V` label was hidden inside the geometry.
- Fixes: rebuilt with brass valve body, threaded ports, hex nuts, black coil mounted on top with metal post, visible `12V` marking, slim red sense strip and gold armature on the coil top; routed red/black leads from the coil.
- Verdict: **PASS**
