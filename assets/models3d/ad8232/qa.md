# QA — AD8232 ECG Heart-Rate Module (`ad8232`)

- **Batch:** batch-17 · **Archetype:** `bio_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 30 x 22 x 10.2 mm vs target [30, 22, 10] mm → within tolerance: **True**
- Triangles: 12080 · GLB: 444 KB

## Sub-agent visual QA
- **Defects:** oversized red `ANIM_Sense` slab buried the AFE chip; generic `P1..P4` header labels; front board marking sat under the middle electrode jack.
- **Fixes:** replaced slab with slim red frame around the chip; rebuilt 6-pin header with `GND 3V3 OUT LO- LO+ SDN`; removed occluded duplicate board marking.
- **Verdict:** PASS (12980 tris · 473 KB · 30 × 22 × 10.4 mm, within tolerance)
