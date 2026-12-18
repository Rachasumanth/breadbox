# QA — TM1637 4-Digit 7-Segment Display (`tm1637-7seg-display`)

- **Batch:** batch-10 · **Archetype:** `display_7seg`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Screen` (live canvas surface) + 18 `ANIM_Screen_*` segment/colon nodes (static `12:34` artwork hidden and replaced by live canvas overlay in Three.js)

## Stats (from re-imported GLB)
- Size: **30.0 × 14.0 × 8.2 mm** vs target [30, 14, 8] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **8038** · GLB: **298 KB** · objects: 46
- Materials: ANIM_Screen_Mat, Bezel_Dark2, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Seg_Red_Glow, Silk_#F5F5F0
- No cameras, lights or textures in GLB.

## Sub-agent visual QA (2 inspected iterations)
### Defects found in initial render (iteration 1)
1. Static 7-seg digits (`Seg_*`, `Colon_*`) were placed at z = 3.12 mm, *below* the opaque dark `ANIM_Screen` plane at z = 3.24 mm — the render showed only a blank dark rectangle (no `12:34`).
2. Dark bezel (22.8 × 8.96 mm) covered the four header pin labels (`VCC GND DIO CLK` at y = -3.4) and overlapped the header bases at y = 3.95.
3. Digits were too small (scale 0.63) for the bezel and segments were overlapping plain rectangles.
4. Static digits were not bound to `ANIM_Screen*`, so if raised above the plane they would remain visible on top of the live canvas overlay in the simulator.

### Fixes applied (`batch-10/tweaks.py` → `_fix_tm1637`)
- Rebuilt bezel (21.6 × 6.8 mm, y centred at +0.45) so it clears the 4-pin header and opens a front silkscreen strip.
- Placed `ANIM_Screen` plane at z = 4.42 (bezel top) and re-drew `12:34` with proper gapped 7-seg segments (scale 0.80, bright emissive red `Seg_Red_Glow`) at z = 4.55, above the plane, so the static render clearly reads `12:34`.
- Named every segment/colon mesh `ANIM_Screen_*` so Three.js `setupScreen` hides all static artwork and positions the live canvas overlay cleanly above the digit top.
- Moved `PinLabel_0..3` into the front strip at y = -3.55 and `TM1637` label to y = -5.6; all labels now readable and clear of holes/bezel.
- Re-rendered and re-inspected iso/top/front: digits read `12:34` (correct segment sets for 1, 2, 3, 4 and two colon dots), no stray lines, labels legible, header clear.

## Verdict
**PASS** — 30 × 14 × 8.2 mm, bbox within tolerance, 8.0k tris / 298 KB, black PCB, dark bezel, readable static `12:34` 7-seg digits, live `ANIM_Screen` plane + hidden static artwork nodes, 4-pin header with `VCC GND DIO CLK` labels, `TM1637` marking.

### Honest limitations
- Decimal points and brightness/grid LEDs on the module are not modelled; only the 4 digits and colon are shown.
- Static segments sit 0.03–0.23 mm above the `ANIM_Screen` plane so they are visible in Blender QA renders; in the live Three.js view all `ANIM_Screen_*` nodes are hidden and replaced by the canvas overlay, so there is no z-fighting or duplicate text.
