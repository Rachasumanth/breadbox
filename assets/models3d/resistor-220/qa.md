# QA — Resistor 220Ω (`resistor-220`)

- **Batch:** batch-02 · **Archetype:** `resistor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** — (pure passive, exempt from simulation-bound nodes)

## Stats (from re-imported GLB)
- Size: **9.8 × 3.2 × 3.2 mm** vs target [10, 4, 4] mm → diff [-0.2, -0.8, -0.8] mm · within tolerance: **True**
- Triangles: **1620** · GLB: **45 KB** · objects: 7
- Materials: Band_#8B5A2B, Band_#D22B2B, Band_#D4A437, Metal_Silver, Resistor_Beige
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
**Iteration 1 inspection:**
- Inspected iso/top/front: beige axial body with 4 colour bands in correct order red–red–brown–gold (220 Ω ±5%), metallic axial leads attached at both ends, no floating or clipped parts, labels not applicable.
- No defects found; no tweak required for this part.

**Verdict: PASS**

**Limitations:** body diameter is slightly under the 4 mm target (3.2 mm) though within the ±2.5 mm tolerance; bands are plain coloured cylinders (no printed value text); leads are straight and not kinked for breadboard insertion.
