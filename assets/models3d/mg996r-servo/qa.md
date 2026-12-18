# QA — MG996R Metal-Gear Servo (`mg996r-servo`)

- **Batch:** batch-07 · **Archetype:** `servo_large`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Horn_Hub`, `ANIM_Horn_Arm_0..3`, `ANIM_Horn_Hole_0..3`, `ANIM_Horn_Screw`, `ANIM_Horn_ScrewSlot`

## Stats (from re-imported GLB)
- Size: **45.0 × 34.64 × 32.78 mm** vs target [45, 34, 33] mm → diff [0.0, 0.64, −0.22] mm · within tolerance: **True**
- Triangles: **6256** · GLB: **232 KB** · objects: 34
- Materials: servo blue plastic, dark seam, white horn, metal screws, wire colours, ink, etc. (no textures/images/cameras/lights)

## Sub-agent visual QA

### Iteration 1 defects (iot_kit baseline)
- Horn holes and centre screw were named `Horn_Hole_*` / `Horn_Screw*` (not `ANIM_Horn_*`), so they stayed static while the horn rotated.
- Tabs stopped at 44.0 mm width (target 45) and body was short (Z 31.6 vs 33).
- Lead wires were partly hidden by the body in iso and the connector looked detached; bbox Y was 34.78 due to asymmetric connector placement.
- Only the red wire was clearly visible in iso view; wire colours were red/black/orange instead of typical servo brown/red/orange.

### Fixes applied (`tweaks.py`)
- Rebuilt the servo to target proportions: 22.5 × 19.6 × 27.0 mm body, tabs reaching 45.0 mm, 3.0 mm boss, 4-arm white horn (13 mm arms, dark holes, centre screw + slot) at 45° spacing.
- Renamed every horn part (`Hub`, `Arm_0..3`, `Hole_0..3`, `Screw`, `ScrewSlot`) to `ANIM_Horn_*` so the whole horn assembly rotates together around the hub pivot.
- Added a black lead grommet and three clearly separated brown/red/orange wires routed to a 3-pin Dupont connector kept inside the bbox (45.0 × 34.64 × 32.78 mm).
- Kept the readable `MG996R` front marking, top cover screws and tab holes.

### Iteration 2–3 re-inspection
- Iso/top/front renders show a chunky dark-blue servo with tabs, top boss, clear 4-arm white horn with holes and screw, readable `MG996R` label, and three-colour lead to a 3-pin connector. Horn reads as a 4-arm horn; wires/connector stay within tolerance. PASS.

## Verdict: **PASS**

### Honest limitations
- Servo body is a bevelled box with seam and boss rather than a moulded ribbed case; output shaft splines are simplified.
- Horn rotates as a rigid assembly around the hub (bound via `ANIM_Horn*`), no gear train or separate shaft rotation is modelled.
- Lead wires are rigid polyline cylinders; they do not flex or animate.
