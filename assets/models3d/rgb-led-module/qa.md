# QA — RGB LED Module (`rgb-led-module`)

- **Batch:** batch-09 · **Archetype:** `rgb_led`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_R`, `ANIM_LED_G`, `ANIM_LED_B` (emissive dies inside clear dome)
- **QA iterations:** 3 (initial build → full rebuild tweak → final silk label position fix)

## Stats (from re-imported GLB)
- Size: **15 × 15 × 7.95 mm** vs target [15, 15, 8] mm → diff [0.0, 0.0, -0.05] mm · within tolerance: **True**
- Triangles: **6930** · GLB: **247 KB** · objects: 33
- Materials: ANIM_LED_B, ANIM_LED_G, ANIM_LED_R, Ink_#F5F5F0, LED_Package, Metal_Silver, PCB_Main, Plastic_Black, RGB_Dome_Clear, SMD_Cap, SMD_Resistor, Silk_#F5F5F0
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Header pins had no R/G/B/GND labels** and the 4-pin header used tall, bulky blocks crowding the dome.
   → Rebuilt the header on a 2.54 mm pitch at the back edge with a 2.0 mm insulator, slimmer pins reaching the 8 mm height, and readable `R`, `G`, `B`, `GND` silk labels.
2. **Clear dome was oversized and off-centre**, reading as a large ball floating over the board; no series resistors present.
   → Replaced with a proper 5 mm LED profile: white 3.2 mm package base, clear cylindrical lens body + domed cap, three emissive R/G/B dies inside, and three SMD series resistors flanking the LED.
3. **`RGB` silk label crossed the bottom border line** in the second top render.
   → Moved the label to `y = -5.45` and reduced it to 1.25 mm; it now sits cleanly inside the silk border.

## Final inspection
- Black PCB with white border, 4-pin header with clear `R G B GND` labels, clear domed RGB LED showing red/green/blue dies, three SMD resistors with silver end caps, and `RGB` marking at the front.
- No clipping, floating parts or obscured labels; base on Z=0, centred X/Y.

## Limitations (honest)
- Clear lens is a simple alpha-blended shell (no refraction or internal reflector cup).
- Header pins are straight round pins; no 0.1" female housing/retaining tab.
- Resistors are simplified 2-terminal chip bodies without value markings.

## Verdict: **PASS**
