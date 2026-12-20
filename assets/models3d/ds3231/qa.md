# QA — DS3231 RTC Module (ZN-02) (`ds3231`)

- **Batch:** batch-16 · **Archetype:** `rtc_module`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 38 x 24 x 12.2 mm vs target [38, 24, 12] mm → within tolerance: **True**
- Triangles: 8432 · GLB: 310 KB

## Sub-agent visual QA
- Defects found: purple ANIM_Sense slab buried the RTC IC and its DS3231 marking; LED sat on the bottom-left mounting hole; header was generic 4-pin P1–P4 instead of the ZN-02's 6-pin layout; coin-cell holder overlapped the VCC/GND pin labels. Fixes applied in batch-16/tweaks.py: used RTC_IC as ANIM_Sense (removed slab), moved LED clear, rebuilt 6-pin header labeled 32K/SQW/SCL/SDA/VCC/GND, shifted coin-cell holder down/right clear of labels and mounting holes. Stats: 12,174 tris, 448 KB, bbox within tolerance. Verdict **PASS**.
