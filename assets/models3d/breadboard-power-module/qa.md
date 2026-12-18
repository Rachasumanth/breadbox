# QA — Breadboard Power Supply Module (`breadboard-power-module`)

- **Batch:** batch-13 · **Archetype:** `power_bbps`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Red`

## Stats (from re-imported GLB)
- Size: **53 × 32 × 11.4 mm** vs target [53, 32, 12] mm → diff [0.0, 0.0, -0.6] mm · within tolerance: **True**
- Triangles: **14136** · GLB: **504 KB** · objects: 64
- Materials: ANIM_LED_Red, Barrel_Black, Barrel_Dark, Barrel_Pin, Barrel_Ring, Cap_Can, Cap_Stripe, Cap_Top, Hole_Dark, Hole_Gold, Ink_#F5F5F0, Jumper_Black, Metal_Silver, PCB_Main, Plastic_Black, SMD_#1A1B1F, SMD_#8C6A43, Silk_#F5F5F0, USB_Cavity, USB_Contact, USB_Shell, USB_Tongue
- Cameras/lights/textures: 0 / 0 / 0

## Sub-agent visual QA
- **Defects found (baseline):** barrel jack and USB port were featureless blocks (no visible socket opening or USB cavity, USB overhung the PCB edge); rail headers were 4×4-pin blocks crowding the centre instead of the brief's 2×3-pin headers; jumpers were plain boxes with no pins; cap had no top/stripe detail; LED was a tiny dot with no marking; labels were limited to "3.3V / 5V".
- **Fixes applied (in `tweaks.py`):** rebuilt the DC barrel jack with a front-facing round socket, metal ring and visible silver centre pin; rebuilt the USB-A port with metal shell, dark cavity, white tongue and 4 gold contacts, fully inside the PCB; replaced the centre with two 3-pin rail headers (top/bottom, `+ - +` marks), two 2-pin jumper bases with black shunt caps labelled 5V and 3.3V, and a detailed electrolytic capacitor (silver top, polarity stripe); added "DC 7-12V", "USB 5V", "3.3V / 5V" and "PWR" labels plus red LED and SMD passives.
- **Second iteration:** found the barrel jack centre pin was hidden behind the solid dark socket face; moved the pin forward so it protrudes visibly in iso/front. Re-rendered and confirmed socket, pin, USB opening, headers, jumpers, cap, LED and all labels read clearly with no clipping/floating parts.
- **Verdict:** **PASS**

## Working nodes
- `ANIM_LED_Red` — power indicator LED lens, driven by sim LED/activity state.

## Limitations (honest)
- Rail headers follow the brief as two 3-pin headers rather than the 4×4-pin layout of some MB102 clones.
- Jumper shunts are fixed (no animated 3.3V/5V selection state).
- Barrel jack opening faces the front edge for visual clarity in renders rather than the short end.
- Height 11.4 mm vs 12 mm target (-0.6 mm, within tolerance).
