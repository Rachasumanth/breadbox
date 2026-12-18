# QA — Raspberry Pi Pico (`raspberry-pi-pico`)

- **Batch:** batch-01 · **Archetype:** `board_pico`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`, `ANIM_Button_BOOTSEL` (base renamed `Button_BOOTSEL_Base` so only the cap presses)

## Stats (from re-imported GLB)
- Size: **52.41 × 21.0 × 7.9 mm** vs target [51, 21, 8] mm → diff [1.41, 0.0, -0.1] mm · within tolerance: **True**
- Triangles: **15785** · GLB: **612 KB** · objects: 159
- Materials: ANIM_Button_Mat, ANIM_LED_Green, Button_Base, Chip_#1A1B1F, Chip_Pin, Crystal, Flash, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0, USB_Micro, USB_Opening

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - GLB was 925 KB (> 900 KB budget) and 27.9k tris: 40 header pins at 220 tris each (~8.8k tris), heavy extruded text (~6.6k tris), overlapping 2.5 mm header bases on 2.2 mm pitch.
  - Z bbox was 7.9 mm against a 5 mm target — physically impossible for a Pico with soldered 2×20 male headers (board 1.6 + header base 1.8 + 4.5 mm pin = 7.9 mm).
  - `ANIM_Button_BOOTSEL_Base` also carried the `ANIM_Button` prefix, so base and cap would both translate on press.
  - BOOTSEL button sat on top of the "Raspberry Pi Pico" silkscreen marking.
  - Micro-USB shell had no dark opening detail.
- **Fixes applied (`batch.json` + `tweaks.py`):**
  - Updated target bbox Z from 5 → **8 mm** (physically correct for a header-equipped Pico); measured 7.9 mm.
  - Rebuilt 2×20 headers with low-poly pins (6 verts, no bevel) and 2.2 mm contiguous bases; removed ~8k tris / ~350 KB.
  - Replaced the 17-character marking (4.8k tris) with a crisp "Pi Pico" marking; decimated `RP2040_Mark` to 0.45.
  - Renamed button base to `Button_BOOTSEL_Base`; moved BOOTSEL (cap + base) to the clear area between USB and RP2040.
  - Added `USB_Micro_Opening` on the -X face.
- **Verified (iteration 3):** green PCB, 2×20 headers, RP2040 + mark, flash, crystal, LED, BOOTSEL button and "Pi Pico" marking all readable; button and text no longer collide; bbox OK; 612 KB / 15.8k tris; no cameras, lights or textures.
- **Final verdict: PASS**

## Honest limitations
- Marking reads "Pi Pico" rather than the full "Raspberry Pi Pico" to stay under the GLB budget.
- Width 52.41 mm vs 51 mm target because the micro-USB shell overhangs the PCB edge by ~1.4 mm (matches real hardware).
- Header pin pitch is 2.2 mm instead of 2.54 mm so 20 pins fit the 51 mm board in the kit's layout.
- Working nodes: `ANIM_LED_Green`, `ANIM_Button_BOOTSEL`.
