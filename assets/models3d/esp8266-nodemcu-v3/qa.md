# QA — NodeMCU ESP8266 V3 (`esp8266-nodemcu-v3`)

- **Batch:** batch-04 · **Archetype:** `board_nodemcu`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Blue`, `ANIM_Button_FLASH`, `ANIM_Button_RST`

## Stats (from re-imported GLB)
- Size: **50.19 × 26.0 × 13.4 mm** vs target [49, 26, 13] mm → diff [1.19, 0.0, 0.4] mm · within tolerance: **True**
- Triangles: **23192** · GLB: **790 KB** · objects: 119
- Materials: ANIM_Button_Mat, ANIM_LED_Blue, Antenna, Button_Base, Chip_#1A1B1F, Chip_Pin, ESP12_Shield, Hole_Dark, Hole_Gold, Ink_#20242A, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0, USB_Micro
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - Known shield-label concern checked: `ESP8266` on the ESP-12E shield reads correctly left-to-right in top view (not rotated or mirrored); iso perspective only foreshortens it.
  - FLASH and RST tactile buttons had no silkscreen labels, so the two caps were ambiguous.
- **Fixes applied (`tweaks.py`):**
  - Added `FLASH` and `RST` silkscreen labels beneath the respective buttons, clear of the `NodeMCU` marking and border.
- **Re-inspection (iterations 2–3):** iso/top/front confirm `ESP8266` shield label readable, gold PCB antenna at +X, micro-USB at -X, `CP2102` chip label readable, 2×15 headers on long edges, blue LED visible, buttons labelled; no clipping or floating parts.
- **Limitations:** micro-USB is a simple metal shell; antenna is stylised PCB traces rather than a detailed meander; no per-pin D0–D8/A0 silkscreen due to space; GLB is 790 KB (within 900 KB gate, above 700 KB preference) due to dense header/text meshes.

**Verdict: PASS**
