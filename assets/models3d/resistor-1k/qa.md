# QA — Resistor 1kΩ (`resistor-1k`)

- **Batch:** batch-14 · **Archetype:** `resistor`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** none — pure passive component (exempt)

## Stats (from re-imported GLB)
- Size: **9.95 × 3.68 × 3.68 mm** vs target [10, 4, 4] mm → diff [-0.05, -0.32, -0.32] mm · within tolerance: **True**
- Triangles: **1652** · GLB: **44.9 KB** · objects: 7
- Materials: Resistor_Beige, Band_#8B5A2B, Band_#1A1A1A, Band_#D22B2B, Band_#D4A437, Metal_Silver
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA (2 inspected iterations)
**Defects found (iteration 1):**
- Body diameter only 3.04 mm vs 4 mm bbox target.
- Bands evenly spaced with large beige margins; did not read as a standard 4-band axial resistor layout.
- Leads 9.8 mm overall vs 10 mm target.

**Fixes applied (`batch-14/tweaks.py`):**
- Body Ø3.6 mm with flush Ø3.68 mm painted bands; leads Ø0.5 × 2.45 mm giving 9.95 mm overall.
- Bands arranged as brown–black–red grouped at -X, gap, gold tolerance band near +X end. Top view confirms order **brown / black / red / gold** (1 kΩ ±5%).
- Distinct red third band vs the 10 kΩ variant's orange band (verified side-by-side on the contact sheet).

**Iteration 2 inspection:** Contact sheet and iso/top/front renders show a clean axial resistor; band colours/order are readable and correct; leads centred; no floating/clipped parts.

**Verdict:** **PASS**

## Honest limitations
- Oversized Ø3.68 mm body to satisfy the catalog bbox (real 1/4 W part is ~2.5 mm).
- 4-band code only, flat colour materials without printed value text, straight leads.
