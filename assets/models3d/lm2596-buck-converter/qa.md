# QA — LM2596 Buck Converter (`lm2596-buck-converter`)

- **Batch:** batch-06 · **Archetype:** `power_lm2596`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green` (power LED)
- **Tweaks:** `assets/models3d/_batches/batch-06/tweaks.py` (`_lm2596_buck_converter`)

## Stats (from re-imported GLB)
- Size: **43.34 × 21.0 × 11.14 mm** vs target [43, 21, 12] mm → diff [0.34, 0.0, -0.86] mm · within tolerance: **True**
- Triangles: **11,984** · GLB: **456 KB** · objects: 50 · materials: 16
- No cameras, lights, textures or images in GLB.

## Sub-agent visual QA
Iteration 1 (contact sheet + iso/top/front):
1. **Defect:** trim potentiometer was buried behind/overlapping the output screw terminal (invisible in iso and clipped in top view). **Fix:** moved trim pot to `(8.0, 7.2)` size 3.6 mm, clear of the output terminal (x ≥ 10.5, y ≤ 4) and board edge; added "ADJ" label; visible in top and front views.
2. **Defect:** copper toroid overlapped the input screw terminal edge. **Fix:** moved inductor to `(-4.8, 0.2)` and reduced outer radius to 5.0 mm, giving clearance from input terminal and LM2596 chip.
3. **Defect:** "IN+ IN-"/"OUT+ OUT-" labels collided with the front mounting-hole rings and were partly hidden; LM2596 chip label was close to the output terminal. **Fix:** split labels into per-pole IN+/IN-/OUT+/OUT- at y = -5.35 mm clear of hole rings; recentred chip at `(3.6, 1.0)` with readable "LM2596S"; added "SS34" diode label and "BUCK 3A" marking.
4. Verified: blue PCB, copper toroid, LM2596S chip, SS34 diode, two blue 2-pole screw terminals with silver slotted screws and wire entries, trim pot with brass screw, green LED, readable labels, no clipping/floating parts.

**Verdict: PASS**

## Honest limitations
- Toroid is a smooth copper ring without individual wire turns.
- In the iso shot the output terminal partially hides the trim pot due to the low camera angle; it is clearly visible in top and front views.
- Height is 11.14 mm vs 12 mm nominal (within tolerance); terminal entry holes are simplified dark discs.
