# QA — AMS1117 Regulator Module 3.3V/5V (`ams1117-module`)

- **Batch:** batch-20 · **Archetype:** `mini_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 26 x 20 x 10.15 mm vs target [26, 20, 11] mm → within tolerance: **True**
- Triangles: 3108 · GLB: 129 KB

## Sub-agent visual QA
- Defects found: LDO drawn as a huge black box with a floating metal lid, hiding the `AMS1117` marking; no headers (only tiny solder dots); sense node hidden inside package; height 9.35 mm from the oversized box.
- Fixes applied (batch-20/tweaks.py): replaced with a proper SOT-223 package (body, 3 legs, tab); added 3-pin headers on both edges with IN/GND/OUT labels; moved crisp `AMS1117` marking to visible front area; slim vertical sense strip.
- Verdict: **PASS**
