# QA — L298N Dual H-Bridge Motor Driver Module (`l298n-module`)

**Sub-agent:** A05 (3D modelling specialist) · **Tool:** Blender 5.2.2 LTS headless + `assets/models3d/_lib/blender_kit.py`
**Verdict:** **PASS** (all blocking defects fixed, all budgets met, bbox exact)

---

## 1. Reference facts (classic red L298N module)

| Feature | Real part | Model |
|---|---|---|
| PCB | Red, 43 × 43 mm, ~1.6 mm thick, rounded corners, 4 corner mounting holes | Red PCB 43 × 43 × 1.6, R2.5 corners, 4 × Ø2.8 mm holes with silver plated rings at (±19.1, ±19.1) |
| Heatsink (hero) | Black anodised aluminium, ~20 × 20 × 20 mm, vertical fins, standing on the L298N IC | 20 × 20 × 21 mm (base 2.0 + 19.0 fins, Z 6.0 → 27.0), 7 vertical fins (1.8 mm thick, 1.23 mm visible air gaps), chamfered, mounted on IC tab |
| Driver IC | L298N Multiwatt15, black body, metal tab, staggered legs, mostly hidden | Body 20 × 5.6 × 3.8 black + silver tab + 15 staggered L-legs (8 front / 7 back) peeking out under heatsink |
| Output terminal | Blue screw terminal(s), silver screws, wire entry on outer face | Blue 4-position block (OUT1–OUT4), 10 × 14.3 × 10.4 mm, 4 silver slotted screws, raised blue collars + dark wire holes on +X face, pole grooves |
| Power terminal | Blue 3-position block (12V / GND / 5V) | Blue 3-position block, 10 × 13.0 × 10.4 mm, 3 silver slotted screws, collars + holes on +X face, pole grooves |
| Control header | 6-pin male header, black bases, pins up, ENA/IN1–IN4/ENB | 6 silver pins 6.6 mm above 2.5 mm black bases: ENA(-19.8, 12), ENB(-19.8, 6), IN1..IN4 at x = -15, -10, -5, 0 on y = 18 |
| 5V-enable jumper | 3 pins + black shunt near centre-top | 3 pins at x = 1.6 / 4.14 / 6.68, y = 10.8 with black shunt over the first two + grip slot |
| 78M05 regulator | TO-220, black body, silver tab with hole, 3 legs | 7.6 × 5.6 × 4.0 black body, silver tab 7.6 × 3.6 × 1.0 with Ø2.1 hole (cut), 3 silver legs, "78M05" marking |
| Flyback diodes | 4 × black axial diodes with silver cathode band | 4 axial cylinders Ø2.84 × 4.8 at y = -17.2 (x = -11.0, -5.4, 0.2, 5.8), silver band + 2 leads each |
| Capacitors | 2 small electrolytics | 2 × Ø4.7 × 4.8 dark-navy sleeves, silver tops with dark rim polarity mark, white side stripe |
| Power LED | Red LED near power terminal | Red emissive LED (silver base + cylinder + dome) at (15.5, 15.8) with "PWR" label |
| SMD parts | Tiny resistors / LEDs | 4 bottom SMD resistors, 1 top SMD resistor, 1 power-LED resistor, green + yellow emissive SMD LEDs |
| Silkscreen | White: L298N, Motor Driver, pin labels, 12V/GND/5V, OUT1–OUT4 | "L298N", "Motor Driver", "ENA", "ENB", "IN1"–"IN4", "5V EN", "PWR", "12V", "GND", "5V", "OUT1"–"OUT4" (rotated beside terminals) |

Catalog pin dots (packages/catalog/src/parts.ts): ENA(-20,12), ENB(-20,6), IN1(-15,18), IN2(-10,18), IN3(-5,18), IN4(0,18), 12V(18,12), GND(18,6), 5V(18,0), OUT1(18,-8), OUT2(18,-13), OUT3(18,-18), OUT4(18,-23).

---

## 2. Iteration log

