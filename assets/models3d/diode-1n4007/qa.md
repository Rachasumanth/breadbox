# QA — 1N4007 Rectifier Diode (`diode-1n4007`)

- **Batch:** batch-14 · **Archetype:** `diode`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** none — pure passive/discrete component (exempt)

## Stats (from re-imported GLB)
- Size: **9.85 × 3.69 × 3.68 mm** vs target [10, 4, 4] mm → diff [-0.15, -0.31, -0.32] mm · within tolerance: **True**
- Triangles: **1696** · GLB: **59.1 KB** · objects: 5
- Materials: Diode_Black, Diode_Band, Ink_#D8D8D8, Metal_Silver
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA (2 inspected iterations)
**Defects found (iteration 1):**
- Cathode band sat ~1.5 mm from body centre, leaving an unrealistic black shoulder beyond it (real 1N4007 band is right at the cathode end).
- No device marking on the black body (only recognisable by shape).
- Body slightly thin vs bbox (3.2 mm vs 4 mm).

**Fixes applied (`batch-14/tweaks.py`):**
- Enlarged body to Ø3.6 × 4.8 mm; moved silver cathode band to x=+1.95 mm (flush near the +X end, Ø3.68 mm).
- Added extruded "1N4007" marking on the front face (readable in iso and front views; correctly oriented left-to-right).
- Lengthened leads to Ø0.5 × 2.65 mm for a 9.85 mm overall span, centred on the body axis.

**Iteration 2 inspection:** Contact sheet and iso/top/front renders show a black axial rectifier with a prominent silver cathode band at one end, readable "1N4007" marking, and centred leads; no floating/clipped geometry.

**Verdict:** **PASS**

## Honest limitations
- The "1N4007" marking is flat extruded text tangent to the curved body, so glyph ends sit slightly proud of the cylinder surface in extreme close-up.
- Band is plain metallic silver (no polarity "+" symbol), leads straight and unbent.
