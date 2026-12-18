# QA — Resistor 10kΩ (`resistor-10k`)

- **Batch:** batch-14 · **Archetype:** `resistor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** none — pure passive component (exempt)

## Stats (from re-imported GLB)
- Size: **9.95 × 3.68 × 3.68 mm** vs target [10, 4, 4] mm → diff [-0.05, -0.32, -0.32] mm · within tolerance: **True**
- Triangles: **1652** · GLB: **44.9 KB** · objects: 7
- Materials: Resistor_Beige, Band_#8B5A2B, Band_#1A1A1A, Band_#F47A20, Band_#D4A437, Metal_Silver
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA (2 inspected iterations)
**Defects found (iteration 1):**
- Body diameter only 3.04 mm vs 4 mm bbox target (sparse bbox fill, thin-looking body).
- Four bands evenly spaced across the body with large beige margins at both ends — did not read as a real 4-band axial resistor (3 value bands + separated tolerance band).
- Leads slightly short of the 10 mm bbox (9.8 mm).

**Fixes applied (`batch-14/tweaks.py`):**
- Enlarged body to Ø3.6 mm (bands Ø3.68 mm, flush painted rings) and lengthened leads to Ø0.5 × 2.45 mm (total 9.95 mm).
- Repositioned bands: brown–black–orange grouped toward -X, gap, then gold tolerance band near +X end. Top view confirms order **brown / black / orange / gold** (10 kΩ ±5%).
- Kept beige axial body, rounded end caps and centred leads.

**Iteration 2 inspection:** Contact sheet and iso/top/front renders show a recognisable 1/4 W-style axial resistor; band order and colours are clear and readable in top and iso views; leads centred on axis; no floating/clipped geometry.

**Verdict:** **PASS**

## Honest limitations
- Body Ø3.68 mm fills the 4 mm target bbox; a real 1/4 W resistor is ~2.5 mm diameter (the oversized body is intentional to match the catalog bbox).
- 4-band colour code only; no 5-band precision variant, no printed value/voltage text, straight unbent leads.
