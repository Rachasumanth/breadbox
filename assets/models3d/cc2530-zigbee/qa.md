# QA — CC2530 Zigbee Module with IPEX (`cc2530-zigbee`)

- **Batch:** batch-19 · **Archetype:** `xbee_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 45 x 30 x 12.2 mm vs target [45, 30, 12] mm → within tolerance: **True**
- Triangles: 11416 · GLB: 381 KB

## Sub-agent visual QA
- Defects found: ANIM_Sense was a large lavender slab sitting on the shield and hiding the marking; gold antenna pad overlapped the top-right corner hole; castellation pads overlapped header labels; LED sat on the bottom-right hole ring; generic P1–P4 labels; no visible IPEX connector despite the model name.
- Fixes applied: replaced sense slab with thin front-edge strip; rebuilt shield with readable "CC2530 / Zigbee 2.4GHz" marking; flat gold castellation pads clear of labels; added gold/dark IPEX u.FL connector; moved LED clear of hole; relabelled header VCC/GND/TXD/RXD (tweaks.py `_fix_xbee`).
- Budget: 13,540 tris · 503 KB · bboxWithinTolerance true.
- Verdict: PASS.
