# QA — DHT11 temperature & humidity sensor (`dht11`)

**Agent:** A09 (Wave 2) · **Folder:** `assets/models3d/dht11/` · **Toolkit:** `assets/models3d/_lib/blender_kit.py` (Blender 5.2.2 LTS headless, EEVEE)
**Verdict:** **PASS** (2 inspected iterations after repairing the inherited interrupted attempt)

---

## 1. Reference facts (real component)

| Fact | Real DHT11 | Model |
|---|---|---|
| Function | Low-cost digital temperature + humidity sensor (Aosong / DHT11) | — |
| Housing | Blue moulded plastic, rounded rectangular case, ~15.5 × 12 × 5.5 mm | Blue two-tone shell 15.0 × 11.6 mm, 5.5 mm shell height (0.20 mm feet + skirt + shell + grille plate = 5.72 mm total) |
| Signature face | Grid of vent holes / slots over the sensing cavity (typically 4 columns) | 4 × 5 = 20 rounded rectangular recessed slots cut through the lighter-blue grille plate, 1.28 mm deep to a dark cavity |
| Interior | Sensing element + small PCB behind the grille | Dark cavity floor, dark-teal inner PCB, muted ceramic humidity-sensor block, small dark IC (faintly visible through slots) |
| Pins | 4 leads, 2.54 mm pitch (3 used on bare sensor: VCC, DATA, GND; 4th NC) | 4 gold leads at x = −3.81, −1.27, +1.27, +3.81 (relative to housing), 2.54 mm pitch, exiting moulded bosses on the +Y (back) edge at z = 1.55 |
| Pin-1 cue | Pin-1 mark on body | White square pad + "PIN1" legend above pin 1 on the back face; small white dot on the grille border at the pin-1 corner |
| Markings | "DHT11" moulded/printed on the housing | Bold white "DHT11" + small "AOSONG" wordmark on the front (−Y) face |
| Mounting | Variants carry a mounting tab / ear with a hole | −X moulded ear, 1.25 mm protrusion, with vertical through-hole (r = 0.32 mm) |
| Other moulding | Parting seam, small standoffs | Darker inset base skirt forming a seam line at z = 1.15 mm; 4 small round feet under the corners |

---

## 2. Iteration log

### Inherited state (interrupted previous attempt)
Inspected `generate.py`, stale `stats.json` (16:27), and `shots/*.png` (`iso.png`/`front.png` 16:34, `top.png`/`back.png` 16:27; `model.glb` 184,776 B vs stale stats 224,032 B — run had been killed mid-render).

Defects found:
- **D1 — bbox not centred:** min X = −9.0, max X = +7.75; min Y = −6.1, max Y = +7.46 (16.75 × 13.56 × 5.66 mm). Mounting tab and pins pushed the bbox off-centre; stats were stale.
- **D2 — mounting ear hole nearly broke through:** ear protruded only 1.25 mm with a 0.34 mm-radius axial hole, leaving a 0.33 mm wall that read as a notch rather than a hole.
- **D3 — back "PIN1" legend unverified / unreadable** in the inherited back render (showed only a thin white bar next to the pad).
- **D4 — flat housing without a body seam;** only the grille-plate edge suggested a parting line.
- **D5 — cavity read as a featureless black void** (no internal depth cues).
- **D6 — no `qa.md`.**

