# QA — 20x4 LCD with I2C Backpack (`lcd-20x4-i2c`)

- **Batch:** batch-11 · **Archetype:** `lcd20x4`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Screen` (live 20×4 LCD overlay), `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **98 × 40 × 12.2 mm** vs target [98, 40, 12] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **8206** · GLB: **393 KB** · objects: 110
- Materials: ANIM_LED_Green, ANIM_Screen_Mat, Hole_Dark, Hole_Gold, Ink_#F5F5F0, LCD_Backlight, LCD_Bezel, LCD_Cell, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0

## Sub-agent visual QA
**Iteration 1 defects**
- Green status LED at (45, 16) sat directly on top of the top-right mounting hole/gold ring, hiding both the hole and LED.
- Pin labels (`GND VCC SDA SCL`) touched the header base edge and read cramped.
- LCD face was a plain blue rectangle with no 20×4 character-cell structure.

**Fixes applied (`_batches/batch-11/tweaks.py`, `_lcd20x4`)**
- Moved `ANIM_LED_Green` to the free right-hand PCB strip at (46.4, 0); it now reads as a distinct green LED clear of both corner holes.
- Moved pin labels to y=16.05, clear of bezel (max y=14.6) and header base (min y=16.75).
- Added a 20×4 grid of 80 thin dark-blue character cells on the `ANIM_Screen` plane (top 0.06 mm above plane, below runtime overlay at +0.14 mm).

**Iteration 2 inspection**
- 20×4 character grid reads as a blue LCD; bezel/window/plane stack clean with no z-fighting; 4-pin I2C header labels readable; `20x4 LCD` marking readable; LED clear; no clipping or floating parts.

**Limitations**
- Character cells are static artwork hidden by the live canvas overlay when the simulator draws real LCD rows.
- I2C backpack (PCF8574) is represented only by the header/LED on the front-facing board; no back-side chip modeled.

**Verdict: PASS**
