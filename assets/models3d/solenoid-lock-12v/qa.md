# QA — 12V Solenoid Cabinet Lock (`solenoid-lock-12v`)

- **Batch:** batch-10 · **Archetype:** `solenoid`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Armature_Latch`, `ANIM_Armature_Collar`, `ANIM_Armature_Notch` (plunger assembly translates along X when solenoid is powered)

## Stats (from re-imported GLB)
- Size: **50.81 × 18.8 × 21.5 mm** vs target [50, 20, 22] mm → diff [0.81, -1.2, -0.5] mm · within tolerance: **True**
- Triangles: **3692** · GLB: **115 KB** · objects: 21
- Materials: Rubber_Black, Solenoid_Collar, Solenoid_Flange, Solenoid_Front, Solenoid_Latch, Solenoid_Mount, Solenoid_Notch, Solenoid_Rear, Solenoid_Red, Wire_#1B1B1F, Wire_#D22B2B
- No cameras, lights or textures in GLB.

## Sub-agent visual QA (3 inspected iterations)
### Defects found in initial render (iteration 1)
1. Shared kit `wire()` built the red/black leads with a wrong Euler rotation (rz = atan2(dy,dx)), so the wire segments pointed in the wrong direction, crossed oddly and pushed the X bbox out to ±24.97 mm while still looking like jagged scraps.
2. Latch was a flat rectangular bar rather than a cylindrical solenoid plunger; no rear cap, front flange or wire grommet, so the barrel read as a plain red tube.
3. Mount plate was small/plain and partly disconnected visually from the barrel.

### Fixes applied (`batch-10/tweaks.py` → `_fix_solenoid`)
- Deleted the kit wire segments and rebuilt red/black leads with a local `_wire()` helper using the correct cylinder orientation (rx = acos(dz/L), rz = atan2(dx,-dy)); smoothed paths with extra points so they curve naturally from the rear grommet to the base (iteration 2 inspection showed a jagged zig-zag; smoothed in iteration 3).
- Replaced the flat bar with a cylindrical steel plunger (r = 2.1 mm) plus collar and darker slot/notch, all named `ANIM_Armature_*` so they move together.
- Added steel rear end cap, stepped front flange, black rubber wire grommet, and enlarged the steel mount plate under the barrel.
- Re-rendered and re-inspected iso/top/front: wires curve cleanly from grommet to base, plunger/collar/notch aligned, no clipping/floating, bbox within tolerance.

## Verdict
**PASS** — 50.8 × 18.8 × 21.5 mm, bbox within tolerance, 3.7k tris / 115 KB, red coil barrel with steel rear cap/front flange/front cap, mount plate, cylindrical latch with notch, red/black wires, working `ANIM_Armature_*` nodes.

### Honest limitations
- Mount plate has no visible screw holes because the 18.5 mm barrel covers the 20 mm deep plate footprint; it reads as a plain steel saddle under the barrel.
- Wires are static geometry (not simulation-bound), and are short pigtails ending at the base rather than full-length leads.