### Iteration 1 (rewrite of `generate.py`, run + inspect all 4 shots)
Changes:
- Re-laid out housing at 15.0 × 11.6 mm (radius 1.05, 3-seg rim bevel), added darker inset base skirt (`DHT11_Blue_Dark`) for a moulded seam line, kept 4 small feet.
- Added automatic `centre_model()` at end of `build()`: shifts every model object so the overall bbox is centred on X/Y with min Z = 0.
- Grille: 4 × 5 slots (2.36 × 1.24 mm openings, 0.86 / 0.66 mm ribs, 0.16 mm cutter bevel) cut through a 14.72 × 11.32 mm lighter-blue plate (0.14 mm inset seam). Cavity hollowed with boolean (13.2 × 9.8 mm), floor + inner PCB + ceramic sensor + IC inside.
- Pins: 4 tapered gold leads (0.66 × 0.44 → 0.42 × 0.25 mm) at 2.54 mm pitch, protruding 1.40 mm from bosses on the +Y face at z = 1.55.
- Mounting ear redesigned: 1.25 mm protrusion, vertical through-hole r = 0.32 mm, 0.305 mm walls both sides, embedded 0.40 mm into the shell.
- Markings: "DHT11" (2.45 mm, bold offset) + "AOSONG" (0.95 mm) on front; white 1.25 mm square pad + "PIN1" (1.00 mm, rotated to face +Y) above pin 1 on back; small white pin-1 dot on the grille border.
- Result: bbox X ±8.12, Y ±6.55, Z 0..5.74 (16.25 × 13.09 × 5.74 mm), 6,026 tris, 208,488 B. All four renders inspected.

Defects logged in iteration 1:
- **D7 — inner ceramic sensor block too bright** in `top.png`: two beige rectangles popped out of the vent slots, and the inner PCB looked a little light for a vent cavity.
- **D8 — markings slightly too proud:** front text (0.085 mm proud) left small white slivers along the bottom edge of `top.png`.
- **D9 — pin-1 dot slightly large/bright** (r = 0.28 mm).

### Iteration 2 (final)
Changes:
- Muted inner PCB colour `#10352E → #0C2A25` and ceramic block `#BDB296 → #8E8672`, shrunk block to 1.70 × 2.50 × 0.26 mm and lowered its top so it is only faintly visible.
- Reduced marking protrusion to 0.07 mm (`TEXT_EXTRUDE = 0.08`), lowered pad to 0.06 mm proud, shrank pin-1 dot to r = 0.25 mm / 0.035 mm proud.
- Re-ran; inspected all four fresh PNGs.

Defects in iteration 2 renders: none blocking. Remaining cosmetic notes are listed under limitations.

---

## 3. Final checklist

| Check | Result |
|---|---|
| Blue plastic housing ~15.5 × 12 × 5.5 mm, rounded corners, flat on bench | ✅ 15.0 × 11.6 mm footprint, 5.72 mm total height, corner r = 1.05 mm, base Z = 0 |
| Two-tone blue (darker body/skirt vs lighter grille plate) | ✅ `#1A5FC4` housing, `#144A9E` skirt/bosses/feet, `#3F8FEA` grille plate |
| Signature grid of vent slots covering most of face, thin ribs, inner cavity | ✅ 4 × 5 recessed slots, rounded openings, 0.86/0.66 mm ribs, dark hollowed cavity with PCB/sensor hints |
| Moulded "DHT11" marking + pin-1 indicator | ✅ bold white "DHT11" + "AOSONG" front; back pad + readable "PIN1"; top border pin-1 dot |
| Seam line; tiny corner feet/tabs | ✅ inset base skirt seam at z = 1.15 mm; 4 round feet; −X mounting ear with through-hole |
| 4 pins at 2.54 mm pitch on +Y edge near base, gold/silver | ✅ x = −3.81 / −1.27 / +1.27 / +3.81 (housing frame), z = 1.55, gold, on dark-blue bosses, 1.40 mm protrusion |
| Named materials | ✅ 8 Principled materials (see stats) |
| Bevels / smooth cylinders | ✅ bevelled shell, plate, slots, ear, bosses, feet, pins; smooth-by-angle shading |
| Bbox centred on X/Y, base Z = 0 | ✅ min [−8.12, −6.55, 0.00], max [+8.12, +6.55, 5.72] |
| Size within 15 × 12 × 6 mm ± 2 mm | ✅ 16.25 × 13.09 × 5.72 mm (diff +1.25, +1.09, −0.28) |
| Triangles 5k–25k | ✅ 6,026 |
| GLB ≤ 500 KB | ✅ 208,480 B (203.6 KiB) |
| No cameras / lights / textures in GLB | ✅ 0 cameras, 0 images, 0 textures; 25 nodes, 25 meshes; only `KHR_materials_clearcoat` |
| Shots rendered from re-imported GLB | ✅ `shots/iso.png`, `front.png`, `top.png`, `back.png` |
| Folder completeness | ✅ `generate.py`, `model.glb`, `stats.json`, `shots/*.png`, `qa.md` |

