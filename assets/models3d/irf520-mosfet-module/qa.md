# QA — IRF520 MOSFET Switch Module (`irf520-mosfet-module`)

- **Batch:** batch-13 · **Archetype:** `mosfet_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red` (relay-state bound)

## Stats (from re-imported GLB)
- Size: **34 × 18 × 14.4 mm** vs target [34, 18, 16] mm → diff [0.0, 0.0, -1.6] mm · within tolerance: **True**
- Triangles: **8400** · GLB: **318 KB** · objects: 41
- Materials: ANIM_LED_Red, Entry_Dark, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, MOSFET_Black, MOSFET_Hole, MOSFET_Tab, Metal_Silver, PCB_Main, Plastic_Black, SMD_#1A1B1F, SMD_#8C6A43, SMD_#B08A5A, Screw_Silver, Screw_Slot, Silk_#F5F5F0, Terminal_#1E5BC6
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
- **Defects found (baseline):** MOSFET legs hovered above the PCB in front of the silver tab and visually pierced the tab; the red LED overlapped the top-left mounting-hole ring; the TO-220 read as a black box with a thin strip rather than a real tab-and-epoxy package; header pins were excessively long (12 mm) just to reach 16 mm.
- **Fixes applied (in `tweaks.py`):** rebuilt the TO-220 with a taller silver mounting tab (with through-hole) behind the black epoxy body, proper "IRF520" body marking, and three legs landing on the PCB; moved the red LED clear of the mounting hole; placed the 3-pin header (SIG/VIN/GND) at the back edge with readable labels and realistic 6.2 mm pins; kept the blue 2-pin screw terminal with silver slotted screws and side wire entries; added SMD passives; enlarged the front "IRF520" silk label.
- **Second iteration:** inspected all three views — terminal, TO-220, header labels and LED are clear, no overlaps/floating parts; height 14.4 mm (diff -1.6 mm) is inside the ±2.5 mm tolerance and matches realistic TO-220/header proportions.
- **Verdict:** **PASS**

## Working nodes
- `ANIM_LED_Red` — indicator LED lens. The simulator models this board as a relay-type switch (`relays[cid].on`); `modelAnim.ts` drives LED brightness from relay state, so the LED lights when the MOSFET output is on.

## Limitations (honest)
- No moving armature/lever node: a real IRF520 module has no moving part, so the relay state is shown via the LED rather than a fake actuator.
- Height is 14.4 mm vs 16 mm target (within tolerance) to keep realistic TO-220 and header pin lengths.
- Header pins are partly occluded by the TO-220 body in the front/iso views (fully visible and labelled in top view).
- Screw terminal has simplified wire-entry holes, not full clamping hardware.
