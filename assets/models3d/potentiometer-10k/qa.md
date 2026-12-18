# QA — 10k Potentiometer with Knob (`potentiometer-10k`)

- **Batch:** batch-08 · **Archetype:** `potentiometer`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Horn_Knob` (knob rotation, includes pointer line + `10K` mark)

## Stats (from re-imported GLB)
- Size: **14.1 × 14.1 × 22.14 mm** vs target [15, 15, 22] mm → diff [−0.9, −0.9, 0.14] mm · within tolerance: **True**
- Triangles: **4496** · GLB: **152 KB** · objects: 8
- Cameras/lights/textures in GLB: 0 / 0 / 0
- Materials: Ink_#F5F5F0, Pot_Blue, Pot_Bushing, Pot_Knob, Pot_Line, Pot_Nut, Pot_Pin_Metal, Pot_Shaft

## Sub-agent visual QA (4 inspected iterations)
**Defects found (iteration 1):**
1. Blue pot body was oversized (14.1 mm diameter puck) and swallowed the 3 legs — pins were buried inside the body and barely visible as tiny stubs.
2. No visible metal bushing/nut/shaft stack or knob grip detail; knob was a plain cylinder with only a white bar.
3. Duplicate legacy `ANIM_Horn_KnobLine` node survived the first rebuild (suffix match bug), leaving two overlapping pointer bars.

**Fixes applied (`batch-08/tweaks.py`):**
- Rebuilt the potentiometer with proper proportions: 9.6 mm diameter × 10.5 mm blue body, 3 flat metal legs clearly visible below the body (front side, 5.5 mm), hex nut + threaded bushing + steel shaft.
- Knurled black knob with white pointer line and `10K` marking, joined into a single `ANIM_Horn_Knob` node so the pointer/mark rotate with the knob.
- Fixed object-removal prefix matching so the old `ANIM_Horn_KnobLine` was deleted; verified final GLB contains only `ANIM_Horn_Knob`.

**Final inspection (iteration 4):** Blue body, 3 clearly visible legs, metal bushing/nut, knurled knob with pointer and readable `10K` marking all clean; no duplicate geometry, no clipping/floating; bbox OK.

## Limitations
- Body is a smooth cylinder (no flat-sided WH148 housing or stamped mounting bracket).
- Legs are simplified flat lugs; no resistive track or solder tag detail.
- Knob rotates around Y only (`ANIM_Horn_Knob`), matching the simulator knob binding.

**Verdict: PASS**
