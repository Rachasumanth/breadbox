# QA — ULN2003 Stepper Driver Board (`uln2003-stepper-driver`)

- **Batch:** batch-09 · **Archetype:** `driver_uln2003`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red` (power/activity indicator)
- **QA iterations:** 2 (initial build → tweak pass)

## Stats (from re-imported GLB)
- Size: **40 × 28 × 10.2 mm** vs target [40, 28, 10] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **12884** · GLB: **477 KB** · objects: 59
- Materials: ANIM_LED_Red, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, JST_Slot, JST_White, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Red power LED sat directly inside the top-right mounting hole** (on top of the gold ring) in the initial iso/top renders.
   → Removed the old LED and placed `ANIM_LED_Red` at `(11.6, 10.9)` clear of both the hole and the IN1–IN4 header, with a `PWR` silk label.
2. **White 5-pin connector was a plain block with 5 bare pins sticking 1.7 mm out of the top.**
   → Rebuilt as a JST-style shroud: white housing with 5 dark socket recesses + recessed metal contacts and a latch tab; added `MOTOR` silk label below it.
3. **IN1–IN4 labels sat tight under the header bases** and the right side of the board was visually unbalanced.
   → Verified labels remain readable below the header bases in top view; `PWR` LED fills the previously empty right side.

## Final inspection
- Blue PCB with white silk border, 4 corner mounting holes, black 16-pin ULN2003 DIP with readable chip marking, 4-pin `IN1–IN4` header at the top edge, white 5-socket motor connector with `MOTOR` label, and red `PWR` LED clear of all holes.
- No clipping, floating parts or hidden labels; base on Z=0, centred X/Y.

## Limitations (honest)
- ULN2003 is modeled as a beveled body with flat gull-wing style pins rather than a true through-hole DIP with notch/pin-1 dot and IC socket.
- The 4 phase indicator LEDs found on some ULN2003 boards are omitted (catalog model calls for a single LED); only one `ANIM_LED_Red` node is present.
- No external stepper wires or screw-terminal detail; board height 10.2 mm comes from the 6.4 mm header pins (0.2 mm over nominal, within tolerance).

## Verdict: **PASS**
