# QA — 5V Active Buzzer (`active-buzzer-5v`)

- **Batch:** batch-09 · **Archetype:** `buzzer`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Vibrate_Body` (whole buzzer shell jitters from `buzzers[cid].on`)
- **QA iterations:** 2 (initial build → rebuild tweak)

## Stats (from re-imported GLB)
- Size: **11.76 × 11.82 × 10.02 mm** vs target [12, 12, 10] mm → diff [-0.24, -0.18, 0.02] mm · within tolerance: **True**
- Triangles: **2056** · GLB: **70 KB** · objects: 7
- Materials: Buzzer_Black, Buzzer_Hole, Buzzer_Top, Ink_#F1F1EC, Metal_Silver
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Body was undersized (10.1 mm diameter vs 12 mm target)** because radius was `min(w,d)*0.42`; the top plate looked too small relative to the nominal part.
   → Widened the shell to 11.76 mm diameter (radius 5.88) with 40-segment smoothness and a matching top cap/ring.
2. **`ACTIVE` marking floated ~0.8 mm in front of the curved shell**, visible as a detached label in iso.
   → Re-seated the text on the front tangent of the new shell (`y = -(r - 0.04)`) with a thicker extrude so it contacts the surface; now reads cleanly in iso and front views.
3. **Pins were mostly buried** under the body (only ~2 mm exposed, one pin hidden in iso).
   → Raised the shell bottom to 2.4 mm and lengthened the two 0.35 mm pins to 3.9 mm; both pins are visible below the body in front view.
4. **Top detail was sparse** (single flat disc + hole).
   → Added a raised ring groove around the central sound hole for a real 12 mm piezo-buzzer look.

## Final inspection
- Black cylindrical active buzzer with top cap, concentric ring groove and central sound hole; white `ACTIVE` marking legible on the front; two metal through-hole pins visible below the shell.
- No clipping or floating parts; base on Z=0 (pin tips), centred X/Y.

## Limitations (honest)
- The `ACTIVE` text is flat tangent geometry on a curved cylinder, so glyph ends have a sub-0.5 mm clearance rather than wrapping the curvature.
- No `+`/`-` polarity marks or underside potting detail; internal piezo element is not modeled.
- Marking is `ACTIVE` only (no voltage/frequency text) to keep it legible at 12 mm scale.

## Verdict: **PASS**
