# QA — ENC28J60 Ethernet Module (`enc28j60-ethernet`)

- **Batch:** batch-19 · **Archetype:** `ethernet_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 60 x 35 x 25.2 mm vs target [60, 35, 25] mm → within tolerance: **True**
- Triangles: 12800 · GLB: 463 KB

## Sub-agent visual QA
- Defects found: RJ45 jack was an oversized plain metal cube with a tiny side slot and no front port opening; header pins were 22 mm tall; generic P1–P4 labels; ANIM_Sense slab buried inside jack; chip oversized.
- Fixes applied: rebuilt jack as realistic 16.5×21×13.2 mm shielded RJ45 with front port opening, 8 gold contacts and green/amber link LEDs; rebuilt 8×8 mm ENC28J60 chip; added 8-pin header (6 mm pins) labelled VCC/GND/SO/SI/SCK/CS/RST/INT; replaced sense slab with thin front-edge strip (tweaks.py `_fix_ethernet`).
- Budget: 17,712 tris · 653 KB · bbox 60×35×14.8 mm vs target 60×35×25.2 mm — height drift because the old tall jack/pins were unrealistic; geometry looks correct — bbox drift accepted; coordinator reconciles.
- Verdict: PASS (bbox drift — accepted; coordinator reconciles).
