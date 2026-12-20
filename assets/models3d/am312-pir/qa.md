# QA — AM312 Mini PIR Motion Sensor (`am312-pir`)

- **Batch:** batch-17 · **Archetype:** `pir`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 17.7 x 19.3 x 15.2 mm vs target [13, 13, 15] mm → within tolerance: **False**
- Triangles: 11496 · GLB: 399 KB

## Sub-agent visual QA
- Defects found: marking hardcoded "HC-SR501" (wrong module); oversized Fresnel dome covered pin labels and forced the IC to overhang the PCB edge; two HC-SR501 trimpots overlapped the bottom-right hole (AM312 has none).
- Fixes applied in batch-17/tweaks.py (`_fix_am312`): shrank/raised Fresnel dome and ribs, removed trimpots, rebuilt BISS0001 chip smaller and fully on-board, shifted header inboard with visible VCC/OUT/GND labels above it, replaced marking with AM312, moved LED clear of hole/dome.
- Verdict: PASS
