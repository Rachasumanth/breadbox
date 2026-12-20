# QA — DRV8871 Brushed Motor Driver (`drv8871-driver`)

- **Batch:** batch-18 · **Archetype:** `driver_l9110s`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 25 x 20 x 12.2 mm vs target [25, 20, 12] mm → within tolerance: **True**
- Triangles: 10820 · GLB: 378 KB

## Sub-agent visual QA
- Defects: builder drew two `L9110` chips and `L9110S` board marking instead of DRV8871; green LED sat on the top-right mounting-hole ring.
- Fixes: replaced with a single 16-pin `DRV8871` chip and `DRV8871` board marking; moved the LED into the clear board area.
- Verdict: **PASS**
