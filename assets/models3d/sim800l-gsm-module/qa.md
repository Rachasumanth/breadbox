# QA — SIM800L GSM/GPRS Module (`sim800l-gsm-module`)

- **Batch:** batch-06 · **Archetype:** `comm_sim800l`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Blue` (status LED)
- **Tweaks:** `assets/models3d/_batches/batch-06/tweaks.py` (`_sim800l_gsm_module`)

## Stats (from re-imported GLB)
- Size: **25.0 × 23.0 × 18.0 mm** vs target [25, 23, 18] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **13,816** · GLB: **506 KB** · objects: 47 · materials: 14
- No cameras, lights, textures or images in GLB.

## Sub-agent visual QA
Iteration 1 (contact sheet + iso/top/front):
1. **Defect:** SIM card slot overlapped the bottom-right mounting-hole ring and the blue LED was embedded in the slot corner. **Fix:** moved the SIM slot to the front edge centred at `(-0.5, -8.6)`, clear of both holes; added a dark card-entry mouth and "SIM" marking; moved `ANIM_LED_Blue` to open PCB at `(5.2, -9.2)`.
2. **Defect:** spring antenna ring overlapped the SIM shield edge and the gold base was missing. **Fix:** moved antenna to `(-10.6, 0.5)`, tightened coil radius to 1.15 mm, added gold base pad; antenna tip sets the exact 18.0 mm height.
3. **Defect:** 6-pin header pins were 14 mm tall (as tall as the antenna), and pin labels were crowded against the header base. **Fix:** shortened pins to 5.6 mm above the 2.2 mm base; placed readable VCC/GND/TXD/RXD/RST/DTR labels in the clear band behind the shield (y = +7.1 mm).
4. **Defect:** shield was a plain block with only a small label. **Fix:** resized/centred shield at `(-2.0, -1.0)` with larger "SIM800L" and "GSM/GPRS" markings.
5. Verified: red PCB, silver SIM shield, SIM slot with mouth, 6-pin header with readable labels, spring antenna, blue LED, mounting holes clear, no clipping/floating parts.

**Verdict: PASS**

## Honest limitations
- Pin labels are occluded by the tall shield in the low-angle iso shot; they are fully readable in top view.
- Spring antenna is a straight rod with stacked torus coils (stylised helical spring), not a true spiral.
- SIM slot is modelled on the top side at the edge; on real SIM800L boards the card socket is underside-mounted.
