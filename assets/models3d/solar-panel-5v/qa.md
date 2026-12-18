# QA — 5V Solar Panel 1W (`solar-panel-5v`)

- **Batch:** batch-13 · **Archetype:** `solar_panel`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Frame_T/B/L/R` (`ANIM_Sense_Frame_*`)

## Stats (from re-imported GLB)
- Size: **110 × 70 × 5.93 mm** vs target [110, 70, 5] mm → diff [0.0, 0.0, 0.93] mm · within tolerance: **True**
- Triangles: **7888** · GLB: **488 KB** · objects: 239
- Materials: ANIM_Sense_Mat, Ink_#1A1B1F, Junction_Black, Junction_Lid, Junction_Screw, Solar_Backsheet, Solar_Cell_0, Solar_Cell_1, Solar_Cell_2, Solar_Frame, Solar_Grid, Wire_#1B1B1F, Wire_#D22B2B, Wire_Tin
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
- **Defects found (baseline):** red/black wires were completely embedded inside the solid silver frame block (invisible); cells were plain dark rectangles with wide white gaps and no silver grid; the blue `ANIM_Sense` bar looked like a stray strip across the front cells; frame was a flat slab with cells on top; no junction box or rating marking.
- **Fixes applied (in `tweaks.py`):** rebuilt the panel with a silver back plate and raised aluminum border frame forming a recessed cell tray over a dark backsheet; 4×6 dark-blue cells with subtle shade variation, each with 3 silver busbars and 5 silver fingers; replaced the Sense bar with a thin pulsing outline on the inner frame lip; added a black junction box with lid and two screws on the back frame bar; routed red/black output leads along the frame top to tinned tips (visible in top and iso, bbox unchanged); added bold "5V 1W" rating on the front frame bar (enlarged in second iteration).
- **Second iteration:** inspected all three views — cells/grid/frame/junction box/wires/rating all read clearly, no clipping or floating parts; height 5.93 mm (junction box) is within tolerance.
- **Verdict:** **PASS**

## Working nodes
- `ANIM_Sense_Frame_T/B/L/R` — thin emissive outline on the inner frame lip pulses while simulation is active.

## Limitations (honest)
- Cell grid is 3 busbars + 5 fingers per cell (stylized), not the dense fine-finger pattern of a real panel.
- Wires are routed along the frame top from the junction box to keep base Z=0 and stay inside the 110×70 mm bbox, rather than exiting from the rear face.
- Height is 5.93 mm vs 5 mm target (+0.93 mm, within tolerance) due to the junction box/screws.
- 239 objects because each cell's grid lines are separate meshes (still only 7.9k triangles).
