# QA — Caster Wheel (`caster-wheel`)

- **Batch:** batch-04 · **Archetype:** `caster`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** none required (passive mechanical part)

## Stats (from re-imported GLB)
- Size: **30.0 × 30.0 × 20.0 mm** vs target [30, 30, 20] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **2388** · GLB: **79 KB** · objects: 7
- Materials: Caster_Ball, Caster_Collar, Caster_Metal
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - Bounding box was 27 × 27 × 18 mm (failed target 30 × 30 × 20; `bboxWithinTolerance: false`).
  - Mounting holes were dark cylinders protruding ~0.1 mm above the plate top instead of real recessed holes.
  - Ball merged directly into the plate with no visible stem, boss or socket cup.
- **Fixes applied (`tweaks.py`):**
  - Rebuilt plate at 30 × 30 × 2.6 mm (top Z = 20 mm) and cut four true Ø3.6 mm through-holes with boolean cuts.
  - Added under-plate ribs, central boss, stem, socket ring and a 15.6 mm ball seated on Z = 0.
- **Re-inspection (iterations 2–3):** iso/top/front show clean plate with four through-holes, stem/boss/socket stack and ball resting on ground; no clipping or floating parts; bbox 30 × 30 × 20 mm.
- **Limitations:** simplified static ball caster (no swivel bearing, grease cup or internal ball retainers); holes are plain through-holes, not countersunk screw pockets.

**Verdict: PASS**
