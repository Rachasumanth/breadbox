# QA — Mini Breadboard 400 (`mini-breadboard`)

- **Batch:** batch-03 · **Archetype:** `breadboard` (variant `mini`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** none (passive component — exempt)

## Stats (from re-imported GLB)
- Size: **82.0 × 55.0 × 10.11 mm** vs target [82, 55, 10] mm → diff [0.0, 0.0, 0.11] mm · within tolerance: **True**
- Triangles: **10848** · GLB: **649 KB** · objects: 255
- Materials: BB_Channel, BB_Hole, BB_Rail_B, BB_Rail_R, BB_White, Ink_#1E5BC6, Ink_#6A6A64, Ink_#7A7A74, Ink_#D22B2B
- GLB hygiene: 0 cameras, 0 lights, 0 textures/images

## Sub-agent visual QA

**Iteration 1 (baseline):** defects found
- Centre channel was a raised light-coloured strip slightly above the body instead of a recessed groove.
- Power rails had only one sparse hole row per side (8 holes per side) between thin red/blue lines.
- `BREADBOARD` label sat on the front bevel edge, tiny and partly clipped.
- No row letters or rail polarity signs to read the tie-point grid.

**Fixes (via `batch-03/tweaks.py`):** rebuilt white body with a boolean-cut recessed centre channel (5 mm wide, 1.6 mm deep) with a darker floor liner and `BREADBOARD 400` label inside the channel; full 16 × 5 tie-point hole grid per side; red outer / blue inner power rails with 16 holes per rail and `+`/`-` signs at the left ends; `A–E` row letters at both ends.

**Final inspection (iterations 1–2):** tie-point holes are crisp and evenly spaced, centre channel is visibly recessed with readable `BREADBOARD 400` text, red/blue rails and their hole rows are clear, row letters and polarity signs are legible in top view; no floating/clipped parts; bbox within tolerance. **Verdict: PASS.**

## Limitations
- Grid is 16 columns at 4.8 mm pitch (exaggerated vs 2.54 mm real) to match the 82 mm target while keeping holes legible in renders.
- "400" is the nominal part name; 160 tie points + 64 rail holes are modeled, not 400 physical holes.
- Passive board: no `ANIM_*` node required.
