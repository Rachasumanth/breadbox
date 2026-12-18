# QA — LM35 Analog Temperature Sensor (`lm35-temperature`)

- **Batch:** batch-12 · **Archetype:** `lm35`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Bar`

## Stats (from re-imported GLB)
- Size: **6.0 × 6.12 × 10.0 mm** vs target [8, 6, 10] mm → diff [-2.0, 0.12, 0.0] mm · within tolerance: **True**
- Triangles: **2,028** · GLB: **72 KB** · objects: 7
- Materials: 4 (`LM35_Black`, `Metal_Silver`, `Ink_#D8D8D8`, `ANIM_Sense_Mat`)
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA (2 inspected iterations)
- **Defect:** Initial bbox was 5.0 × 3.6 × 10.2 mm, failing X/Y tolerance (-3.0 / -2.4 mm).
  **Fix:** Rebuilt body as 6.0 mm wide, 6.0 mm deep, 6.6 mm tall on 3.4 mm legs → 6.0 × 6.12 × 10.0 mm, within tolerance.
- **Defect:** Orange `ANIM_Sense` slab sat on top of the body like a hat and hid the marking.
  **Fix:** Replaced with a thin emissive sense bar on the lower flat front face (`ANIM_Sense_Bar`), below the `LM35` marking.
- **Defect:** Body was a rounded blob with no TO-92 flat face, and legs were detached from the body (0.2 mm gap).
  **Fix:** Built a D-shaped TO-92 body (full-width flat front face + full-width rounded back) and embedded the 3 metal legs 0.2 mm into the body base.
- **Defect:** `LM35` marking was on the top surface, hidden under the sense slab.
  **Fix:** Moved marking to the flat front face, rotated horizontally, bold and legible in iso/front views.

## Verdict
**PASS** — recognizable D-shaped TO-92 LM35 with flat-face `LM35` marking, 3 attached metal legs and pulsing sense bar; bbox within tolerance, budget well within limits.

## Honest limitations
- Body is slightly wider/deeper than a real ~5×4 mm TO-92 package in order to meet the 8×6 mm target bbox within tolerance (X is 2.0 mm under target).
- Legs are straight vertical pins rather than splayed/bent leads.
- Marking is simplified to `LM35` (no temperature grade or lot code).
- Flat front + round back are two intersecting primitives, leaving a faint seam line in the top view.
