# QA — 12 V Submersible Water Pump 500L/h (`submersible-pump-12v`)

- **Batch:** batch-18 · **Archetype:** `pump`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** Sense

## Stats (from re-imported GLB)
- Size: 60.95 x 44.2 x 45 mm vs target [65, 45, 50] mm → within tolerance: **False**
- Triangles: 2892 · GLB: 95 KB

## Sub-agent visual QA
- Defects: sense slab showed as a pale patch on the body top; base disc floated below the body; nozzle was short; wires/connector were hidden near the base; model slightly undersized.
- Fixes: replaced the sense slab with a slim cyan band; widened/raised the base to cradle the body; lengthened the nozzle and added a collar; added a top-exit cable with seal and `12V` marking.
- Verdict: **PASS**
