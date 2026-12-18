# QA — R503 Fingerprint Sensor Module (`fingerprint-r503`)

- **Batch:** batch-13 · **Archetype:** `fingerprint`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Blue`, `ANIM_Sense_Ring`

## Stats (from re-imported GLB)
- Size: **30 × 20 × 12 mm** vs target [30, 20, 12] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **6932** · GLB: **198 KB** · objects: 17
- Materials: ANIM_LED_Blue, ANIM_Sense_Mat, FP_Bezel, FP_Black, FP_Glass, FP_Gold, FP_InnerRing, Ink_#F5F5F0, Metal_Silver, Plastic_Black, Silkscreen_White
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
- **Defects found (baseline):** the `ANIM_Sense` node was a 10×10 mm flat blue slab sitting on top of the sensor and completely hiding the circular glass window; the "R503" label was placed under the bezel and invisible; the bezel intersected the 4-pin header base; header pins overshot the 12 mm target (13.64 mm).
- **Fixes applied (in `tweaks.py`):** rebuilt the module — rounded black body with a circular metal bezel ring, recessed dark glossy glass disc, gold inner ring and subtle inner ring detail; replaced the covering Sense slab with a thin pulsing halo ring around the bezel base (`ANIM_Sense_Ring`); moved the sensor window forward to clear the header; placed bold "R503" label at front-left on clear body surface; set 4-pin header (with pin-1 silk mark) so top is exactly 12.0 mm; kept blue status LED on a clear corner.
- **Second iteration:** inspected all three re-rendered views — glass window and gold ring read clearly, "R503" is readable and correctly oriented in top/iso, no clipping or floating parts, bbox exact 30×20×12.
- **Verdict:** **PASS**

## Working nodes
- `ANIM_LED_Blue` — status LED lens, driven by sim LED/activity state.
- `ANIM_Sense_Ring` — bezel halo pulses emissive while simulation is active.

## Limitations (honest)
- Header pins are 3 mm above the plastic (shortened to respect the 12 mm bbox target).
- Sensor glass is a smooth coated disc with concentric rings; no fingerprint ridge artwork.
- The Sense highlight is a separate halo ring rather than the glass surface itself, so the window stays legible.
