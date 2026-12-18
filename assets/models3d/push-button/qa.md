# QA — Push Button Tactile (`push-button`)

- **Batch:** batch-02 · **Archetype:** `push_button`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Button_Cap` (translates down when virtual input is pressed), `ANIM_Button_Cap_Base`

## Stats (from re-imported GLB)
- Size: **10.96 × 10.96 × 7.6 mm** vs target [12, 12, 7] mm → diff [-1.04, -1.04, 0.6] mm · within tolerance: **True**
- Triangles: **2352** · GLB: **77 KB** · objects: 16
- Materials: ANIM_Button_Mat, Button_Base, Metal_Silver, Tact_Base, Tact_Top
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
**Iteration 1 defects found:**
1. All four corner legs were floating detached outside the black switch body (no physical connection to the housing).
2. First fix attempt pulled legs inboard to y ±3.6 mm, which shrank the Y footprint to 8.1 mm and failed the 12 mm bbox tolerance; the simple horizontal tabs also read as T-shaped pegs.

**Fixes applied (`_batches/batch-02/tweaks.py`):**
- Kept the four legs at their original ±5.04 mm corner positions (restoring ~11 mm footprint) and added L-shaped metal leads from each body side to its corner leg.
- Re-ran batch and re-inspected iso/top/front: black body with steel top plate, round chrome `ANIM_Button_Cap`, and 4 connected corner legs; bbox within tolerance.

**Verdict: PASS**

**Limitations:** legs are simplified L-shaped flat leads with straight vertical pins (no kinked through-hole bends); cap is a plain cylinder with no embossed marking; body is slightly under the 12 mm target in X/Y (10.96 mm) but within the ±2.5 mm gate.
