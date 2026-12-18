# QA — 3.7V LiPo Battery 2000mAh (`lipo-battery-3v7`)

- **Batch:** batch-13 · **Archetype:** `lipo`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Frame_T/B/L/R` (`ANIM_Sense_Frame_*`)

## Stats (from re-imported GLB)
- Size: **50.3 × 26 × 11.7 mm** vs target [50, 27, 12] mm → diff [0.3, -1.0, -0.3] mm · within tolerance: **True**
- Triangles: **7304** · GLB: **277 KB** · objects: 26
- Materials: ANIM_Sense_Mat, Ink_#DCE7F8, Ink_#FFFFFF, Ink_DCE7F8, JST_Cavity, JST_Contact, JST_White, Kapton_Tape, LiPo_Label, LiPo_Seam, LiPo_Silver, Wire_#1B1B1F, Wire_#D22B2B
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
- **Defects found (baseline):** the blue `ANIM_Sense` slab covered the right half of the blue label like a stray patch; the JST connector was a white block standing vertically with two pins pointing up, floating away from the pouch and not connected to the leads; red/black leads were mostly buried in the pouch side; no seam/tape detail; bbox depth was 25.4 mm.
- **Fixes applied (in `tweaks.py`):** rebuilt the silver pouch (44×26×11.4) with folded perimeter seam ridge; placed a clean blue label with bold "3.7V LiPo", divider, "2000mAh" and small "1S 7.4Wh"; replaced the Sense slab with a thin pulsing outline around the label (`ANIM_Sense_Frame_*`); added a yellow Kapton tape patch at the lead exit; routed red/black leads from the pouch end into a horizontal white 2-pin JST housing with dark pin cavities, silver contacts and top latch ribs; bbox now 50.3×26×11.7 mm.
- **Second iteration:** inspected all three views — pouch/label/leads/JST all read clearly, "3.7V LiPo" and "2000mAh" are readable and correctly oriented, no floating parts or clipping.
- **Verdict:** **PASS**

## Working nodes
- `ANIM_Sense_Frame_T/B/L/R` — thin emissive frame around the label pulses while simulation is active.

## Limitations (honest)
- Pouch is a bevelled box with a seam ridge, not a soft pillow-shaped foil surface.
- Depth is 26 mm vs 27 mm target (-1.0 mm, within tolerance); width is 50.3 mm due to the JST housing.
- The black lead sits behind the JST housing in iso/front views (both leads are clearly visible in top view).
- JST connector is simplified (no latch lever or crimp detail).
