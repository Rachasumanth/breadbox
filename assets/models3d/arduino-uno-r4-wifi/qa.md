# QA — Arduino Uno R4 WiFi (`arduino-uno-r4-wifi`)

- **Batch:** batch-06 · **Archetype:** `board_uno_r4`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Screen` (12×8 LED matrix), `ANIM_Button_RESET` (+ base), `ANIM_LED_Green`, `ANIM_LED_Red`
- **Tweaks:** `assets/models3d/_batches/batch-06/tweaks.py` (`_arduino_uno_r4_wifi`)

## Stats (from re-imported GLB)
- Size: **70.7 × 53.4 × 15.4 mm** vs target [68.6, 53.4, 15] mm → diff [2.1, 0.0, 0.4] mm · within tolerance: **True**
- Triangles: **21,364** · GLB: **720 KB** · objects: 128 · materials: 22
- No cameras, lights, textures or images in GLB.

## Sub-agent visual QA
Iteration 1 (contact sheet + iso/top/front):
1. **Defect:** `ANIM_Screen` plane was exactly coplanar with the top of `LEDMatrix_Back` (z-fighting risk) and the matrix had no bezel/frame; its corner also touched the RA4M1 chip footprint. **Fix:** deleted and rebuilt the matrix at `(-w·0.12, -d·0.25)` with a beveled dark bezel, raised steel frame strips and `ANIM_Screen` 0.05 mm above the bezel top, clear of RA4M1.
2. **Defect:** only one board LED (green) existed. **Fix:** added `ANIM_LED_Red` beside `ANIM_LED_Green`.
3. **Defect:** USB-C and barrel jack had no socket detail. **Fix:** added dark USB-C mouth and round barrel socket on the -X faces.
4. **Defect (budget trim):** added matrix caption text pushed GLB to 798 KB; removed the caption, now 720 KB.
5. Verified: bright blue PCB, USB-C, black barrel jack, RA4M1 chip, ESP32-S3 shield, 12×8 matrix with `ANIM_Screen`, 14-pin headers both sides, reset `ANIM_Button_RESET`, readable "UNO R4 WiFi" / "RA4M1" / "ESP32-S3" markings, no clipping/floating parts.

**Verdict: PASS**

## Honest limitations
- Headers are single 14-pin rows at 4.4 mm pitch; a real Uno R4 has grouped 2.54 mm female headers (10+8 per side) and extra ICSP pins.
- X bbox is 2.1 mm over nominal (within ±2.5 mm) due to the protruding USB-C mouth.
- Matrix renders as a dark live-canvas surface in static QA shots; the scrolling dot-matrix content is generated at runtime by `modelAnim.ts`.
- Silkscreen omits the Arduino infinity logo and small passives.
