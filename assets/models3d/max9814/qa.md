# QA — MAX9814 Electret Microphone AGC Module (`max9814`)

- **Batch:** batch-17 · **Archetype:** `bio_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 22 x 18 x 8.2 mm vs target [22, 18, 8] mm → within tolerance: **True**
- Triangles: 6786 · GLB: 251 KB

## Sub-agent visual QA
- **Defects:** oversized red `ANIM_Sense` slab covered the mic and floated over the board; only a flat hole represented the electret capsule; generic `P1..P4` header.
- **Fixes:** built a proper electret mic capsule with dark mesh top and slim red sense ring; replaced tiny MEMS block with labelled MAX9814 amp IC; rebuilt 5-pin header with `VCC GND OUT AGC GAIN`.
- **Verdict:** PASS (11246 tris · 412 KB · 22 × 18 × 8.4 mm, within tolerance)
