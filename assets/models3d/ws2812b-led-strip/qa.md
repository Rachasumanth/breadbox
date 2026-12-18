# QA — WS2812B Addressable RGB Strip (`ws2812b-led-strip`)

- **Batch:** batch-09 · **Archetype:** `led_strip`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_RGB_0` … `ANIM_LED_RGB_7` (8 addressable RGB pixels, brightness driven from `leds` / strip display state)
- **QA iterations:** 3 (initial build → full rebuild tweak → final label/pad spacing fix)

## Stats (from re-imported GLB)
- Size: **100 × 12 × 5.4 mm** vs target [100, 12, 6] mm → diff [0.0, 0.0, -0.6] mm · within tolerance: **True**
- Triangles: **7152** · GLB: **274 KB** · objects: 41
- Materials: ANIM_LED_RGB_0..7, Ink_#F5F5F0, PCB_Main, Pixel_Notch, Pixel_White, Silkscreen_White, Strip_Pad
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Pixel 0 collided with the 5V/DIN/GND solder pads** (initial iso/top showed the first 5050 package sitting on top of the gold pads and labels).
   → Moved the 3 pads and labels into a dedicated left end-zone (`x = -47.4 … -40.6`), added a white cut-line and direction arrow, and re-spaced the 8 pixels evenly from `x = -30` to `+40`.
2. **Labels were cramped at the back edge and the strip had no part marking.**
   → Enlarged `5V`, `DIN`, `GND` silk labels to 1.0 mm and added a rotated `WS2812B` silk marking plus three daisy-chain output pads on the right end.
3. **WS2812B text overlapped the output pads** in the second top render.
   → Moved the `WS2812B` text inward (`x = 44.8`) and the output pads outward (`x = 48.3`); confirmed clear separation in the final top view.
4. **Packages were too flat** (height 4.1 mm vs 6 mm target).
   → Raised the white 5050 bases to 2.0 mm and emissive lenses to 1.8 mm (height now 5.4 mm) and added corner notch detail.

## Final inspection
- Black strip PCB with white silkscreen edges/cut line, 3 gold input pads with readable `5V DIN GND` labels, arrow, 8 white-based 5050 pixels with distinct R/G/B/C/W lens colors, and readable vertical `WS2812B` marking at the free right end.
- No clipping, floating parts or hidden markings. Base sits on Z=0, centred X/Y.

## Limitations (honest)
- 5050 LEDs are simplified as beveled white base + colored emissive lens (no internal bond wires or 4 corner solder fillets).
- Height is 5.4 mm vs the 6 mm nominal bbox (within ±2.5 mm tolerance); the strip has no adhesive backing tape.
- Pads/labels are modeled on the top side only; underside copper traces are not represented.

## Verdict: **PASS**
