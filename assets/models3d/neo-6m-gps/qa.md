# QA — NEO-6M GPS Module (`neo-6m-gps`)

- **Batch:** batch-05 · **Archetype:** `gps`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`, `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **25 × 25 × 9.2 mm** vs target [25, 25, 9] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **9532** · GLB: **355 KB** · objects: 49
- Materials: ANIM_LED_Red, ANIM_Sense_Mat, Chip_#1A1B1F, Chip_Pin, GPS_Ceramic, GPS_Patch, GPS_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0
- Cameras/lights/textures: none

## Sub-agent visual QA

### Iteration 1 — defects found
1. **Ceramic antenna hidden:** the mint-green `ANIM_Sense` box (14 × 14 × 4 mm) encased the entire 13.5 × 13.5 × 4.2 mm ceramic patch antenna, so the antenna read as a glowing green cube instead of cream ceramic with a gold patch.
2. **Chip clipped into antenna:** the `NEO-6M` chip at (5.5, −6.3) overlapped the antenna corner, with part of the chip and its pins buried under the antenna body.
3. **LED on mounting hole:** the red LED at (9.5, −9.9) sat inside the bottom-right mounting hole ring.
4. Marking text occupied the area needed to relocate the chip.

### Iteration 2 — fixes applied (`batch-05/tweaks.py`)
1. Deleted the enclosing sense box; rebuilt the antenna as visible cream ceramic (13.0 × 13.0 × 4.2 mm) with gold top patch and feed pin, and made `ANIM_Sense` a thin glowing plate under the antenna footprint (visible as a rim around its base).
2. Moved the `NEO-6M` chip to (4.4, −8.8) so it is clear of both the antenna and the corner hole, with readable `NEO-6M` label and 8 pins/side.
3. Relocated the red `ANIM_LED_Red` to the top-left corner clear of the hole, header and antenna.
4. Moved the `GY-NEO6MV2` marking to the lower-left front edge clear of the chip and holes.

### Re-inspection
Iso/top/front renders confirm the cream ceramic patch antenna with gold top, green sense rim, visible `NEO-6M` chip clear of the antenna, readable `VCC GND TX RX` pin labels and `GY-NEO6MV2` marking, red LED clear of all holes, 4-pin header; no clipping or floating parts. Bbox centred X/Y with base at Z=0.

### Honest limitations
- Overall height 9.2 mm vs 9 mm target (header pin tips define the top; within tolerance).
- Simplified GY-NEO6MV2 board: no backup battery, EEPROM or extra passives; antenna is a single ceramic block with a gold patch; sense node is a non-physical glowing base plate.

### Verdict: **PASS**
