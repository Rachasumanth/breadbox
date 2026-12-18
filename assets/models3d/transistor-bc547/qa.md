# QA — BC547 NPN Transistor (`transistor-bc547`)

- **Batch:** batch-14 · **Archetype:** `transistor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** none — discrete passive/transistor component (exempt)

## Stats (from re-imported GLB)
- Size: **5.63 × 3.67 × 9.8 mm** vs target [6, 5, 10] mm → diff [-0.37, -1.33, -0.2] mm · within tolerance: **True**
- Triangles: **1654** · GLB: **63.0 KB** · objects: 5
- Materials: TO92_Black, Ink_#D0D0D0, Metal_Silver
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA (2 inspected iterations)
**Defects found (iteration 1):**
- Body was an octagonal blob (large 1.3 mm bevel on a 3.7×3.2×6 box) with no flat TO-92 face, and the body was too tall relative to the legs.
- Legs were thick round rods clustered too closely (±1.2 mm) instead of TO-92's 2.54 mm pitch flat leads.
- Marking looked tilted in iso and the outer legs appeared detached from the body in the first tweak pass.

**Fixes applied (`batch-14/tweaks.py`):**
- Rebuilt body as a flat-faced moulded TO-92-style block 5.2 × 3.6 × 4.6 mm (small 0.9 mm bevel keeps a clear flat front face) sitting above three long flat leads.
- Legs are 0.55 × 0.28 × 5.6 mm flat strips at ±2.54 mm pitch (real TO-92 pitch), fully under the body footprint so all three join cleanly.
- Replaced marking with horizontal bold "BC547" extruded on the flat front face (y = -1.84), correctly oriented in front and iso views; body widened to 5.2 mm so outer legs emerge from the body corners.

**Iteration 2 inspection:** Contact sheet, iso, front and top renders confirm a recognisable TO-92 package with a flat marked face, horizontal readable "BC547", three evenly spaced flat legs touching the body, base on Z=0, no floating/clipped parts.

**Verdict:** **PASS**

## Honest limitations
- Body is a rounded box approximation of the true TO-92 D-shaped moulding (no ejector dimple, chamfered back or leg shoulder bends).
- Depth is 3.67 mm vs 5 mm bbox target (still well inside 2.5 mm tolerance); only "BC547" is printed (no pinout C/B/E or lot code).
