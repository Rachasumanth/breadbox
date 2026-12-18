# QA — 100nF Ceramic Capacitor (`capacitor-100nf-ceramic`)

- **Batch:** batch-14 · **Archetype:** `ceramic_cap`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** none — pure passive component (exempt)

## Stats (from re-imported GLB)
- Size: **5.5 × 2.4 × 9.1 mm** vs target [6, 3, 9] mm → diff [-0.5, -0.6, 0.1] mm · within tolerance: **True**
- Triangles: **612** · GLB: **19.3 KB** · objects: 3
- Materials: Ceramic_Orange, Metal_Silver
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA (2 inspected iterations)
**Defects found (iteration 1):**
- Disc was small (Ø3.84 × 1.4 mm thick) and left large bbox gaps (3.84×1.4×7.32 vs 6×3×9).
- Legs were thick relative to the disc and ended well below the target height, making the part look like a lollipop rather than a dipped ceramic disc capacitor.

**Fixes applied (`batch-14/tweaks.py`):**
- Enlarged dipped disc to Ø5.5 × 2.4 mm with a rounder edge bevel (32 segments) and raised it so the overall height is 9.1 mm.
- Thinned tinned legs to Ø0.5 mm, spaced ±1.55 mm, running from Z=0 into the disc centre (no gap/floating).
- Legs remain centred on the disc axis in Y and symmetric in X.

**Iteration 2 inspection:** Contact sheet and iso/top/front renders show a recognisable orange ceramic disc capacitor with two thin tinned legs, balanced proportions and good bbox fill; no clipping or floating parts.

**Verdict:** **PASS**

## Honest limitations
- Disc is a simple beveled cylinder; no epoxy dip meniscus/shoulder where legs enter the disc, and no printed "104" capacitance code (the part is identified by catalog metadata, not marking).
- Straight legs only (real parts are often pre-formed/kinked for 5 mm pitch).
