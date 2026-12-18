# QA — USB-to-TTL CH340 Adapter (`usb-ttl-ch340-adapter`)

- **Batch:** batch-15 · **Archetype:** `usb_ttl`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red` (PWR/status LED)
- **QA iterations:** 3 (baseline build → full rebuild via `tweaks.py` → final inspection)

## Stats (from re-imported GLB)
- Size: **33.0 × 18.0 × 8.0 mm** vs target [33, 18, 8] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **15554** · GLB: **588 KB** · objects: 64
- Materials: ANIM_LED_Red, Chip_#1A1B1F, Chip_Pin, Header_Plastic, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, PCB_Main, Silk_#F5F5F0, USB_Cavity, USB_Contact, USB_Crystal, USB_LatchDark, USB_Shell, USB_Tongue
- No cameras, lights, images or textures.

## Defects found → fixes
1. **USB-A connector was a giant solid grey cube** sitting on top of the board, covering the left mounting holes and reading nothing like a USB plug.
   → Rebuilt as a 12 × 12 × 5 mm hollow metal USB-A male shell flush with the −X board edge: top/bottom/side/back plates, open front, dark cavity back, white insulator tongue, 4 gold contacts, and two dark latch windows on the top face.
2. **LED sat directly on top of the bottom-right gold hole ring** and the large corner holes overlapped the USB shell.
   → Reduced to four small r = 0.85 mm gold-rimmed holes at (±14.6, ±7.55) clear of the shell, and moved the red SMD LED to (8.0, −5.8) with a `PWR` label.
3. **Header labels were cramped at the board edge and the header nearly touched the right holes.**
   → Repositioned the 5-pin header to x = 2.6…12.2 mm on 2.4 mm pitch with 2.2 mm bases and square pins (tops exactly at 8.0 mm), and placed clear `5V 3V3 TXD RXD GND` labels in front of the pins.
4. **Board lacked supporting components** — only a chip and header on a bare blue PCB.
   → Added a 12.000 MHz HC-49 metal crystal can with marking, plus kept the `CH340G` chip mark, `USB-TTL CH340` board title and white silk border; removed oversized USB tongue/cube geometry from the baseline.

## Final inspection
- Iso/top/front show the blue PCB with hollow metal USB-A plug (latch windows visible), CH340G SOIC with pins and mark, 12.000 crystal, 5-pin header with readable pin labels, red SMD LED + PWR label, four small mounting holes and readable `USB-TTL CH340` title.
- No clipping, floating parts or hidden labels; base on Z=0 and centred X/Y; bbox exactly 33 × 18 × 8 mm.

## Limitations (honest)
- USB-A plug is modelled externally as a hollow shell with tongue/contacts; the front opening faces −X and is not prominent in the default iso/top/front shots.
- Only one status LED (red PWR) is modelled; TX/RX LEDs and the underside SMD passives are omitted.
- Crystal is a generic HC-49-style can marked `12.000`; voltage regulator and auto-reset transistors are not modelled.

## Verdict: **PASS**
