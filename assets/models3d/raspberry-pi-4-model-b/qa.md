# QA — Raspberry Pi 4 Model B (`raspberry-pi-4-model-b`)

- **Batch:** batch-06 · **Archetype:** `board_sbc` (variant `pi4`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`, `ANIM_LED_Green` (PWR/ACT LEDs)
- **Tweaks:** `assets/models3d/_batches/batch-06/tweaks.py` (`_raspberry_pi_4_model_b`)

## Stats (from re-imported GLB)
- Size: **91 × 66.3 × 18.2 mm** vs target [91, 65, 18] mm → diff [0.0, 1.3, 0.2] mm · within tolerance: **True**
- Triangles: **25,438** · GLB: **844 KB** · objects: 159 · materials: 19
- No cameras, lights, textures or images in GLB.

## Sub-agent visual QA
Iteration 1 (contact sheet + iso/top/front):
1. **Defect:** `BCM2711` chip marking was hidden underneath the heatsink (unreadable). **Fix:** moved `BCM_SoC_Mark` to the exposed PCB left of the heatsink and scaled it 1.4×; now reads clearly in top view.
2. **Defect:** USB-A ×4, Ethernet, HDMI and USB-C read as blank grey blocks with no socket openings. **Fix:** added dark mouth insets on the connector faces (kept bevel-free).
3. **Defect (budget):** adding a "Model B" text label pushed the GLB to 921 KB (> 900 KB gate). **Fix:** removed the extra text label and used bevel-free port insets; GLB now 844 KB.
4. Verified: green PCB, 2×20 (40-pin) GPIO header, 4 USB-A, Ethernet, HDMI, USB-C, finned heatsink, WiFi shield, readable "Raspberry Pi 4" and "BCM2711" markings, mounting holes clear, no clipping/floating parts.

**Verdict: PASS**

## Honest limitations
- USB-A ports are modelled as four separate blocks rather than two stacked dual-port housings; ports are stylised (no internal contacts).
- Heatsink hides the physical BCM2711 package; the marking is silkscreened beside it instead.
- 40-pin GPIO is modelled with full pin rows (real boards usually ship with a female socket or unsoldered header).
- Board thickness/port heights are simplified; GLB (844 KB) is close to the 900 KB gate.
