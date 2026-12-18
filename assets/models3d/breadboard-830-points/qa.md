# QA — 830-Point Full Breadboard (`breadboard-830-points`)

- **Batch:** batch-15 · **Archetype:** `breadboard`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** — (passive interconnect; no simulation-bound nodes required)
- **QA iterations:** 3 (baseline build → full rebuild via `tweaks.py` → label/mesh-size optimisation and re-inspection)

## Stats (from re-imported GLB)
- Size: **165.0 × 55.0 × 10.15 mm** vs target [165, 55, 10] mm → diff [0.0, 0.0, 0.15] mm · within tolerance: **True**
- Triangles: **8328** · GLB: **482 KB** · objects: 9
- Materials: BB_Channel, BB_ChannelShade, BB_Hole, BB_Rail_B, BB_Rail_R, BB_White, Ink_#1E5BC6, Ink_#555555, Ink_#D22B2B
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Holes and rails were too faint** in iso/top: 0.65 mm dots on a plain white slab, thin 0.35 mm rail lines, and no rail-hole rows on the blue rails.
   → Rebuilt with a 30 × 5 tie-point grid per side (0.95 mm square holes), four power rails with clear red/blue lines (0.85 mm wide) and a dedicated row of rail holes beside each line.
2. **Centre channel was almost invisible** — a 0.35 mm light-grey strip flush with the top surface.
   → Added a darker recessed channel trough (4.4 mm wide) with a soft shadow strip so the DIP divider reads clearly in iso/top/front.
3. **No readable breadboard markings** (only a tiny edge label) and no row/rail references.
   → Added row letters a–e / f–j in the left margin, red `+` / blue `−` rail polarity marks at both ends, column markers `1` / `30`, and a `BREADBOARD 830` title on the centre channel.
4. **337 separate hole objects inflated the GLB to 609 KB** with excessive node overhead.
   → Joined all 420 tie/rail holes into a single mesh (`BB_Holes`) and all silkscreen text into one multi-material mesh (`BB_Labels`) using lower-resolution text curves; GLB dropped to 482 KB / 8.3k tris.

## Final inspection
- Top view shows the full 30 × 5 tie-point grid per side, four red/blue rails with holes, row letters, +/- marks and the centre channel title; iso/front show the recessed channel, hole grid and rounded white body without z-fighting.
- No clipping or floating parts; base on Z=0 and centred X/Y.

## Limitations (honest)
- Follows the catalog brief of a 30 × 5 tie-point grid per side (rather than the literal 63-column physical 830-point layout), so hole spacing is wider (~5.1 mm) than a real 2.54 mm-pitch breadboard.
- Row letters and small markings are legible in the top render but naturally tiny at 165 mm board scale.
- Holes are dark inlaid boxes rather than deep cavities (keeps triangle/GLB budget low).

## Verdict: **PASS**
