# QA — ESP32-S3 DevKitC-1 (`esp32-s3-devkitc-1`)

- **Batch:** batch-07 · **Archetype:** `board_esp32s3`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Button_BOOT`, `ANIM_Button_BOOT_Base`, `ANIM_Button_RST`, `ANIM_Button_RST_Base`, `ANIM_LED_Red`, `ANIM_LED_Blue`, `ANIM_LED_RGB_0`

## Stats (from re-imported GLB)
- Size: **56.97 × 28.0 × 11.5 mm** vs target [55, 28, 13] mm → diff [1.97, 0.0, −1.5] mm · within tolerance: **True**
- Triangles: **15788** · GLB: **619 KB** · objects: 40
- Materials: black PCB, metal shield/USB, gold antenna, ink, LEDs, etc. (no textures/images/cameras/lights)

## Sub-agent visual QA

### Iteration 1 defects (iot_kit baseline)
- 44 individual header base cubes + pins (117 objects) made headers visually heavy and the GLB 836 KB.
- Header pin height 9.4 mm swamped the board in iso view.
- USB-C connectors were plain silver boxes with no port opening; BOOT/RST buttons were unlabelled.
- WROOM module marking was very small; no addressable RGB LED despite the real board having one.
- USB connectors overhung the board edge excessively.

### Fixes applied (`tweaks.py`)
- Replaced both headers with continuous low-profile plastic strips + 22 merged pins per row (2.45 mm pitch, 8.0 mm pins): objects 117 → 40, tris 25.3k → 15.8k, GLB 836 KB → 619 KB, Z 12.9 → 11.5 mm.
- Pulled USB-C connectors inward, added dark USB-C port openings on the outer faces.
- Added `BOOT` and `RST` silk labels next to the tactile buttons, enlarged `ESP32-S3-WROOM-1` shield marking.
- Added a WS2812-style RGB LED package (`ANIM_LED_RGB_0`, hue-cycling when active) beside the red/blue status LEDs.

### Iteration 2–3 re-inspection
- Iso/top/front renders show a readable DevKitC-1 board with slim 2×22 header strips (no longer swamp the board), ESP32-S3-WROOM-1 shield + gold PCB antenna, dual USB-C at the left edge, labelled BOOT/RST buttons, red/blue status LEDs and RGB LED. Bbox within tolerance; no clipping/floating parts. PASS.

## Verdict: **PASS**

### Honest limitations
- Header pitch is compressed to 2.45 mm (vs 2.54 mm) so 22 pins fit comfortably within the 55 mm board length.
- USB-C ports are simplified metal blocks with dark slot faces; no internal contacts.
- Module antenna is a set of gold traces rather than a full WROOM-1 antenna keep-out geometry; RGB LED colour cycles procedurally in `modelAnim.ts`.
