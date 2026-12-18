# QA — 2WD Robot Chassis Kit (`robot-chassis-2wd-kit`)

- **Batch:** batch-15 · **Archetype:** `chassis`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** — (mechanical chassis assembly; no active simulation-bound nodes required)
- **QA iterations:** 3 (baseline build → full rebuild via `tweaks.py` → plate-shading fix and re-inspection)

## Stats (from re-imported GLB)
- Size: **165.0 × 108.0 × 60.0 mm** vs target [165, 108, 60] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **14046** · GLB: **461 KB** · objects: 89
- Materials: Chassis_Acrylic, Chassis_Axle, Chassis_Ball, Chassis_Bracket, Chassis_Can, Chassis_Cap, Chassis_CasterCollar, Chassis_Hub, Chassis_Motor, Chassis_MotorEnd, Chassis_MotorShade, Chassis_Tread, Chassis_Wheel, Metal_Silver, Standoff
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Wheels were tiny (Ø29 mm) and clipped into the plate edge; one wheel was largely hidden**; motors were yellow slabs sitting on top of the plate.
   → Rebuilt with Ø55 mm black rubber wheels (20 tread lugs, white 5-spoke hubs, silver caps) on the sides, and yellow TT gearboxes + steel motor cans mounted underneath the plate with brackets, bosses and white output axles into the wheel hubs.
2. **Caster was a bare ball floating under the plate** with no bracket, and the plate was a plain slab with painted-on dark dots instead of real cutouts.
   → Added a front caster bracket plate + housing + steel collar holding the Ø18 mm ball touching Z=0, and boolean-cut 9 real openings in the dark acrylic plate (central wiring hole, four round lightening holes, four slots).
3. **Plate cutouts showed crumpled/warped shading in iteration 2** — boolean ngons on the beveled plate inherited smooth normals, producing large shiny triangular artefacts across the top face.
   → Flat-shaded the cut acrylic plate polygons after booleans; the plate now reads as clean laser-cut dark acrylic with crisp cutout edges.
4. **Standoffs were plain cylinders and overall height/depth were short** (105.84 × 58.8 mm).
   → Replaced with four brass hex standoffs + base nuts reaching exactly Z=60 mm, and sized the plate to 136 × 108 mm; bbox is now exactly 165 × 108 × 60 mm.

## Final inspection
- Iso/top/front show the dark acrylic plate with real cutouts, two yellow TT motors visible underneath (through slots and from the front), two treaded wheels with white 5-spoke hubs and silver caps, a bracketed front caster ball on the ground, and four brass hex standoffs.
- Wheels and caster touch Z=0; motors, brackets, axles and standoffs all attach to the plate; no floating or clipped parts.

## Limitations (honest)
- Only the lower acrylic deck is modelled (no optional upper deck), matching the brief's single plate + 4 standoffs.
- TT gearbox internals are represented externally (yellow case, ribs, screw, boss); no battery holder, power switch or wiring harness is included.
- Cutouts are through-holes showing the motor/ground below; they are not fitted with grommets or screws.

## Verdict: **PASS**
