# QA — 9V PP3 Battery (`battery-9v-pp3`)

- **Batch:** batch-03 · **Archetype:** `battery_9v`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense` (battery tester indicator)

## Stats (from re-imported GLB)
- Size: **48.0 × 26.09 × 16.91 mm** vs target [48, 26, 17] mm → diff [0.0, 0.09, -0.09] mm · within tolerance: **True**
- Triangles: **3260** · GLB: **131 KB** · objects: 14
- Materials: ANIM_Sense_Mat, Battery_9V, Battery_Band, Battery_Dimple, Battery_Label, Battery_Term, Ink_#1A1A1A
- GLB hygiene: 0 cameras, 0 lights, 0 textures/images

## Sub-agent visual QA

**Iteration 1 (baseline):** defects found
- Top label text was small and the yellow panel covered most of the top with no side wrap; body looked like a plain black block.
- Both terminals were identical round studs with no polarity marks; no distinction between + and −.
- `ANIM_Sense` was a blue bar sticking off the top rear edge, reading as a stray blue tab rather than a component feature.

**Fixes (via `batch-03/tweaks.py`):** rebuilt with dark body + orange wrap band + yellow top label, front and top `9V` / `ALKALINE` markings, round positive stud with dimple, hexagonal negative stud, `+`/`-` polarity markings, and a small blue tester LED labelled `TEST` carrying the `ANIM_Sense` node flush on the top label.

**Iteration 2:** defect found
- Front-band `ALKALINE` sat on the lower bevel of the wrap band and was partly clipped in front view.

**Fix:** raised front `9V` and `ALKALINE` onto the flat band face (z = 6.0 / 3.15 mm).

**Final inspection:** `9V` and `ALKALINE` read clearly on front and top; round + and hex − terminals sit properly on the label with +/− marks; `TEST` LED is flush and correctly named `ANIM_Sense`; no floating or clipped parts. **Verdict: PASS.**

## Limitations
- `ANIM_Sense` is represented as a small battery-tester LED on the label (simulation pulse indicator) since a 9V battery has no native status LED.
- Terminals are simplified solid studs; wrapper and tester circuit are not modeled.
