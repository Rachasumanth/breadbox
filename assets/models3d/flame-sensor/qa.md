# QA — Flame Sensor Module (`flame-sensor`)

- **Batch:** batch-08 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green` (status LED), `ANIM_Sense` (flame-LED base frame pulse)

## Stats (from re-imported GLB)
- Size: **32 × 14 × 10.2 mm** vs target [32, 14, 10] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **8852** · GLB: **327 KB** · objects: 43
- Cameras/lights/textures in GLB: 0 / 0 / 0
- Materials: ANIM_LED_Green, ANIM_Sense_Mat_Flame, Brass_Screw, Chip_#1A1B1F, Chip_Pin, Flame_LED, Flame_LED_Tip, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Screw_Slot, Silk_#F5F5F0, Trimpot_#1E5BC6

## Sub-agent visual QA (4 inspected iterations)
**Defects found (iteration 1):**
1. 4-pin labels `VCC GND DO AO` were oversized (size 1.15 at 2.54 mm pitch) and jammed together; `DO` was partly covered by the LM393 chip.
2. `FLAME` marking was hidden behind the black flame LED (only "ME" visible).
3. `ANIM_Sense` blue box overlapped the lower-left mounting-hole ring.
4. Trimpot overlapped the lower-right mounting-hole ring.

**Fixes applied (`batch-08/tweaks.py`):**
- Rebuilt LM393 (with readable `LM393` top mark) at (0.6, 0.0) and re-created pin labels at size 0.92 / y = 3.05 — all four labels are fully readable and clear of the chip pins and header base.
- Moved the `FLAME` marking to the front-centre (1.5, −4.7), fully visible.
- Replaced the overlapping sense box with a flame-orange `ANIM_Sense` frame around the flame LED base.
- Moved the trimpot to (9.8, −2.2), size 4.4 mm, clear of the corner mounting ring and LED.

**Final inspection (iteration 4):** Black flame LED, trimpot, LM393, 4-pin header, readable labels, `FLAME` marking, LED and orange sense frame all clean; no clipping/floating; bbox OK.

## Limitations
- Flame LED is a simplified black cylinder + tip (no faceted epoxy dome or wire legs).
- No SMD passives or potentiometer trim slot detail beyond the brass screw.
- `ANIM_Sense` pulses the frame around the flame LED rather than a visible flame.

**Verdict: PASS**
