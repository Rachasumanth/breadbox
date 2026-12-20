# QA — INMP441 I2S MEMS Microphone Module (`inmp441`)

- **Batch:** batch-17 · **Archetype:** `bio_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 22 x 18 x 8.2 mm vs target [22, 18, 8] mm → within tolerance: **True**
- Triangles: 5700 · GLB: 211 KB

## Sub-agent visual QA
- **Defects:** oversized red `ANIM_Sense` slab covered the mic; mic was only a flat black disc; generic `P1..P4` header instead of the 6-pin I2S pinout.
- **Fixes:** replaced slab with a metal-lid MEMS can + acoustic port and slim cyan sense ring; added decoupling cap; rebuilt 6-pin header with `VDD GND SD WS SCK L/R`.
- **Verdict:** PASS (7812 tris · 288 KB · 22 × 18 × 8.4 mm, within tolerance)
