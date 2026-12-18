# QA — Mini Submersible Pump 5V (`pump-5v-mini`)

- **Batch:** batch-01 · **Archetype:** `pump`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Spin_X_Impeller`, `ANIM_Spin_X_Blade_0..3`, `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **38.1 × 25.2 × 24.62 mm** vs target [40, 25, 25] mm → diff [-1.9, 0.2, -0.38] mm · within tolerance: **True**
- Triangles: **3396** · GLB: **109 KB** · objects: 17
- Materials: ANIM_Sense_Mat, Dupont_#1A1B1F, Metal_Silver, Pump_Base, Pump_Blue, Pump_Impeller, Pump_Intake, Pump_Nozzle, Wire_#1B1B1F, Wire_#D22B2B

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - `ANIM_Sense` box sat below the curved body top and poked through as two stray cyan strips instead of a clean sensor indicator.
  - Solid black intake cylinder fully enclosed the spinning impeller/blades, hiding the working node.
  - Base disc was 27.2 mm wide (larger than the 25 mm target) and bbox Z was 22.5 mm (-2.5 mm, at tolerance edge).
  - Wires and Dupont connector were routed on the +Y (back) side and hidden in all three QA views.
- **Fixes applied (`tweaks.py`):**
  - Rebuilt the pump: 22 mm-diameter body raised to 24.62 mm overall, base reduced to 23.8 mm diameter, nozzle sized to the target.
  - Replaced the closed intake with an open ring so the white impeller and 4 blades are visible from the inlet side; kept `ANIM_Spin_X_*` names so the pivot spins around the pump axis.
  - Replaced the poking sense box with a clean emissive band (`ANIM_Sense`) wrapped around the body.
  - Routed the 2-wire lead and Dupont connector to the visible front (-Y) side, resting clear of the base.
- **Verified (iteration 2):** blue cylindrical pump with white outlet nozzle, black open intake ring, cyan sense band, black base, front-routed red/black leads and 2-pin connector; no clipping/floating; bbox OK; 109 KB / 3.4k tris; no cameras, lights or textures.
- **Final verdict: PASS**

## Honest limitations
- Impeller and blades are inside the inlet ring facing -X, so they are visible from the inlet side but mostly hidden in the front-right iso QA view; the working node itself is correct.
- Wires are short stubs terminating in a Dupont plug rather than a long power lead; outlet nozzle is simplified (no barb/threads).
- Working nodes: `ANIM_Spin_X_Impeller` + `ANIM_Spin_X_Blade_0..3` (single spin pivot), `ANIM_Sense`.
