# QA — HX711 + 5kg Load Cell Kit (`hx711-load-cell`)

- **Batch:** batch-11 · **Archetype:** `hx711`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Gauge` (strain gauge pulses), `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **52 × 22 × 8.75 mm** vs target [52, 22, 9] mm → diff [0.0, 0.0, -0.25] mm · within tolerance: **True**
- Triangles: **13690** · GLB: **508 KB** · objects: 64
- Materials: ANIM_LED_Green, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Ink_#2A2D33, Ink_#C9CCD0, Ink_#F5F5F0, LoadCell_Alu, LoadCell_Line, LoadCell_Pocket, LoadCell_Ring, Metal_Silver, PCB_Main, Plastic_Black, Resistor_Black, SMD_Ceramic, Strain_Gauge, Strain_Grid

## Sub-agent visual QA
**Iteration 1 defects**
- Load-cell bar (52×11×7 mm, centered front) completely hid the red HX711 PCB behind it in iso view; the bar also floated 1 mm above the ground plane.
- Strain gauge and `ANIM_Sense` overlapped as two competing yellow rectangles; mounting holes were flat dark squares; `HX711 + 5kg` text ran through the header bases; pin labels `VCC/GND` were clipped by the HX711 chip; only one header existed.

**Fixes applied (`_batches/batch-11/tweaks.py`, `_hx711`)**
- Rebuilt the kit side-by-side within the exact 52×22×9 mm footprint: silver aluminum load-cell bar (52×10.4×8.4 mm) on the back half resting on Z=0, red HX711 PCB (34×10.4×1.6 mm) on the front half resting on Z=0.
- Bar now has a milled pocket with amber Kapton strain gauge (`ANIM_Sense_Gauge`) plus 5-bar foil grid, dark bore + metal chamfer rings for two end mounting holes and a centre tapped hole, a scribe line, and a readable `5kg` marking.
- PCB now has a clearly visible HX711 IC with pins and label, two SMD passives, a 4-pin MCU header (`VCC GND DT SCK`) with readable labels, a second 4-pin load-cell header (`E+ E- A+ A-`) along the left edge, `HX711 + 5kg` / `LOAD CELL AMP` markings clear of pads, and a green power LED (`ANIM_LED_Green`).

**Iteration 2 inspection**
- Bar + red PCB both read clearly in iso/top/front; strain gauge, holes, headers, chip, labels and LED all visible and unclipped; both pieces sit on Z=0 with no floating/intersection; bbox exact in X/Y and 8.75 mm tall.

**Limitations**
- Load-cell mounting holes are represented by dark bores + chamfer rings on the top face rather than boolean through-holes (keeps topology clean and cheap).
- The four-wire load-cell lead between bar and PCB is not modeled; headers are shown as pin headers only.

**Verdict: PASS**
