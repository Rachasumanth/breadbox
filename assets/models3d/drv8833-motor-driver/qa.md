# QA — DRV8833 Dual Motor Driver (`drv8833-motor-driver`)

- **Batch:** batch-09 · **Archetype:** `driver_drv8833`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green` (power/activity indicator)
- **QA iterations:** 2 (initial build → tweak pass)

## Stats (from re-imported GLB)
- Size: **20 × 15 × 5.9 mm** vs target [20, 15, 6] mm → diff [0.0, 0.0, -0.1] mm · within tolerance: **True**
- Triangles: **12236** · GLB: **446 KB** · objects: 50
- Materials: ANIM_LED_Green, Chip_#1A1B1F, Chip_Pin, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Green LED sat inside the top-right mounting hole** and header ends clipped the gold hole rings in the initial renders.
   → Removed the 4 corner mounting holes/rings on this tiny 20 × 15 mm board (not present on the mini DRV8833 breakout), eliminating both collisions; moved `ANIM_LED_Green` to `(8.25, 3.35)` with a `PWR` label.
2. **Board height was 7.8 mm vs 6 mm target** because header pins used a 4.0 mm minimum.
   → Rebuilt both 6-pin headers with 1.8 mm insulators and 2.5 mm pins, bringing total height to 5.9 mm (within tolerance) and keeping pins fully usable visually.
3. **`DRV8833` silk label at the bottom edge was hidden under the front header** (invisible in top view).
   → Deleted the hidden label and added a new `DRV8833` silk marking between the chip pin row and the front header at `y = -3.95`, readable in top view.
4. **Header insulators overlapped the board edge/holes and looked chunky.**
   → Slimmed bases to 2.2 mm and set 2.54 mm pitch (12.7 mm span) with margins, staying clear of the PCB border and chip pins.

## Final inspection
- Purple PCB with white silk border, two 6-pin headers (2 × 6 = 12 pins) top and bottom, central 16-pin DRV8833 chip with readable chip marking, `DRV8833` silk label between chip and front header, and green `PWR` LED at right.
- No clipping, floating parts or hidden markings; base on Z=0, centred X/Y.

## Limitations (honest)
- No pin-function silk labels (VM/GND/AIN1/AIN2/…) because the 20 × 15 mm board has no free space at this text scale.
- Chip is modeled as a beveled body with flat pins (no pin-1 dot/notch).
- Mounting holes were intentionally omitted to fit the mini-breakout layout and avoid colliding with the headers/LED.

## Verdict: **PASS**
