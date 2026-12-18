# QA — TP4056 Li-ion Charger Module (`tp4056-charger-module`)

- **Batch:** batch-06 · **Archetype:** `power_tp4056`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`, `ANIM_LED_Green` (charge/full LEDs)
- **Tweaks:** `assets/models3d/_batches/batch-06/tweaks.py` (`_tp4056_charger_module`)

## Stats (from re-imported GLB)
- Size: **27.1 × 17.0 × 5.2 mm** vs target [26, 17, 6] mm → diff [1.1, 0.0, -0.8] mm · within tolerance: **True**
- Triangles: **13,454** · GLB: **509 KB** · objects: 53 · materials: 13
- No cameras, lights, textures or images in GLB.

## Sub-agent visual QA
Iteration 1 (contact sheet + iso/top/front):
1. **Defect:** gold pads were scattered; one pad (`OUT-`) was buried under the DW01 chip and no pad labels existed. **Fix:** rebuilt a single 4-pad column along the +X edge at x = 7.4 mm (B+, B-, OUT+, OUT-) with readable silkscreen labels to the left, clear of chips and mounting holes.
2. **Defect:** red/green LEDs were tucked between the TP4056 and DW01 chips, partly hidden. **Fix:** moved both LEDs to open PCB above the chip column at y = +5.4 mm.
3. **Defect:** micro-USB was a featureless grey box; DW01/FS8205 had no markings. **Fix:** added a dark micro-USB mouth, labelled DW01 and 8205 chips, added "1A Li-ion" and bold "TP4056" board markings.
4. Verified: blue PCB, micro-USB, TP4056/DW01/FS8205 chips with readable labels, 4 labelled pads, red+green LEDs, mounting holes clear, no clipping/floating parts.

**Verdict: PASS**

## Honest limitations
- Module height is 5.2 mm vs 6 mm nominal (within tolerance); thickness is dominated by the simplified micro-USB shell.
- Pad labels sit beside the pads rather than printed on the pads; no solder blobs or protection-resistor network modelled.
- Micro-USB mouth faces -X, so it is not visible in the iso/front camera angles (visible in top view).
