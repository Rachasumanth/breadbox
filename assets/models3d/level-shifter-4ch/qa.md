# QA — 4-Channel Logic Level Shifter (`level-shifter-4ch`)

- **Batch:** batch-14 · **Archetype:** `level_shifter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_LED_Green` (status/PWR LED lens, emissive-bound in Scene3D)

## Stats (from re-imported GLB)
- Size: **20.0 × 12.0 × 8.2 mm** vs target [20, 12, 8] mm → diff [0.0, 0.0, 0.2] mm · within tolerance: **True**
- Triangles: **13142** · GLB: **474.4 KB** · objects: 87
- Materials: PCB_Main, Silkscreen_White, Ink_#F5F5F0, Plastic_Black, Metal_Silver, SOT_Pin, SOT23_Black, SOT23_Dimple, SMD_Resistor, SMD_Cap, ANIM_LED_Green
- No cameras, lights, images or textures in GLB.

## Sub-agent visual QA (3 inspected iterations)
**Defects found (iteration 1):**
- Only "LV" and "HV" labels existed (and were partly hidden behind headers); no channel labels (LV1–LV4 / HV1–HV4) and no GND labels — the 12-pin header was unreadable.
- Pull-up resistors at y=+3.0 were buried under the header plastic (header spans y 2.95–5.45), so only one side and mostly hidden.
- BSS138 packages had 4 pins (wrong for SOT-23) and no markings; pull-ups were only on one side.
- Thick silkscreen border collided with header bases.

**Fixes applied (`batch-14/tweaks.py`):**
- Shifted both header rows inward (y=±3.6) and added all 12 silkscreen pin labels on the PCB outer strip: **LV, LV1, LV2, LV3, LV4, GND** and **HV, HV1, HV2, HV3, HV4, GND** (readable in top and iso views).
- Replaced old pull-ups with 8 SMD pull-up resistors (4 per side, 2 per channel) at y=±1.82 with silver end caps, clear of headers and FETs.
- Rebuilt the four transistors as proper SOT-23 packages (2 pins on -Y, 1 pin on +Y) with pin-1 dimple.
- Replaced thick border with thin edge border; added "4-CH" board title.
- Kept `ANIM_LED_Green` status LED between rows at the right edge; no clipping.

**Defect found (iteration 2):**
- Adding per-chip "BSS138", "103" resistor marks and PWR label text pushed the GLB to **1119 KB / 32.5k tris**, exceeding the 900 KB budget (preferred ≤700 KB).

**Fixes applied (iteration 3):**
- Removed the dense text labels on FETs/pull-ups/PWR (kept the 12 required pin labels + "4-CH"); replaced FET markings with a low-poly pin-1 dimple. Result: **13,142 tris / 474 KB**.

**Final inspection:** Contact sheet and iso/top/front renders show a blue PCB with two 6-pin headers, correct readable LV/HV/GND and LV1–4/HV1–4 silkscreen labels, four SOT-23 transistors, eight SMD pull-ups, green status LED, thin border; no floating/clipped parts; bbox and budgets satisfied.

**Verdict:** **PASS**

## Honest limitations
- SOT-23 packages and SMD pull-ups are unmarked (pin-1 dimple only) to keep the GLB under the 700 KB preferred budget — dense extruded text meshes are expensive.
- Header pins are round cylinders rather than square 0.64 mm posts; PCB has no mounting holes.
- Only the status LED is a simulation-bound node (`ANIM_LED_Green`); the four signal channels themselves are passive level-shifting FETs with no animated state.
