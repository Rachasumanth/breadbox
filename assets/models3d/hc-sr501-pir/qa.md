# QA — HC-SR501 PIR Motion Sensor (`hc-sr501-pir`)

- **Batch:** batch-04 · **Archetype:** `pir`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense_Dome`, `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **32.0 × 24.0 × 26.0 mm** vs target [32, 24, 26] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **14460** · GLB: **506 KB** · objects: 56
- Materials: ANIM_LED_Green, ANIM_Sense_Dome, Brass_Screw, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, PIR_Rib, PIR_White, Plastic_Black, Screw_Slot, Silk_#F5F5F0, Trimpot_#1E5BC6
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - Dome was translucent (alpha 0.92) and small; rib rings stuck outside the sphere at the bottom (radius 7.3 > 6.6 mm sphere slice), reading as floating hoops.
  - Header pins were ~22 mm tall antenna-like spikes to satisfy the 26 mm bbox because the dome was too short.
  - Dome object was named `PIR_Dome` (material only named `ANIM_Sense_Dome`), so no `ANIM_Sense*` node existed for runtime binding.
  - BISS0001 IC had no marking; trimpot A overlapped the bottom-right mounting-hole ring.
- **Fixes applied (`tweaks.py`):**
  - Rebuilt opaque white Fresnel dome (`ANIM_Sense_Dome`, alpha 1.0) as a tall ellipsoid reaching Z = 26 mm, with six conforming rib rings sized to the ellipsoid surface and a white base skirt.
  - Replaced tall header with a realistic short 3-pin header (top Z = 9.3 mm); dome now defines the 26 mm height.
  - Moved BISS0001 chip to front-left with readable `BISS0001` label, moved trimpots clear of the mounting holes, moved LED clear, added `HC-SR501` marking.
  - Fixed pin labels (`VCC OUT GND`) after detecting duplicate overlapping old/new labels in iteration 2.
- **Re-inspection (iterations 2–4):** top/iso/front show ribbed white dome, 3-pin header, blue trimpots with brass screws, BISS0001 IC, readable labels and green LED; no clipping or floating parts; bbox exact.
- **Limitations:** dome is a smooth ellipsoid with horizontal rib bands, not a true faceted Fresnel lens grid; header pins sit behind the dome in the front orthographic view (visible in top/iso).

**Verdict: PASS**
