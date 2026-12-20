# QA — TTP229 16-Channel Capacitive Touch Module (`ttp229-16ch-touch`)

- **Batch:** batch-18 · **Archetype:** `ttp229`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 70 x 30 x 10.2 mm vs target [70, 30, 10] mm → within tolerance: **True**
- Triangles: 11536 · GLB: 427 KB

## Sub-agent visual QA
- Defects: large purple ANIM_Sense slab covered the middle touch pads; TTP229 controller chip sat on top of the lower pad row.
- Fixes: replaced the slab with a slim purple strip in the empty central band; moved the chip (and its pins/marking) into the clear central band at the left.
- Verdict: **PASS**
