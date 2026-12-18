# QA — Soil Moisture Sensor (`soil-moisture-sensor`)

- **Batch:** batch-02 · **Archetype:** `soil_probe`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_0`, `ANIM_Sense_1` (gold trace strips on prongs), `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **58.8 × 20.0 × 10.2 mm** vs target [60, 20, 10] mm → diff [-1.2, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **7448** · GLB: **274 KB** · objects: 39
- Materials: ANIM_LED_Green, ANIM_Sense_Gold, Brass_Screw, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Screw_Slot, Soil_Gold, Trimpot_#1E5BC6
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
**Iteration 1 defects found:**
1. `ANIM_Sense` was a full-length cyan slab covering the entire fork, hiding the gold prongs and reading like a blue paddle instead of a soil probe.
2. Redundant coplanar `Soil_ProngTip_*` boxes overlapped the prongs, causing a stepped/notched look at the fork tips in top view.

**Fixes applied (`_batches/batch-02/tweaks.py`):**
- Deleted the cyan slab and the redundant tip boxes; added slim gold-coloured `ANIM_Sense_0/1` strips along the top of each prong so the sense pulse stays on the gold fork without hiding it.
- Re-ran batch and re-inspected iso/top/front: blue module with LM393, blue trimpot, green status LED, 4-pin header (VCC/GND/DO/AO) and clean gold fork read correctly; `SOIL` label legible.

**Verdict: PASS**

**Limitations:** prongs are flat rectangular gold bars rather than tapered/pointed probes; LM393 silkscreen marking is not printed on the chip; sense nodes are gold trace strips (pulse tint is subtle on gold).
