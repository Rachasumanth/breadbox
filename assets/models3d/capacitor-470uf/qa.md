# QA — Capacitor 470uF 16V (`capacitor-470uf`)

- **Batch:** batch-03 · **Archetype:** `electrolytic`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** none (passive component — exempt)

## Stats (from re-imported GLB)
- Size: **9.9 × 10.27 × 11.86 mm** vs target [10, 10, 12] mm → diff [-0.1, 0.27, -0.14] mm · within tolerance: **True**
- Triangles: **2938** · GLB: **111 KB** · objects: 17
- Materials: Cap_Blue, Cap_Ink, Cap_Leg, Cap_Rubber, Cap_Stripe, Cap_Top, Cap_Vent, Ink_#EEF2F8
- GLB hygiene: 0 cameras, 0 lights, 0 textures/images

## Sub-agent visual QA

**Iteration 1 (baseline):** defects found
- Can only 8.4 mm diameter vs 10 mm target; top was a plain flat disc with no vent/polarity cues.
- White negative stripe was a flat box poking out of the cylinder edge with no minus marks or polarity indication.
- No capacitance/voltage marking; legs short and thin.

**Fixes (via `batch-03/tweaks.py`):** rebuilt blue sleeve can (r 4.95 mm) with rubber bung, 2 metal legs on Z=0, curved white negative stripe (arc shell) with four minus marks, aluminium top with cross vent score and top-side +/− polarity marks, and printed `470uF` / `16V` rating on the sleeve.

**Iteration 2:** defect found
- Rating text at θ = −35° extended past the can silhouette in front view (the "F" overhung the curved edge).

**Fix:** moved rating to θ = −58° (faces the iso camera), reduced sizes to 1.6 / 1.3 mm and placed at r = 4.99 mm so all glyphs stay on the sleeve in iso, front and top views.

**Final inspection:** blue can, white negative stripe with minus marks, `470uF 16V` print, vent cross, +/− top marks and two legs are all readable; nothing floats or clips; text orientation correct in all views. **Verdict: PASS.**

## Limitations
- Printed rating is an extruded flat label tangent to the curved sleeve (no wrapped texture); passive component, no `ANIM_*` node required.
- Top vent is a simplified scored cross; bung/leg lengths are illustrative.
