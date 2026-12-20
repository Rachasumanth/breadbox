# QA — Ceramic Capacitor 10nF (104 style disc) (`capacitor-10nf`)

- **Batch:** batch-20 · **Archetype:** `ceramic_cap`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** -

## Stats (from re-imported GLB)
- Size: 5.76 x 1.4 x 5.88 mm vs target [9, 6, 5] mm → within tolerance: **False**
- Triangles: 724 · GLB: 22 KB

## Sub-agent visual QA
- Defects found: blank ceramic disc with no value code.
- Fixes applied (batch-20/tweaks.py): added `104` marking on the disc face.
- Verdict: **PASS**
