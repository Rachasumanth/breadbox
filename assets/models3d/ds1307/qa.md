# QA — DS1307 RTC Module (Tiny) (`ds1307`)

- **Batch:** batch-16 · **Archetype:** `rtc_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 38 x 24 x 12.2 mm vs target [38, 24, 12] mm → within tolerance: **True**
- Triangles: 7792 · GLB: 287 KB

## Sub-agent visual QA
- Defects found: purple ANIM_Sense slab buried the RTC IC and its DS1307 marking; LED sat on the bottom-left mounting hole; header was generic 4-pin P1–P4; coin-cell holder overlapped the VCC/GND pin labels. Fixes applied in batch-16/tweaks.py: used RTC_IC as ANIM_Sense (removed slab), moved LED clear, rebuilt 5-pin header labeled SQW/SCL/SDA/VCC/GND, shifted coin-cell holder down/right clear of labels and mounting holes. Stats: 10,230 tris, 377 KB, bbox within tolerance. Verdict **PASS**.
