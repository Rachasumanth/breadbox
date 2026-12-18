# QA — L9110S Dual Motor Driver (`l9110s-motor-driver`)

- **Batch:** batch-10 · **Archetype:** `driver_l9110s`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green` (power LED lens, emissive)

## Stats (from re-imported GLB)
- Size: **28.0 × 16.0 × 7.8 mm** vs target [28, 16, 7] mm → diff [0.0, 0.0, 0.8] mm · within tolerance: **True**
- Triangles: **14860** · GLB: **529 KB** · objects: 68
- Materials: ANIM_LED_Green, Chip_#1A1B1F, Chip_Pin, Hole_Dark, Hole_Gold, Ink_#C9CCD0, Ink_#F5F5F0, Metal_Silver, PCB_Main, Plastic_Black, Silk_#F5F5F0
- No cameras, lights or textures in GLB.

## Sub-agent visual QA (2 inspected iterations)
### Defects found in initial render (iteration 1)
1. Board silkscreen `L9110S` was placed at y = -5.8 mm, directly under the front 4-pin header base — completely hidden in top/iso views.
2. Chip markings read `L9110` instead of the board's `L9110S` parts.
3. Green power LED at (11.0, 5.2) overlapped the top-right gold mounting-hole ring.
4. Board looked sparse: no secondary marking.

### Fixes applied (`batch-10/tweaks.py` → `_fix_l9110s`)
- Moved `L9110S` title to the clear strip between the two chips and the rear header (y = +3.85), added small `2-CH MOTOR DRIVER` subtitle in the front strip (y = -3.85).
- Re-cut both chip marks as `L9110S`.
- Relocated `ANIM_LED_Green` to the right edge centre (11.4, 0.0) between the chip and board edge, clear of both corner holes.
- Re-rendered and re-inspected iso/top/front: labels readable and correctly oriented, headers/LED clear, nothing floating or clipped.

## Verdict
**PASS** — 28 × 16 × 7.8 mm, bbox within tolerance, 14.9k tris / 529 KB, blue PCB with two L9110S H-bridge chips, 2×4 headers, readable silkscreen, working `ANIM_LED_Green` node.

### Honest limitations
- Header pins are 4-pin per side (matching the compact 28×16 module); individual pin functions (A-1A/1B/B-1A/1B, motor outputs) are not labelled due to board space.
- LED is modelled as a simple cylindrical lens; no current-limiting resistor is modelled separately.
