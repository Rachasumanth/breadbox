# QA — 4xAA Battery Holder (`battery-4xaa`)

- **Batch:** batch-03 · **Archetype:** `battery_pack` (variant `4xaa`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **60.0 × 55.12 × 14.68 mm** vs target [60, 55, 15] mm → diff [0.0, 0.12, -0.32] mm · within tolerance: **True**
- Triangles: **10922** · GLB: **352 KB** · objects: 55
- Materials: AA_Band, AA_Bus, AA_Contact, AA_Gold, AA_Term, ANIM_Sense_Mat, Holder_Black, Ink_#2A2415, Ink_#F2F2EC, JST_Slot, JST_White, Wire_#0F1013, Wire_#D22B2B
- GLB hygiene: 0 cameras, 0 lights, 0 textures/images

## Sub-agent visual QA

**Iteration 1 (baseline):** defects found
- Model was a solid closed black box; the four gold AA cells, contacts, bus bars, wires and connector were completely buried inside.
- Label was tiny on the lid and `ANIM_Sense` was a floating blue bar on the top edge.
- No leads or holder structure visible.

**Fixes (via `batch-03/tweaks.py`):** rebuilt open holder (base, side walls, end walls, cell dividers), four gold AA cells in alternating polarity with dark positive bands, metal button tips and negative end plates, `AA 1.5V` top print, metal end contacts, three nickel series bus bars on the end-wall tops, front `4xAA 6V` label, white 2-pin connector on the front rail with red/black leads, and a small cyan `ANIM_Sense` LED on the front wall.

**Iteration 2:** defects found
- Black lead's front-rail run passed through the front gold cell (clipped/occluded).
- Black lead was nearly invisible against the black holder and the red lead's drop point.

**Fixes:** rerouted the black lead over the −X end wall top and along the front wall top into the connector; lightened the holder to charcoal `#24262B` and set the black lead to `#0F1013` for contrast.

**Final inspection:** four gold AA cells, holder walls/dividers, contacts, bus bars, white connector and red/black leads all visible in iso/top/front; `4xAA 6V` and `AA 1.5V` markings readable; no clipping or floating parts; `ANIM_Sense` LED flush. **Verdict: PASS.**

## Limitations
- AA cells are modeled at ~12.4 mm diameter (vs 14.5 mm real) so four cells plus walls fit the 55 mm width target.
- Leads are short and routed over the holder rail to remain inside the bbox; passive pack exposes only `ANIM_Sense`.
