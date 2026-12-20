# QA — GSR Galvanic Skin Response Module (`gsr-sensor`)

- **Batch:** batch-17 · **Archetype:** `bio_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 28 x 20 x 12.2 mm vs target [28, 20, 12] mm → within tolerance: **True**
- Triangles: 9952 · GLB: 364 KB

## Sub-agent visual QA
- **Defects:** oversized red `ANIM_Sense` slab buried the AFE chip; three ECG-style leads on a two-electrode GSR module; generic `P1..P4` header.
- **Fixes:** replaced slab with slim red frame around the chip; removed middle lead leaving two electrode leads; rebuilt 3-pin header with `VCC GND SIG`.
- **Verdict:** PASS (10260 tris · 378 KB · 28 × 20 × 12.4 mm, within tolerance)
