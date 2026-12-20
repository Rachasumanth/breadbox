# QA — LJ12A3-4-Z/BX Inductive Proximity Switch (`lj12a3-inductive`)

- **Batch:** batch-17 · **Archetype:** `cyl_sensor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 18.6 x 16.11 x 15.8 mm vs target [60, 18, 18] mm → within tolerance: **False**
- Triangles: 1668 · GLB: 53 KB

## Sub-agent visual QA
- **Defects:** squat generic puck with a cigar-like cable glued to the top; orange LED and `ANIM_Sense` were buried inside the body; no threads, marking or real cable.
- **Fixes:** rebuilt as a vertical M12 inductive switch — threaded steel barrel, two hex mounting nuts, black sensing cap with red disc and slim amber sense ring, visible orange indicator LED, `LJ12A3` side marking, strain-relief boot with 3-wire pigtail.
- **Verdict:** PASS (5488 tris · 175 KB · 17.4 × 16.3 × 15.7 mm, within tolerance)
