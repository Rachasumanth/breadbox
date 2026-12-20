# QA — 8 Ohm 0.5W Mini Speaker (`speaker-8ohm`)

- **Batch:** batch-18 · **Archetype:** `speaker_mini`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 38.6 x 38.82 x 13.55 mm vs target [39.0, 39.2, 14.2] mm → within tolerance: **True**
- Triangles: 5624 · GLB: 191 KB

## Sub-agent visual QA
- Defects: featureless black puck with a large purple ANIM_Sense slab covering the cone/marking, floating solder tabs outside the rim, and undersized bbox (38 x 38.3 x 11.4 vs 39 x 39.2 x 14.2, out of tolerance).
- Fix: rebuilt in tweaks.py — basket, outer mounting rim, surround ring, ribbed paper cone, central dust cap, two rim solder terminals with gold pads, side "8R 0.5W" rating plate, and a slim purple sense strip on the rim.
- Verdict: **PASS**
