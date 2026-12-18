# QA — LED 5mm Red (`led-5mm`)

- **Batch:** batch-02 · **Archetype:** `led`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Dome`, `ANIM_LED_Tip` (emissive brightness from sim LEDs/activity)

## Stats (from re-imported GLB)
- Size: **4.6 × 4.6 × 8.0 mm** vs target [5, 5, 8] mm → diff [-0.4, -0.4, 0.0] mm · within tolerance: **True**
- Triangles: **2624** · GLB: **69 KB** · objects: 5
- Materials: ANIM_LED_Red, LED_Rim, Metal_Silver
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
**Iteration 1 defects found:**
1. Red flange (`LED_Rim`) sat at Z≈0.5 mm, floating on the ground separated from the lens by a visible gap; it looked like a pedestal disc rather than the epoxy rim at the base of the dome.
2. Legs were spaced at 2.8 mm (x ±1.4) instead of the standard 2.54 mm pitch.
3. Dome tip was a flattened sphere (z-scale 0.55) whose equator sat below the cylinder cap, creating a lip/seam where it poked through.

**Fixes applied (`_batches/batch-02/tweaks.py`):**
- Moved `LED_Rim` up to Z=2.35 mm at the base of the lens so legs run from the rim to the ground.
- Set legs to ±1.27 mm (2.54 mm pitch).
- Rebuilt `ANIM_LED_Tip` as a higher-resolution 40×20 sphere with equator at the cylinder top and 0.70 z-scale, giving a full 8.0 mm height and clean dome transition.
- Re-ran batch and re-inspected iso/top/front: red dome + flange + 2 legs reads as a 5 mm LED; bbox OK.

**Verdict: PASS**

**Limitations:** epoxy is rendered with alpha 0.9 and no internal anvil/leadframe; legs are straight (not kinked) and both are the same metal; top-view dome still shows faint radial EEVEE shading facets.
