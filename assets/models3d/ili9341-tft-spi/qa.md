# QA — ILI9341 2.4 inch TFT SPI Display (`ili9341-tft-spi`)

- **Batch:** batch-11 · **Archetype:** `display_tft`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Screen` (live TFT dashboard overlay)

## Stats (from re-imported GLB)
- Size: **70 × 50 × 8.2 mm** vs target [70, 50, 8] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **13478** · GLB: **502 KB** · objects: 44
- Materials: ANIM_Screen_Mat, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0, TFT_Dark, TFT_Rim

## Sub-agent visual QA
**Iteration 1 defects**
- TFT frame read as a plain black slab; no raised bezel lip separated the display glass from the module frame, so the panel looked less like a real 2.4" TFT module.

**Fixes applied (`_batches/batch-11/tweaks.py`, `_tft`)**
- Added four raised `TFT_Rim_*` bars (0.4 mm tall) around the frame perimeter, leaving a 1.1–1.3 mm border around the `ANIM_Screen` plane. The runtime overlay (4% larger than the plane) clears the rim by ≥0.3 mm, and the plane sits 0.05 mm above the frame top (no z-fighting).

**Iteration 2 inspection**
- Frame lip, inset screen, blue PCB and 8-pin header read clearly in iso/top/front; all pin labels (`VCC GND CS RST DC MOSI SCK LED`) and `ILI9341 240x320` marking readable and unclipped; corner mounting holes clear; header pins upright; no floating/clipped geometry.

**Limitations**
- Screen face is intentionally blank in the static GLB; runtime canvas overlay supplies the TFT dashboard.
- No FPC ribbon/SD-card slot modeled on the rear (not visible in the standard views).

**Verdict: PASS**
