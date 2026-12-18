# QA — Raspberry Pi 5 (`raspberry-pi-5`)

- **Batch:** batch-04 · **Archetype:** `board_sbc` (variant `pi5`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`, `ANIM_LED_Green`

## Stats (from re-imported GLB)
- Size: **91.0 × 66.15 × 18.2 mm** vs target [91, 65, 18] mm → diff [0.0, 1.15, 0.2] mm · within tolerance: **True**
- Triangles: **16278** · GLB: **651 KB** · objects: 116
- Materials: ANIM_LED_Green, ANIM_LED_Red, Chip_#1A1B1F, Chip_Pin, Ethernet, HDMI, Heatsink, Hole_Dark, Hole_Gold, Ink_#20242A, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0, USB_Shell, WiFi_Shield
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA
- **Defects found (iteration 1):**
  - `BCM2712` label was on the SoC under the heatsink, completely hidden in all views.
  - GPIO header was modelled as 40 separate beveled blocks, making the GLB heavy (855 KB, 25.9k tris) and less realistic than a continuous double-row strip.
  - USB-C connector sat 2.75 mm inside the front board edge instead of protruding at the edge like HDMI.
  - Wi-Fi shield was unmarked.
- **Fixes applied (`tweaks.py`):**
  - Replaced 40 individual GPIO bases/pins with two continuous black strips plus 40 low-poly pins (2×20 double row preserved, pin height keeps 18 mm bbox).
  - Added readable `BCM2712` silkscreen label on the PCB beside the heatsink and `Wi-Fi` marking on the metal shield.
  - Moved USB-C to the front edge aligned with the HDMI protrusion (bbox stays centred, 66.15 mm).
- **Re-inspection (iterations 2–3):** iso/top/front confirm 40-pin double row, 4× USB-A and Ethernet on left edge, HDMI and USB-C on front edge, finned heatsink, Wi-Fi shield, red/green LEDs, and readable `Raspberry Pi 5` + `BCM2712` markings; no clipping or floating parts.
- **Limitations:** single HDMI block rather than two micro-HDMI ports; no PCIe/FPC/DSI/CSI connectors or RP1 chip; GPIO pin height is exaggerated to satisfy the 18 mm target bbox; `Wi-Fi` shield text is small.

**Verdict: PASS**
