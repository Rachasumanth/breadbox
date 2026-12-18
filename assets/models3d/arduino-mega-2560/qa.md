# QA — Arduino Mega 2560 R3 (`arduino-mega-2560`)

- **Batch:** batch-05 · **Archetype:** `board_mega`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Button_RESET` (+ base), `ANIM_LED_Green` (ON), `ANIM_LED_Yellow` (L), `ANIM_LED_Red` (TX), `ANIM_LED_Blue` (RX)

## Stats (from re-imported GLB)
- Size: **101 × 53 × 15.0 mm** vs target [101, 53, 15] mm → diff [0.0, 0.0, 0.0] mm · within tolerance: **True**
- Triangles: **14580** · GLB: **668 KB** · objects: 167
- Materials: ANIM_Button_Mat, ANIM_LED_Blue, ANIM_LED_Green, ANIM_LED_Red, ANIM_LED_Yellow, Barrel_Black, Barrel_Dark, Barrel_Pin, Button_Base, Cap_Can, Chip_#1A1B1F, Chip_DIP, Chip_Pin, Crystal, DIP_Dark, DIP_Pin1, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Mega_SMD, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0, Socket_Black, USB_B, USB_Dark
- Cameras/lights/textures: none

## Sub-agent visual QA

### Iteration 1 — defects found
1. **ATmega2560 not a big DIP:** the main MCU was a small 14 × 5.2 mm flat chip with a tiny, unreadable mark instead of the Mega's signature large 40-pin DIP in a socket.
2. **Headers unrealistic:** 22 pins/side at 3.8 mm pitch (not 2.54 mm) with individual blocky bases; did not read as the Mega's long headers.
3. **Ports lacked detail:** USB-B was a plain metal cube and the barrel jack a plain black box with no socket opening/pin.
4. **Only one LED** and no board LED labels; crystal positioned where the large DIP needed to sit.
5. GLB was 874 KB (near the 900 KB gate) because beveled header bases/pins alone used ~16k triangles.

### Iteration 2 — fixes applied (`batch-05/tweaks.py`)
1. Deleted the small MCU and built a large 40-pin DIP `ATmega2560` (48.5 × 13.6 mm body, 20 leads/side at 2.54 mm pitch) on a black socket, with dark orientation notch, gold pin-1 dot and readable `ATMEGA2560` top mark.
2. Rebuilt headers as long 34-pin rows at proper 2.54 mm pitch (86.4 mm strip, low-poly pins, beveled continuous plastic strip) with pin tips at exactly Z = 15.0 mm; moved crystal clear of DIP; kept/upgraded `ATmega16U2` with readable `16U2` label.
3. Added USB-B dark socket opening on the −X face and barrel-jack hollow ring + centre pin on the −X face; both flush with the left board edge.
4. Added four status LEDs with silk labels `ON` (green), `L` (yellow), `TX` (red), `RX` (blue), plus two electrolytic caps and SMD parts; kept `MEGA 2560` and reset button.
5. Low-poly header rebuild cut triangles from 26,668 → 14,580 and GLB from 874 → 668 KB while adding detail.

### Re-inspection
Iso/top/front renders confirm big readable `ATMEGA2560` DIP on socket, `ATmega16U2`/`16U2`, long 34-pin headers at even pitch, metal USB-B, barrel jack, reset button, four labelled LEDs, readable `MEGA 2560` mark, teal PCB with corner holes; no clipping or floating parts. Bbox centred X/Y, base at Z=0, exact 101 × 53 × 15 mm.

### Honest limitations
- DIP is stylised (20 gull-wing leads/side visible on the socket rather than a true through-hole pin array); header strips are 34 pins/side rather than full 36-pin Mega rows to stay clear of corner holes.
- USB-B and barrel-jack socket openings face the −X board edge and are therefore not prominent in the standard iso/front/top camera angles; pin-level silkscreen labels (D0–D53, etc.) are omitted for triangle/KB budget.
- `ANIM_Button_RESET_Base` also inherits the `ANIM_Button` prefix from the shared kit's button helper; both base and cap are present in the GLB.

### Verdict: **PASS**
