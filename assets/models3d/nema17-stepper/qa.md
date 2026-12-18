# QA — NEMA 17 Stepper Motor (`nema17-stepper`)

- **Batch:** batch-10 · **Archetype:** `stepper_nema17`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Spin_Z_Shaft` + `ANIM_Spin_Z_Shaft_Flat` (shaft and D-flat marker rotate around Z with stepper activity)

## Stats (from re-imported GLB)
- Size: **43.23 × 41.59 × 51.76 mm** vs target [42, 42, 52] mm → diff [1.23, -0.41, -0.24] mm · within tolerance: **True**
- Triangles: **5944** · GLB: **216 KB** · objects: 39
- Materials: Connector_Dark, Ink_Dark, JST_White, Label_White, Metal_Silver, NEMA_Black, NEMA_Boss, NEMA_Face, NEMA_Seam, NEMA_Shaft, NEMA_Shaft_Flat, Wire_#1B1B1F, Wire_#22A65A, Wire_#2563EB, Wire_#D22B2B
- No cameras, lights or textures in GLB.

## Sub-agent visual QA (3 inspected iterations)
### Defects found in initial render (iteration 1)
1. The 4-pin connector (`dupont`) was placed at (±12.6, -12.6) — completely buried inside the 41×41 mm body, so no connector was visible.
2. Body was a plain black box: no markings, no end-cap seams, and the rotating shaft was a featureless cylinder (rotation invisible in sim).
3. Model looked too bare for a real NEMA 17.

### Fixes applied (`batch-10/tweaks.py` → `_fix_nema17`)
- Replaced the buried connector with a visible white 4-pin JST housing on the right side face near the rear, with 4 cavities/pins and red/blue/green/black pigtail wires resting beside the base. (First moved to rear face; iteration 2 inspection showed it hidden in iso/top, so moved to the +X side face so it reads in iso/top/front.)
- Added end-cap seam bands, a white `NEMA 17` / `1.8° 1.5A` rating label on the front face (text rotated to read correctly from -Y).
- Added a darker D-flat/keyway strip on the shaft, named `ANIM_Spin_Z_Shaft_Flat`, so rotation is visible when driven.
- Re-rendered and re-inspected iso/top/front: label readable, connector and colored wires clearly visible, shaft/boss/screws intact, bbox within tolerance.

## Verdict
**PASS** — 43.2 × 41.6 × 51.8 mm, bbox within tolerance (+1.23 mm in X from side connector), 5.9k tris / 216 KB, black square body with seams, steel face, 4 screws, boss, D-flat shaft with `ANIM_Spin_Z_*` nodes, visible 4-pin connector + wires, readable rating label.

### Honest limitations
- X size is 43.23 mm (target 42) because the side-mounted JST connector protrudes 2 mm; within the ±2.5 mm tolerance.
- Body is 41.26 mm square rather than 42.3 mm; the side label is flush geometry (no decal texture) to keep the no-textures constraint.