| Iter | What was built | Defects found in the 4 renders | Fix |
|---|---|---|---|
| **1** | Full first pass: PCB, 7-fin heatsink + IC, 2 blue terminals, 6-pin header, jumper, 78M05, 4 diodes, 2 caps, SMD parts, LED, labels with Blender's default Bfont | (a) "IN1" read as "INI" — default font's `1` has no foot/flag at small size; (b) cap top polarity bar looked like a screw slot; (c) 78M05 had no marking; (d) heatsink +X face in iso was a flat near-black slab with weak fin definition; (e) first export was 1,017 KB (UVs were exported) → stripped UVs → 813 KB | Switched silkscreen to Blender-bundled DejaVu Sans Mono (clear `1`), moved cap mark to rim, added "78M05" body marking, lightened heatsink material (#2a2e35, metallic 0.65, rough 0.40) |
| **2** | Font/marking/material fixes; top + iso inspected (clear "IN1".."IN4", "OUT1".."OUT4", "78M05", cap tops fixed) | (f) GLB grew to 923,184 B — over the 900 KB budget (extruded text verts + per-part JSON); joining parts alone (16:39 run) gave 928,384 B because the BIN chunk was dominated by extruded text geometry | Made silkscreen zero-thickness flat decal geometry sitting 0.045 mm above the PCB, lowered title/sub resolution, joined parts into 14 logical assemblies, trimmed mount-ring segments (20) and dropped hidden bottom rings |
| **3** | All fixes applied; re-ran, inspected **all four** PNGs (`iso`, `front`, `top`, `back`) | None blocking. Text crisp and readable in top/back views; iso/front show finned heatsink, terminals with screws/collars/holes, diodes, caps, IC legs, header pins; no clipping, no z-fighting | — |
| **4 (manager QA fix, final)** | Manager QA flagged one alignment defect in `top.png`: the right-edge terminal silkscreen order was reversed vs the catalog (showed 5V / GND / 12V and OUT4…OUT1 top-to-bottom). Root cause: `PWR_PIN_Y` / `OUT_PIN_Y` were generated ascending (−Y → +Y) but zipped against label lists written top-to-bottom (+Y → −Y), so labels (and screw/hole index order) were flipped | Defect confirmed by cropping `top.png` (crop read 5V / GND / 12V / OUT4 / OUT3 / OUT2 / OUT1 top-to-bottom). Fixed the pin-index lists to run top-to-bottom (+Y → −Y): power pins now `[11.2, 6.2, 1.2]` → **12V, GND, 5V**; output pins now `[-3.8, -7.8, -11.8, -15.8]` → **OUT1, OUT2, OUT3, OUT4**. Terminal blocks/screws/holes/grooves and all other parts untouched (header verified still IN1→IN4 left-to-right, ENA above ENB). Re-ran in foreground, inspected all four new PNGs + zoom crop: order now matches catalog, no new defects, stats unchanged |

Iterations inspected: **4** (5 render sets generated). Final artifacts come from the iteration-4 run.

**Iteration 4 verification (catalog order, +Y top → −Y bottom):**

| Terminal position (top → bottom) | Label | Model pin Y (mm) | Catalog pin Y (mm) |
|---|---|---|---|
| Power 1 (nearest +Y / PWR LED) | 12V | +11.2 | +12 |
| Power 2 | GND | +6.2 | +6 |
| Power 3 | 5V | +1.2 | 0 |
| Output 1 (nearest +Y) | OUT1 | −3.8 | −8 |
| Output 2 | OUT2 | −7.8 | −13 |
| Output 3 | OUT3 | −11.8 | −18 |
| Output 4 (nearest −Y) | OUT4 | −15.8 | −23 |

Header order unchanged and confirmed in the new `top.png`: IN1(-15,18), IN2(-10,18), IN3(-5,18), IN4(0,18) left→right; ENA(-19.8,12) above ENB(-19.8,6).

---

## 3. Final checklist

| Check | Result |
|---|---|
| Red PCB 43 × 43 × 1.6 mm, rounded corners, base Z = 0 | PASS |
| Four corner mounting holes (~3 mm), no terminal conflict | PASS — Ø2.8 mm at (±19.1, ±19.1); bottom-right clears output terminal by 0.2 mm + ring |
| Heatsink is hero, black anodised, ~20 × 20 × 20, vertical fins with visible air gaps, 6–8 fins | PASS — 20 × 20 × 21 mm, 7 fins, 6 through-gaps of 1.23 mm; clear in iso, front, top, back |
| L298N IC (black body, silver tab, legs) partially visible under heatsink | PASS — body + tab + 15 legs visible in iso/front |
| Output terminal 4-position, blue, ~10 mm tall, silver screws, outer +X wire holes, x ≈ +15, y ≈ -10, order top→bottom **OUT1, OUT2, OUT3, OUT4** | PASS — x 10.2–20.2, y -16.95…-2.65 (centre -9.8), Z 1.6–12.7; labels/screws OUT1(-3.8) → OUT4(-15.8) top→bottom |
| Power terminal 3-position, blue, silver screws, outer +X wire holes, x ≈ +15, y ≈ +6, order top→bottom **12V, GND, 5V** | PASS — x 10.2–20.2, y -0.3…12.7 (centre 6.2); labels/screws 12V(+11.2) → GND(+6.2) → 5V(+1.2) top→bottom |
| 6-pin control header: 4-pin strip on +Y edge + ENA/ENB on left, black bases, silver pins up, near pin dots | PASS — ENA(-19.8,12), ENB(-19.8,6), IN1..IN4(-15/-10/-5/0, 18) |
| 5V-enable jumper (3 pins + black shunt) centre-top | PASS |
| 78M05 TO-220: black body, silver tab with hole, legs, marking | PASS |
| 4 black flyback diodes with silver bands | PASS |
| 2 electrolytic caps | PASS |
| SMD resistors / LEDs + red power LED | PASS — 6 resistors, 2 SMD LEDs, 1 red power LED |
| White silkscreen: L298N, Motor Driver, ENA, ENB, IN1–IN4, 5V EN, PWR, 12V, GND, 5V, OUT1–OUT4 | PASS — all readable in top view; "L298N / Motor Driver / PWR / 78M05" also visible in back view |
| Named materials | PASS — 16: PCB_Red, Heatsink_Black, Terminal_Blue, Terminal_Blue_Dark, Metal_Silver, IC_Black, IC_Marking, Plastic_Black, Silkscreen_White, Diode_Black, Cap_Sleeve, Hole_Dark, SMD_Body, LED_Red, LED_Green, LED_Yellow |
| Bevels / smooth cylinders | PASS |
| No cameras / lights / textures / images in GLB | PASS (glTF extensions used: `KHR_materials_clearcoat`, `KHR_materials_emissive_strength`) |
| Bbox target 43 × 43 × 27 mm, tolerance ±2 mm | PASS — 43.00 × 43.00 × 27.00 mm, diff 0.00 / 0.00 / 0.00 |
| Triangles 12k–45k | PASS — 27,048 |
| GLB ≤ 900 KB | PASS — 732,040 bytes (714.9 KiB) |
| Screenshots rendered from re-imported GLB | PASS — `shots/iso.png`, `front.png`, `top.png`, `back.png` |

---

## 4. Final stats (`stats.json`)

- **Part ID:** `l298n-module`
- **Size (mm):** 43.0 × 43.0 × 27.0 (bbox min [-21.5, -21.5, 0.0], max [21.5, 21.5, 27.0])
- **Bbox diff vs target:** [0.0, 0.0, 0.0] → within ±2.0 mm tolerance
- **Triangles:** 27,048
- **GLB size:** 732,040 bytes (714.9 KiB) — JSON chunk 25,428 B, BIN chunk 706,584 B
- **Objects (joined assemblies):** 14 — `PCB`, `Heatsink`, `L298N_IC`, `Terminal_Power`, `Terminal_Output`, `Control_Header`, `Jumper_5V_EN`, `Regulator_78M05`, `Diodes`, `Capacitors`, `SMD_Parts`, `Power_LED`, `Silkscreen`, `MountRings`
- **Materials:** 16 (listed above)
- **Renders:** `shots/iso.png` (1200×900), `shots/front.png`, `shots/top.png`, `shots/back.png` (1100×800)
- **Build command:** `blender -b --python assets/models3d/l298n-module/generate.py`

---

## 5. Honest limitations

1. **Header pitch vs pin dots:** IN1–IN4 are spaced 5.0 mm and ENA/ENB sit at y = 12 / 6 (x = -19.8) to stay on the Breadbox catalog pin dots instead of the real 2.54 mm header pitch. The black bases are therefore an elongated 4-pin strip and two single-pin bases, not a single 1×6 strip.
2. **Output terminal layout:** Breadbox exposes OUT1–OUT4 as four pins, so the output side is one 4-position blue terminal (4.0 mm pitch, pins y = -3.8 (OUT1), -7.8 (OUT2), -11.8 (OUT3), -15.8 (OUT4), top→bottom) instead of two 2-position terminals. Its screws are slightly smaller/closer than the 3-position power terminal (5.0 mm pitch). Catalog dots OUT1..OUT4 at y = -8…-23 cannot all be matched (OUT4 dot lies off the 43 mm board), but the top→bottom order now matches the catalog.
3. **Silkscreen visibility in iso/front:** "L298N / Motor Driver" sits in the top strip behind the tall heatsink, so it is hidden from the front-right iso and front cameras (it reads clearly in top and back views, and the rotated OUT1..OUT4 labels are visible near the front). Real boards with the same orientation hide their top silkscreen the same way.
4. **Flat decal text:** silkscreen and the "78M05" marking are zero-thickness, single-sided geometry 0.045 mm above the surface (no extrusion), chosen to keep the GLB under 900 KB. Text is visible from above only.
5. **Font dependency at build time:** silkscreen uses Blender's bundled `/usr/share/blender/5.2/datafiles/fonts/DejaVuSansMono.woff2`; if missing, `generate.py` falls back to Blender's built-in font (where "1" reads poorly at small sizes). The exported GLB itself contains only meshes, no font dependency.
6. **Simplified details:** terminal bodies are single moulded blocks with grooves and recessed dark wire holes (no internal cage clamp or wire), the heatsink is a base + 7 open fins (no mounting screw/rivet), the IC's 15 legs are simplified L-shaped boxes, the PCB underside is plain, and there are no copper traces, vias, or solder joints.
7. **Colours/materials are Principled BSDF only** (no textures); emission/clearcoat rely on `KHR_materials_emissive_strength` and `KHR_materials_clearcoat`, which Three.js GLTFLoader supports.
