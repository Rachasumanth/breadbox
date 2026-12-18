# QA — Piezo Buzzer (`piezo-buzzer`)

- **Batch:** batch-01 · **Archetype:** `buzzer`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Vibrate_Body`, `ANIM_Vibrate_Top`, `ANIM_Vibrate_Hole`

## Stats (from re-imported GLB)
- Size: **11.6 × 11.61 × 9.14 mm** vs target [12, 12, 9] mm → diff [-0.4, -0.39, 0.14] mm · within tolerance: **True**
- Triangles: **2296** · GLB: **79 KB** · objects: 8
- Materials: Buzzer_Black, Buzzer_Hole, Buzzer_Top, Ink_#E5E7EB, Metal_Silver

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - "PIEZO" marking floated ~0.8 mm in front of the cylindrical body (visible as a detached white line in top view).
  - Body diameter was only 10.08 mm vs the 12 mm target, and 28–32 segment cylinders showed visible faceting in the top silhouette.
  - Top cap and hole were separate static objects, so only the body would jitter under `ANIM_Vibrate_Body`.
  - No polarity "+" mark on the top face.
- **Fixes applied (`tweaks.py`):**
  - Rebuilt body/top/hole at 11.6 mm diameter with 48/40/24-segment cylinders and placed "PIEZO" flush on the front surface (y = -r + 0.02).
  - Renamed top and hole to `ANIM_Vibrate_Top` / `ANIM_Vibrate_Hole` so the whole housing jitters together.
  - Added a white "+" polarity mark on the top face.
- **Verified (iteration 2):** smooth black cylinder with recessed sound hole, flush readable "PIEZO" marking, "+" polarity mark, two solder pins visible from front; marking no longer floats; bbox OK; 79 KB / 2.3k tris; no cameras, lights or textures.
- **Final verdict: PASS**

## Honest limitations
- Diameter is 11.6 mm (0.4 mm under the 12 mm target) and pins are plain straight legs without solder fillets.
- The "+" mark uses two crossed boxes (reads as a cross/plus; correct from top, foreshortened in iso).
- Working nodes: `ANIM_Vibrate_Body`, `ANIM_Vibrate_Top`, `ANIM_Vibrate_Hole` all bound to `buzzers[cid].on`.
