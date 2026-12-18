# QA — RC522 RFID Reader 13.56MHz (`rc522-rfid`)

- **Batch:** batch-05 · **Archetype:** `rfid`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`, `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **40 × 40 × 7.4 mm** vs target [40, 40, 6] mm → diff [0.0, 0.0, 1.4] mm · within tolerance: **True**
- Triangles: **17598** · GLB: **665 KB** · objects: 79
- Materials: ANIM_LED_Red, ANIM_Sense_Mat, Chip_#1A1B1F, Chip_Pin, Crystal_Metal, Hole_Dark, Hole_Gold, Ink_#D0D0D0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, RFID_Antenna, SMD_Dark, SMD_Tan, Silk_#F5F5F0
- Cameras/lights/textures: none

## Sub-agent visual QA

### Iteration 1 — defects found
1. **MFRC522 chip hidden:** the orange `ANIM_Sense` cube (8 × 8 × 1.3 mm) completely covered the MFRC522 chip, its label and its pins; the centre read as a plain orange square.
2. **Antenna coil cut by mounting holes:** the innermost of 3 gold antenna turns (inset 4.8 mm) ran straight through the corner mounting holes.
3. **No header pin labels** for the 8-pin header; **crystal** was a coin-shaped cylinder rather than a rectangular SMD crystal.
4. Header pins 4.5 mm tall pushed overall height to 8.3 mm (target 6 mm, diff +2.3 mm).

### Iteration 2 — fixes applied (`batch-05/tweaks.py`)
1. Deleted the covering sense cube; rebuilt `MFRC522` as a visible 6 × 6 mm QFN-style chip with 8 pins/side and a bold `MFRC522` top mark, with a thin orange 4-bar `ANIM_Sense` frame around its footprint.
2. Moved mounting holes inward (inset 6.5 mm, r 1.2 mm) and rebuilt the antenna as 4 concentric square gold turns (insets 1.7 / 2.6 / 3.5 / 4.4 mm) clear of holes and silk border.
3. Replaced the crystal with a rectangular metal SMD crystal; added silkscreen pin labels `SDA SCK MOSI MISO IRQ GND RST 3V3` and 4 small SMD passives.
4. Shortened exposed header pins from 4.5 → 3.6 mm → height 7.4 mm (diff +1.4 mm).

### Re-inspection
Iso/top/front renders confirm 4 gold antenna turns clear of the corner holes, readable `MFRC522` chip, rectangular crystal, 8-pin header with readable labels, `RC522` marking, red LED and orange sense frame; no clipping or floating parts. Bbox centred X/Y with base at Z=0.

### Honest limitations
- GLB is 665 KB (under the 900 KB gate and 700 KB preferred cap) because of the many extruded silkscreen labels.
- Antenna is 4 simplified square turns (real RC522 has ~5–6 turns); chip is a stylised leaded package, not a leadless QFN; the sense node is a non-physical glowing frame.

### Verdict: **PASS**
