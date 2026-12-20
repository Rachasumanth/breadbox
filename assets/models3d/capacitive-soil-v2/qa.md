# QA — Capacitive Soil Moisture Sensor v1.2 (`capacitive-soil-v2`)

- **Batch:** batch-16 · **Archetype:** `soil_probe`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 96.04 x 23 x 8.2 mm vs target [98, 23, 8] mm → within tolerance: **True**
- Triangles: 7556 · GLB: 276 KB

## Sub-agent visual QA
- Defects found: huge cyan ANIM_Sense slab covered the entire probe blade, hiding the fork/prong geometry and looking like a solid cyan paddle.
- Fixes applied in `batch-16/tweaks.py`: removed the slab and prongs, rebuilt the blade as a slim blue PCB with two exposed gold electrode traces, and made the blade itself the `ANIM_Sense` node. Size 95.5 x 23.0 x 8.4 (within tolerance).
- Verdict: **PASS**
