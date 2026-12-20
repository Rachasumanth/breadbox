# QA — ZMPT101B AC Voltage Sensor Module (`zmpt101b`)

- **Batch:** batch-17 · **Archetype:** `terminal_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 52.5 x 28 x 28.2 mm vs target [50, 28, 28] mm → within tolerance: **True**
- Triangles: 6596 · GLB: 242 KB

## Sub-agent visual QA
- **Defects:** transformer was a featureless blue brick with the amber `ANIM_Sense` slab embedded inside it; header pins were stretched to 25 mm to fill the bbox; LED overlapped the top-right mounting hole; no board marking/trimpot.
- **Fixes:** rebuilt transformer as an open-frame laminated core with copper winding, bobbin flanges and top `ZMPT101B` label; replaced slab with slim amber footprint frame; added LM358, `CAL` trimpot, right-side `VCC GND OUT NC` header with normal 8 mm pins; moved LED clear; added board marking.
- **Verdict:** PASS (14774 tris · 534 KB · 55 × 28 × 26.4 mm, within tolerance)
