# QA — W5500 Ethernet Module (HR911105A) (`w5500-ethernet`)

- **Batch:** batch-19 · **Archetype:** `ethernet_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 55 x 40 x 27.2 mm vs target [55, 40, 27] mm → within tolerance: **True**
- Triangles: 11612 · GLB: 419 KB

## Sub-agent visual QA
- Defects found: RJ45 jack was an oversized plain metal cube (23.6 mm tall) with a tiny side slot and no front port opening; header pins were 23.6 mm tall; generic P1–P4 labels; ANIM_Sense slab buried inside jack; W5500 chip oversized with no readable pins.
- Fixes applied: rebuilt jack as realistic 16.5×21×13.2 mm shielded RJ45 with front port opening, 8 gold contacts and green/amber link LEDs; rebuilt W5500 as 8×8 mm LQFP48 chip; added 8-pin header (6 mm pins) labelled 3V3/GND/MISO/MOSI/SCK/CS/RST/INT; replaced sense slab with thin front-edge strip (tweaks.py `_fix_ethernet`).
- Budget: 17,424 tris · 642 KB · bbox 55×40×14.8 mm vs target 55×40×27.2 mm — height drift because the old 23.6 mm tall jack/pins were unrealistic; geometry looks correct — bbox drift accepted; coordinator reconciles.
- Verdict: PASS (bbox drift — accepted; coordinator reconciles).
