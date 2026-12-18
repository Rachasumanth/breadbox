# QA — HC-05 Bluetooth SPP Module (`hc-05-bluetooth`)

- **Batch:** batch-06 · **Archetype:** `comm_hc05`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`, `ANIM_LED_Blue` (status LEDs)
- **Tweaks:** `assets/models3d/_batches/batch-06/tweaks.py` (`_hc_05_bluetooth`)

## Stats (from re-imported GLB)
- Size: **37.0 × 16.0 × 8.0 mm** vs target [37, 16, 8] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **8,596** · GLB: **321 KB** · objects: 47 · materials: 14
- No cameras, lights, textures or images in GLB.

## Sub-agent visual QA
Iteration 1 (contact sheet + iso/top/front):
1. **Defect:** HC-05 silver shield covered the entire 6-pin silkscreen label row (VCC/GND/TXD/RXD/STATE/KEY were unreadable) and overlapped the gold castellated pads and left mounting-hole ring. **Fix:** shrank and shifted the module/daughterboard to `(-2.5, -1.9)` (19.6 × 9.0 mm) clear of the hole rings, added a green sub-PCB under the silver shield, and moved the labels into the clear band between module and header (y = +3.85 mm).
2. **Defect:** red and blue LEDs sat on the bottom-right mounting-hole ring. **Fix:** moved LEDs to `(9.2, -5.2)` and `(11.7, -5.2)`, clear of the hole ring.
3. **Defect:** header pins gave 8.2 mm height and module was a plain grey block. **Fix:** tuned header pin length to land exactly at 8.0 mm; added gold meander antenna traces, castellation pads and an EEPROM chip on the daughterboard.
4. Verified: blue PCB, silver HC-05 daughterboard with readable "HC-05" mark, 6-pin header with readable pin labels (top view), red+blue LEDs, mounting holes clear, no clipping/floating parts.

**Verdict: PASS**

## Honest limitations
- In the low-angle iso shot the daughterboard partially occludes the pin labels; they are fully readable in top view (correct physical placement next to the header).
- Module shield is a simplified can without the real HC-05 PCB trace/antenna pattern or side castellations.
- Mounting holes are decorative gold rings, not plated through-holes.
