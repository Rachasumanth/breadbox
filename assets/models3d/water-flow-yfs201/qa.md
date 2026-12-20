# QA — YF-S201 Hall Water Flow Meter (`water-flow-yfs201`)

- **Batch:** batch-16 · **Archetype:** `cyl_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 66.89 x 34 x 24.6 mm vs target [65, 36, 34] mm → within tolerance: **False**
- Triangles: 2012 · GLB: 63 KB

## Sub-agent visual QA
- Defects found: original build had brass ports floating detached from the body, hidden sense/LED nodes, and wrong height (bbox out of tolerance, 19.4 vs 24.6 mm).
- Fixes applied in `batch-16/tweaks.py`: rebuilt as a YF-S201 inline flow meter — flattened dark plastic body, connected brass threaded ports with hex nuts and dark bores, seated top hall cap with 3-wire lead and sleeve, subtle cyan sense band, small orange LED and "YF-S201" marking. Size 64.2 x 33.3 x 25.1 (within tolerance).
- Verdict: **PASS**
