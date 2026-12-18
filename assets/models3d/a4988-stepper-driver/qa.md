# QA — A4988 Stepper Driver (StepStick) (`a4988-stepper-driver`)

- **Batch:** batch-10 · **Archetype:** `driver_a4988`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red` (fault/status LED lens, emissive)

## Stats (from re-imported GLB)
- Size: **20.0 × 15.0 × 12.2 mm** vs target [20, 15, 12] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **14648** · GLB: **504 KB** · objects: 88
- Materials: ANIM_LED_Red, Brass_Screw, Chip_#1A1B1F, Chip_Pin, Heatsink, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Screw_Slot, Silk_#F5F5F0, Trimpot_#1E5BC6
- No cameras, lights or textures in GLB.

## Sub-agent visual QA (2 inspected iterations)
### Defects found in initial render (iteration 1)
1. Finned heatsink floated 0.5 mm above the A4988 chip top (visible gap in front view).
2. Blue trimpot overlapped the bottom-right 2×8 header pin/base.
3. Red LED sat on the top-right gold mounting-hole ring and header base.
4. `A4988` board silkscreen at y = -5.7 mm was hidden underneath the bottom header.
5. Chip mark `A4988` was fully covered by the heatsink (wasted triangles) and fins were thick/blocky.

### Fixes applied (`batch-10/tweaks.py` → `_fix_a4988`)
- Rebuilt heatsink seated directly on the chip top (base at z = 2.9–3.9) with 7 thinner fins; removed the fully occluded chip mark.
- Moved trimpot to the free right-hand strip (x = 6.9, y = 0), clear of chip, headers and holes.
- Moved `ANIM_LED_Red` to the symmetric left strip (x = -7.3, y = 0).
- Moved `A4988` label to the clear top strip (y = +3.75) and added `STEPSTICK` marking in the bottom strip (y = -3.75).
- Re-rendered and re-inspected iso/top/front: heatsink sits flush, headers/pot/LED no longer collide, markings readable.

## Verdict
**PASS** — 20 × 15 × 12.2 mm, bbox within tolerance, 14.6k tris / 504 KB, red StepStick PCB, A4988 QFN, seated finned heatsink, trimpot, 2×8 headers, readable labels, working `ANIM_LED_Red` node.

### Honest limitations
- The A4988 package itself is mostly hidden under the heatsink (as on a real StepStick); its pin rows remain visible at the heatsink edges.
- Header pins are modelled straight up; no microstepping jumper labels or underside pin row are modelled.