### Final stats (from `stats.json`, measured on the re-imported GLB)

| Metric | Value |
|---|---|
| Size (mm) | **16.25 × 13.09 × 5.72** (X × Y × Z) |
| Bbox min / max (mm) | [−8.12, −6.55, 0.00] / [+8.12, +6.55, 5.72] |
| Expected / diff / tolerance | 15 × 12 × 6 / +1.25, +1.09, −0.28 / ±2.0 → **within tolerance** |
| Triangles | **6,026** |
| Objects / meshes | 25 / 25 |
| GLB size | **208,480 bytes** (≈ 203.6 KiB) |
| Materials | `DHT11_Blue_Housing`, `DHT11_Blue_Grille`, `DHT11_Blue_Dark`, `DHT11_Cavity_Dark`, `DHT11_Inner_PCB`, `DHT11_Sensor_Ceramic`, `DHT11_Pin_Gold`, `DHT11_Marking_White` |

---

## 4. Honest limitations

1. **Asymmetric protrusions shift the housing off the origin:** the overall bbox is centred (per manager plan), which puts the housing centre at (+0.625, −0.655) mm in world space. Pin tips therefore land at x ≈ −3.19, −0.65, +1.90, +4.45 mm, y = +6.55 mm, z = 1.55 mm, close to (but not exactly on) the Breadbox pin dots at x = −5, 0, +5, y = 6, z = 0.
2. **Pins are shortened to fit the bbox budget:** they protrude 1.40 mm instead of the ~3–4 mm on a real loose DHT11; they read clearly as a 4-pin header in top/back/iso views but are stubbier than the real part.
3. **Housing is 15.0 × 11.6 mm, slightly smaller than the real 15.5 × 12 mm,** to keep the total bbox (with ear and pins) within the ±2 mm tolerance of 15 × 12 × 6 mm. Total footprint is 16.25 × 13.09 mm.
4. **"AOSONG" is a stylistic addition** (the real manufacturer name); the brief only required "DHT11". Text is painted white geometry, not a true recessed moulded-in relief.
5. **Inner cavity detail is suggestive, not a real sensor replica:** the ceramic block and IC are simple primitives visible through a few slots; the cavity floor is a closed dark box rather than a fully modelled internal assembly.
6. **Tiny white slivers of the front marking can be seen along the bottom silhouette in the orthographic `top.png`** because the text sits 0.07 mm proud of the housing face — a normal embossed-text effect, not a geometry error.
7. **No UVs/textures and no bottom-face detail beyond the four feet and skirt;** the underside is not shown in the standard QA views.
8. **Screenshots are EEVEE studio renders of the re-imported GLB;** final in-app appearance depends on the Breadbox Three.js lighting and material cloning.

---

## 5. Verdict

**PASS** — all manager gates relevant to this folder are met: complete artifacts, bbox centred on X/Y with base Z = 0 and within ±2 mm of the 15 × 12 × 6 mm target, 6,026 triangles (5k–25k), 208 KB GLB (≤ 500 KB), no cameras/lights/textures, and all four re-imported-GLB renders show an unmistakable blue DHT11 with a 4 × 5 vent grid, two-tone housing, seam, mounting ear with through-hole, "DHT11" marking, pin-1 cues and four gold pins on bosses.
