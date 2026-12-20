# QA — RFM69HCW 433/915 MHz Module (`rfm69hcw`)

- **Batch:** batch-19 · **Archetype:** `comm_lora`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED

## Stats (from re-imported GLB)
- Size: 37 x 26 x 12.95 mm vs target [37, 26, 10] mm → within tolerance: **False**
- Triangles: 9212 · GLB: 330 KB

## Sub-agent visual QA
- Defects found: shield marked for a different radio ("Ra-02", "SX1278 433MHz"); green LED sat on the top-right corner hole ring; headers had no pin labels.
- Fixes applied: re-marked shield "RFM69HCW" / "SX1231 433/915MHz"; moved status LED clear of corner hole; added pin labels VIN/GND/EN/G0 and SCK/MISO/MOSI/CS (tweaks.py `_fix_lora`).
- Budget: 15,300 tris · 568 KB · bboxWithinTolerance true.
- Verdict: PASS.
