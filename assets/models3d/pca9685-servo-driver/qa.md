# QA — PCA9685 16-Channel PWM Driver (`pca9685-servo-driver`)

- **Batch:** batch-10 · **Archetype:** `driver_pca9685`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green` (power LED lens, emissive)

## Stats (from re-imported GLB)
- Size: **62.0 × 25.0 × 9.3 mm** vs target [62, 25, 10] mm → diff [0.0, 0.0, -0.7] mm · within tolerance: **True**
- Triangles: **17004** · GLB: **670 KB** · objects: 120
- Materials: ANIM_LED_Green, Cap_Can, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, MLCC_Tan, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0
- No cameras, lights or textures in GLB.

## Sub-agent visual QA (3 inspected iterations)
### Defects found in initial render (iteration 1)
1. PWM output was a single row of 16 pins instead of the real 3-pin-per-channel (3 × 16 = 48-pin) servo header.
2. Board title `PCA9685 16x12-bit PWM` at y = -10.9 mm was buried under the 6-pin input header — invisible.
3. Green LED at (28, 9.3) sat directly on the top-right gold mounting-hole ring.
4. Input header pins and PWM columns had no pinout labels.
5. First fix pass used long labels and beveled round pins, pushing the GLB to 803 KB (over the 700 KB preferred budget).

### Fixes applied (`batch-10/tweaks.py` → `_fix_pca9685`)
- Replaced the single pin row with a 3-row × 16-column header (3 continuous black bases, 48 square pins at 2.4 mm pitch) and added `PWM` / `VCC` / `GND` row labels on the left edge.
- Added small silkscreen labels for the 6-pin input header (`GND OE SCL SDA VCC V+`), moved the LED to (10.0, -10.0) clear of the corner hole, and added two tan MLCC decoupling caps beside the chip.
- Replaced the hidden 21-character title with a readable `16-CH PWM` title at (8.5, -5.3) and used square unbeveled pins; GLB dropped from 803 KB to 670 KB (under 700 KB preferred).
- Re-rendered and re-inspected iso/top/front: all 48 pins present in 3 rows, labels readable, no collisions, nothing floating.

## Verdict
**PASS** — 62 × 25 × 9.3 mm, bbox within tolerance, 17.0k tris / 670 KB, blue PCB, PCA9685 chip, 16×3-pin PWM header, 6-pin input header with labels, electrolytic cap, MLCCs, LED, working `ANIM_LED_Green` node.

### Honest limitations
- The 16-channel header is modelled as three continuous 16-pin base strips rather than individual 3-pin plastic shells (visually equivalent from QA views, keeps triangle count low).
- The 3-pin header rows are labelled `PWM/VCC/GND` (the servo supply rail is labelled `VCC`, while the 6-pin input has separate `VCC`/`V+` labels).
- No address-solder-pad bank or reverse-voltage protection MOSFET is modelled.
