# QA — NTC Thermistor Module (KY-013) (`ntc-thermistor-ky013`)

- **Batch:** batch-16 · **Archetype:** `sensor_board`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 30 x 16 x 10.2 mm vs target [30, 16, 10] mm → within tolerance: **True**
- Triangles: 9812 · GLB: 366 KB

## Sub-agent visual QA
- Defects found: pin labels VCC/GND/OUT/AO overlapped each other; trimpot overlapped the bottom-right mounting hole; blue ANIM_Sense slab overlapped the bottom-left hole; "NTC Thermistor" marking was buried under the IC; header had 4 pins instead of the KY-013's 3. Fixes applied in batch-16/tweaks.py: used sensor IC as ANIM_Sense (removed slab), moved trimpot inboard, rebuilt 3-pin VCC/GND/OUT header with clear labels, replaced marking with compact "KY-013" in the clear lower-left. Stats: 6,696 tris, 251 KB, bbox within tolerance. Verdict **PASS**.
