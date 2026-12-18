# QA — ACS712 20A Current Sensor (`acs712-current`)

- **Batch:** batch-12 · **Archetype:** `acs712`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green`, `ANIM_Sense_Chip_{T,B,L,R}`

## Stats (from re-imported GLB)
- Size: **30.0 × 18.0 × 12.0 mm** vs target [30, 18, 12] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **10,932** · GLB: **411 KB** · objects: 49
- Materials: 18 (PCB, terminals, metals, silk/ink, ANIM LED/sense)
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA (2 inspected iterations)
- **Defect:** Oversized orange `ANIM_Sense` box sat directly on top of the ACS712 chip, completely hiding the chip body and its `ACS712` marking.
  **Fix:** Replaced with a thin emissive outline frame around the chip footprint (`ANIM_Sense_Chip_*`); chip and marking are fully visible.
- **Defect:** Green status LED overlapped the front-right mounting-hole ring.
  **Fix:** Moved LED to the free board area at (9.0, -6.4) mm, clear of the hole ring and silkscreen label.
- **Defect:** Header pins exceeded target height (12.2 mm) and pin labels touched the header base.
  **Fix:** Trimmed header to 8.2 mm pin height (exact 12.0 mm overall) and lifted `VCC/GND/OUT` labels clear of the base.
- **Improvement:** Added `20A` sub-marking on chip, two SMD passives, and confirmed terminal wire-entry holes are on the outward-facing ends of both blue screw terminals.

## Verdict
**PASS** — recognizable ACS712 module with blue screw terminals, visible `ACS712 20A` chip marking, 3-pin header, LED and pulsing sense frame; bbox exact, budget well within limits.

## Honest limitations
- Screw terminals are simplified single-pole 8×8×9 mm blocks with a single round wire-entry per outer face; no clamp plate or rising-cage detail.
- Terminal block proportions are slightly chunkier than a real 10 A/20 A block to fit the 30×18 mm board.
- Front-edge silkscreen is foreshortened in the low front render (legible in iso/top).
- SMD passives are generic blocks, not specific values.
