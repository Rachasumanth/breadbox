# QA — Arduino Nano V3 (`arduino-nano-v3`)

- **Batch:** batch-01 · **Archetype:** `board_nano`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`, `ANIM_LED_Red`, `ANIM_LED_Yellow`

## Stats (from re-imported GLB)
- Size: **44.32 × 18.3 × 10.4 mm** vs target [43.2, 18.3, 10] mm → diff [1.12, 0.0, 0.4] mm · within tolerance: **True**
- Triangles: **18844** · GLB: **623 KB** · objects: 112
- Materials: ANIM_LED_Green, ANIM_LED_Red, ANIM_LED_Yellow, Chip_#1A1B1F, Chip_Pin, Crystal, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Reset_Base, Reset_Cap, Silk_#F5F5F0, USB_Mini, USB_Opening

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - Reset button was a tall plain black cylinder that read more like a capacitor than a tactile switch.
  - Mini-USB shell had no dark opening detail.
  - Only one board status LED (green) — real Nano has power (red) and TX (yellow) LEDs alongside the D13 LED.
- **Fixes applied (`tweaks.py`):**
  - Rebuilt reset as square black housing (`Reset_Base`) with silver plunger (`Reset_Cap`).
  - Added dark `USB_Mini_Opening` on the -X face of the USB shell.
  - Added `ANIM_LED_Red` (power) and `ANIM_LED_Yellow` (TX) beside the existing `ANIM_LED_Green`.
- **Verified (iteration 2):** 2×15 headers, ATmega328P with readable chip mark, crystal, reset switch, Mini-USB, mounting holes, "NANO V3" silkscreen and all three LEDs read clearly in iso/top/front; nothing floating or clipped; bbox OK; 623 KB / 18.8k tris; no cameras, lights or textures.
- **Final verdict: PASS**

## Honest limitations
- ATmega328P is modelled as a DIP-style package (14 pins/side) rather than the real 32-pin TQFP; chip is larger than scale to keep the marking readable.
- No ICSP 2×3 header or per-pin silkscreen labels; 44.3 mm length includes ~1 mm USB overhang vs the 43.2 mm target.
- Working nodes: `ANIM_LED_Green`, `ANIM_LED_Red`, `ANIM_LED_Yellow` bind to board LED/activity state.
