# QA — ESP32-CAM (OV2640) (`esp32-cam`)

- **Batch:** batch-07 · **Archetype:** `board_esp32cam`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`

## Stats (from re-imported GLB)
- Size: **40.0 × 27.0 × 14.0 mm** vs target [40, 27, 14] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **11682** · GLB: **419 KB** · objects: 46
- Materials: black PCB, metal shield, lens glass, lens bezel, dark plastic, ink, LED, etc. (no textures/images/cameras/lights)

## Sub-agent visual QA

### Iteration 1 defects (iot_kit baseline)
- Camera lens was black-on-black with a dark glass disc; the OV2640 lens did not read clearly as a camera.
- ESP32-S shield had no marking; microSD slot was a plain grey block with no slot opening.
- Board label `ESP32-CAM` crowded the microSD slot corner.
- Target bbox Z was already 14.0 mm but lens stack looked flat.

### Fixes applied (`tweaks.py`)
- Added a silver lens bezel ring and dark barrel collar, brightened the coated lens glass to read as an OV2640 lens, and added an `OV2640` marking on the camera housing.
- Added `ESP32-S` marking on the RF shield and dark top/front slot slits to the microSD cage.
- Moved the `ESP32-CAM` board label left, clear of the microSD slot; kept the 2×4 header, gold PCB antenna, red LED and corner holes.

### Iteration 2–3 re-inspection
- Iso/top/front renders show a clearly readable camera lens (silver bezel + blue glass), black PCB, marked ESP32-S shield, gold meander antenna, microSD slot with opening, 2×4 header, red LED and readable `ESP32-CAM` label. Bbox is exact; no clipping/floating parts. PASS.

## Verdict: **PASS**

### Honest limitations
- The camera lens is a stylised cylinder/bezel/glass stack; no internal lens elements or flex cable are modelled.
- Only the red status LED is animated; flash LED and SD card contacts are omitted.
- The 2×4 header sits near the top edge as a compact block (real ESP32-CAM header is on the end edge) to keep the board readable in top view.
