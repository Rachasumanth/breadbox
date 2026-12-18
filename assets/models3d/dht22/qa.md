# QA — DHT22 Temp & Humidity (`dht22`)

- **Batch:** batch-02 · **Archetype:** `dht`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense` (pulses while simulation is active)

## Stats (from re-imported GLB)
- Size: **15.0 × 11.73 × 5.62 mm** vs target [15, 12, 6] mm → diff [0.0, -0.27, -0.38] mm · within tolerance: **True**
- Triangles: **3832** · GLB: **137 KB** · objects: 27
- Materials: ANIM_Sense_Housing, DHT_Pin, DHT_Plastic, DHT_Vent, Ink_#233040
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
**Iteration 1 defects found:**
1. `ANIM_Sense` was a large saturated-blue slab across the top vent grid, making the white DHT22 look like it had a blue PCB patch.
2. `DHT22` marking was floating above the top front edge, overlapping the vent grid in iso/front views and inflating the Z bbox (5.91 mm) while the housing itself was only 4.8 mm tall.
3. Vent tiles protruded heavily and housing was narrower than the 15 mm target.

**Fixes applied (`_batches/batch-02/tweaks.py`):**
- Deleted the blue `ANIM_Sense` slab and replaced it with a near-flush, housing-coloured (`#DDE4EA`) thin plate under the vent slots; it still pulses blue while simulating.
- Scaled housing to 15 × 5.5 mm and moved the `DHT22` marking onto the front vertical face; raised vents with the housing and lowered them to sit nearly flush.
- Re-ran batch and re-inspected iso/top/front: white grid housing reads correctly, marking is crisp on the front face, 4 gold pins exit the rear.

**Verdict: PASS**

**Limitations:** vents are stylised raised dark tiles rather than boolean-cut slots; pins are straight rear-exiting gold cylinders (no kink); the sense node is the housing top plate, so its pulse is deliberately subtle rather than a separate indicator.
