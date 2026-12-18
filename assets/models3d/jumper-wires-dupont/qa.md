# QA — Dupont Jumper Wire Set (`jumper-wires-dupont`)

- **Batch:** batch-15 · **Archetype:** `jumper_wires`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** — (passive wire set; no simulation-bound nodes required)
- **QA iterations:** 3 (baseline build → full rebuild via `tweaks.py` → final inspection)

## Stats (from re-imported GLB)
- Size: **70.2 × 36.55 × 8.08 mm** vs target [70, 38, 8] mm → diff [0.2, -1.45, 0.08] mm · within tolerance: **True**
- Triangles: **10632** · GLB: **340 KB** · objects: 78
- Materials: Dupont_Black, Dupont_Ridge, Dupont_Window, Jumper_#1E5BC6, Jumper_#22A65A, Jumper_#8B5CF6, Jumper_#D22B2B, Jumper_#F2C230, Jumper_#F47A20, Metal_Silver
- No cameras, lights, images or textures.

## Defects found → fixes
1. **Wires were six dead-straight rods** with no cable flex, and connector housings were rotated 90° across the wire axis so they read as loose blocks with vertical pins.
   → Rebuilt all six wires as smooth NURBS tubes (`_tube`) with per-wire gentle arches and slight side sway, so they read as flexible silicone jumper leads.
2. **Connectors had the wrong orientation and no real Dupont detail** — pins pointed up instead of out along the wire, and housings lacked grip ridges or contact windows.
   → Each end now has a black 1-pin housing aligned with the wire (7.2 × 3.2 × 3.4 mm) with three moulded grip ridges, a metal contact window on top, and a square silver male pin pointing outward along ±X.
3. **Wires entered the housings off-centre / at the top face** in the baseline.
   → Wire endpoints now land at the housing centreline (z = 1.75 mm, x = ±24.3 mm) and terminate inside the housing bore; both ends touch the ground plane cleanly.
4. **Bbox was short in X and tall in Z** (68.4 × 36.98 × 9.39 mm, pins sticking up 1.4 mm over target).
   → Final bbox is 70.2 × 36.55 × 8.08 mm with all six pins within the 70 mm length envelope and the arches peaking at 8.08 mm.

## Final inspection
- Iso/top/front renders show six colour-coded (red, orange, yellow, green, blue, purple) curved jumper leads with black Dupont housings and silver pins at both ends, laid out neatly without inter-wire collisions.
- No clipping, floating parts or hidden geometry; base on Z=0 and centred X/Y.

## Limitations (honest)
- Connectors are 1-pin housings only; the wire-to-crimp internal metal contact is represented by a window and pin, not modelled as a separate internal part.
- Wires are fixed decorative arcs (not physically simulated); Y span is 36.55 mm vs 38 mm nominal (diff −1.45 mm), well within the ±2.5 mm tolerance.

## Verdict: **PASS**
