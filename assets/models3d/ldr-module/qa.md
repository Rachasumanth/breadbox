# QA — LDR Light Sensor Module (`ldr-module`)

- **Batch:** batch-02 · **Archetype:** `sensor_board` (variant `ldr`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense` (LDR ceramic disc), `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **32.0 × 14.0 × 9.2 mm** vs target [32, 14, 9] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **6824** · GLB: **248 KB** · objects: 35
- Materials: ANIM_LED_Green, Brass_Screw, Hole_Dark, Hole_Gold, Ink_#F5F5F0, LDR_Ceramic, LDR_Trace, Metal_Silver, PCB_Main, Plastic_Black, Screw_Slot, Silk_#F5F5F0, Trimpot_#1E5BC6
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
**Iteration 1 defects found:**
1. `ANIM_Sense` was an unexplained blue cube on the left of the PCB that partly overlapped the lower-left mounting hole.
2. Trimpot overlapped the lower-right mounting hole (blue cube sat over the hole ring).
3. `LDR` marking was partly hidden under the LDR ceramic disc.
4. `VCC` / `GND` pin labels nearly touched.

**Fixes applied (`_batches/batch-02/tweaks.py`):**
- Deleted the blue cube and renamed `LDR_Disc` to `ANIM_Sense`, so the photoresistor disc itself is the simulation-pulsed node.
- Moved trimpot (body, screw, slot) inboard by (-3.0, +2.2) mm, clear of the mounting hole.
- Moved the `LDR` text to the left open area; tightened the four pin labels horizontally (0.78×) so `VCC GND DO AO` read cleanly.
- Re-ran batch and re-inspected iso/top/front: blue PCB with 4-pin header, LDR disc with red rings, blue trimpot with brass screw, green LED and clear `LDR` label.

**Verdict: PASS**

**Limitations:** LDR face uses concentric red rings rather than a serpentine CdS track; trimpot is a simple bevelled blue block; chip/LED are omitted apart from the comparator-free minimal LDR module layout (matching the target board silhouette).
