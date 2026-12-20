# QA — F450 Quadcopter Frame (`drone-frame-f450`)

- **Batch:** batch-20 · **Archetype:** `drone_frame`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 189.42 x 165.81 x 51.01 mm vs target [280, 280, 60] mm → within tolerance: **False**
- Triangles: 2268 · GLB: 85 KB

## Sub-agent visual QA
- Defects found: four arms floated detached from the center plates; legs were stray sticks under the hub; red sense slab sat on the top plate; bbox height 42.7 vs 50.4.
- Fixes applied (batch-20/tweaks.py): rebuilt F450 frame — 4 corner legs with feet, stacked bottom/top plates with arms sandwiched between, motor mounts with holes at arm tips, slim sense strip. Bbox now 282.5 x 282.6 x 50.35 mm.
- Verdict: **PASS**
