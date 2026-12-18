# QA — ESP-01 ESP8266 Wi-Fi Module (`esp-01-wifi`)

- **Batch:** batch-15 · **Archetype:** `comm_esp01`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red` (power), `ANIM_LED_Blue` (TX/status)
- **QA iterations:** 3 (baseline build → full rebuild via `tweaks.py` → chip/header spacing fix and re-inspection)

## Stats (from re-imported GLB)
- Size: **14.0 × 25.0 × 8.0 mm** vs target [14, 25, 8] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **11742** · GLB: **447 KB** · objects: 65
- Materials: ANIM_LED_Blue, ANIM_LED_Red, Antenna, Chip_#1A1B1F, Chip_Flash, Chip_Pin, Header_Plastic, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, PCB_Main, Silk_#F5F5F0
- No cameras, lights, images or textures.

## Defects found → fixes
1. **"ESP-01" label was hidden under the ESP8266 chip** (placed at y = 0 while the chip spans y −0.5…4.5), so the board had no readable model marking.
   → Moved the chip and placed a bold `ESP-01` silkscreen label in the clear area between the antenna and chip; readable in iso/top/front.
2. **2 × 4 header overhung the PCB edge** — the outer row sat at y = 12.3 mm with 2.5 mm bases extending past the 25 mm board (bbox was 26.05 mm), and bases merged into solid blocks.
   → Rebuilt the header as 8 distinct 2.25 mm black bases on 2.54 mm pitch with square silver pins inside the board edge (outer base edge 12.33 mm), pin tops exactly at 8.0 mm.
3. **Flash chip overlapped the header row and was touching the ESP8266 pins** in iteration 2.
   → Shifted the ESP8266 to y = 0.3, resized/moved the SOIC-8 flash chip to 4.0 × 2.8 mm at y = 5.5 with 8 side pins and a `25Q80` mark; visible gaps now separate chip pins, flash and header.
4. **Antenna was four plain straight gold bars** and the board only had one (blue) LED with oversized corner holes.
   → Replaced with a proper meandered gold PCB antenna (5 bars + 4 alternating end links), added the missing red power LED alongside the blue status LED, and reduced to two small gold-rimmed mounting holes at the antenna end clear of traces.
5. **Corner holes were oversized and clashed with the header/antenna.**
   → Smaller r = 0.85 mm holes with 0.4 mm gold rings placed at (±5.35, −10.7), fully visible and clear of the meander.

## Final inspection
- Blue PCB with meandered gold antenna, ESP8266 QFN (with pins and `ESP8266` mark), `25Q80` SOIC-8 flash, 2 × 4 header, red + blue SMD LEDs, two mounting holes, white silk border and readable `ESP-01` marking.
- No clipping, floating parts or hidden labels; base on Z=0 and centred X/Y; header pins define the exact 8.0 mm height.

## Limitations (honest)
- Flash chip is marked `25Q80` generically; the QFN is labelled `ESP8266` rather than the full `ESP8266EX` part number.
- Only two mounting holes (antenna end) are modelled to keep them clear of the header footprint.
- No castellated edge pads or underside components are modelled (top-side view model).

## Verdict: **PASS**
