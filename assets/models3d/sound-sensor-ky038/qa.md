# QA — Sound Sensor KY-038 (`sound-sensor-ky038`)

- **Batch:** batch-08 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green` (status LED), `ANIM_Sense` (microphone collar pulse)

## Stats (from re-imported GLB)
- Size: **32 × 14 × 10.2 mm** vs target [32, 14, 10] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **10304** · GLB: **380 KB** · objects: 43
- Cameras/lights/textures in GLB: 0 / 0 / 0
- Materials: ANIM_LED_Green, ANIM_Sense_Mat_Sound, Brass_Screw, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, Mic_Dark, Mic_Metal, PCB_Main, Plastic_Black, Screw_Slot, Silk_#F5F5F0, Trimpot_#1E5BC6

## Sub-agent visual QA (4 inspected iterations)
**Defects found (iteration 1–2):**
1. Pin labels `VCC GND DO AO` jammed together; `DO` overlapped by the LM393 chip.
2. `SOUND` marking was completely hidden under the electret mic capsule.
3. `ANIM_Sense` box overlapped the lower-left mounting-hole ring.
4. LM393 slightly touched the mic capsule edge.
5. Trimpot overlapped the lower-right mounting-hole ring.
6. First fix pass: sense collar outer edge touched the `VCC` label (iteration 2 top view).

**Fixes applied (`batch-08/tweaks.py`):**
- Moved LM393 to (2.2, 0.0) with readable `LM393` mark; re-created pin labels at size 0.92 / y = 3.05, all readable.
- Moved `SOUND` marking to the front-right (4.2, −4.9), fully visible.
- Moved microphone capsule 0.2 mm forward (y = −1.4) and replaced the sense box with a `ANIM_Sense` collar (outer r 4.15) that clears both the `VCC` label and board border.
- Moved trimpot to (9.8, −2.2), size 4.4 mm, clear of the corner mounting ring.

**Final inspection (iteration 4):** Silver electret capsule with dark top, blue sense collar, LM393, trimpot, 4-pin header, readable labels, `SOUND` marking and LED all clean; no clipping/floating; bbox OK.

## Limitations
- Electret capsule is a smooth metal cylinder without mesh/screen perforations or solder pads.
- No SMD passives or mic bias components.
- `ANIM_Sense` is a collar around the mic rather than an acoustic waveform.

**Verdict: PASS**
