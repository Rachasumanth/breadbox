# QA — Color OLED 1.5" 128x128 (SSD1351) (`ssd1351-15-color-oled`)

- **Batch:** batch-19 · **Archetype:** `oled_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Screen, Sense

## Stats (from re-imported GLB)
- Size: 40 x 38 x 9.2 mm vs target [40, 38, 9] mm → within tolerance: **True**
- Triangles: 7666 · GLB: 287 KB

## Sub-agent visual QA
- Defects found: ANIM_Sense helper was a raised light-blue slab covering the center of the OLED screen; bottom gold PCB hole rings were clipped by the glass; generic P1–P4 pin labels.
- Fixes applied: replaced sense slab with a thin subtle strip along the front edge; relocated/resized corner holes clear of the glass; relabelled header GND/VCC/SCL/SDA; nudged status LED clear of the top-left hole (tweaks.py `_fix_oled_ssd1351`).
- Budget: 8,854 tris · 332 KB · bboxWithinTolerance true.
- Verdict: PASS.
