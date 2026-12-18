# QA — 5 V single-channel relay module with optocoupler (`relay-module-5v`)

**Agent:** A10 (Wave 2) · **Folder:** `assets/models3d/relay-module-5v/` · **Date:** 18 Dec 2026
**Verdict:** **PASS** (GLB 399.8 KB ≤ 900 KB, 11,880 tris, bbox 50.0 × 26.0 × 17.85 mm within ±2.0 mm, all 4 renders inspected)

---

## 1. Reference facts (classic blue 1-channel 5 V relay board)

| Item | Real component / brief | Model implementation |
|---|---|---|
| PCB | Blue, ~50 × 26 × 1.6 mm, rounded corners, 4 corner mounting holes (~2.5 mm) | 50 × 26 × 1.6 mm rounded prism (R 2.5 mm), 4 × Ø2.5 mm bores with copper annuli at (±22.8, ±10.9) |
| Relay | Songle SRD-05VDC-SL-C sugar-cube, ~19.2 × 15.5 × 15.2 mm, blue body, raised top, white printed label | Blue body (flange 19.2 × 15.5 × 3.4, body 18.5 × 14.8 × 12.3, raised top 16.8 × 13.2, side latch tabs), white label plate 15.6 × 9.4 mm with `SONGLE`, `SRD-05VDC-SL-C`, `10A 250VAC`, `5VDC`; front side print with same markings |
| Relay legs | 5 bottom pins | 5 silver pins peeking under flange + 5 solder pads |
| Screw terminal | 3-pin blue block ~10 mm tall on +X edge, 3 silver screw heads, wire entry holes on +X face | Blue block 10 × 18 × 10.5 mm at (19.5, 0), 3 recessed silver screw heads with cross slots at y = +6 / 0 / −6, 3 wire holes on +X face + inner −X holes with clamp plates, top and side separator grooves |
| Control header | 3-pin male header on +Y edge at x = −18 / −12 / −6, black base, silver pins | Black 3-position base 16 × 2.6 × 2.6 mm at y = 11, 3 silver pins 0.66 × 0.66 × 6.2 mm at (−18, 11), (−12, 11), (−6, 11) |
| Optocoupler | DIP-4 black IC with pin-1 dot | Black 4.4 × 6.2 × 3.3 mm body at (6.6, −6.5), 4 gull-wing legs, white dot, `817` mark |
| Transistor | SOT-23 | Black 2.9 × 1.3 × 1.0 mm body at (11.3, 3.2), 3 legs, `J3Y` mark |
| Flyback diode | Axial diode with silver band | Black cylinder Ø2.0 × 4.0 mm at (5.6, −1.0) with silver cathode band, bent leads, pads |
| Resistors | SMD resistors | 5 × 0805-style chips (`102`, `472`, `103`, `221`, `331`) with silver end caps |
| LEDs | Red power, green indicator | Red LED at (4.1, 10.5), green LED at (9.0, 10.5): flange + 3 mm body + dome, emissive |
| Capacitor | Small electrolytic | Ø4.3 × 4.4 mm black sleeve at (4.7, 3.2), silver top, cross vent, polarity stripe |
| Jumper | Blue 2-pin jumper + black shunt | Blue 2.7 × 5.4 mm base at (12.8, 9.95), 2 silver pins, black shunt (pins end inside the shunt) |
| Silkscreen | `5V RELAY`, `1 Channel`, `High/Low Level Trigger`, pin labels | White flat decals on PCB top: `5V RELAY`, `1 Channel`, `High/Low Level Trigger`, `VCC`, `GND`, `IN`, `NO`, `COM`, `NC`, `PWR`, `LED` |
| Materials | Named Principled materials | 19 named materials: `PCB_Blue`, `Relay_Blue`, `Relay_Blue_Dark`, `Relay_Label_White`, `Relay_Label_Ink`, `Silkscreen_White`, `Terminal_Blue`, `Metal_Silver`, `Metal_Steel_Dark`, `Metal_Pad_Gold`, `Plastic_Black`, `IC_Black`, `Resistor_Black`, `IC_Marking_Grey`, `Diode_Black`, `LED_Red`, `LED_Green`, `Capacitor_Sleeve`, `Jumper_Blue` |

Breadbox pin alignment: COM (20, 6), NO (20, 0), NC (20, −6) under terminal screws; VCC (−18, 10), GND (−12, 10), IN (−6, 10) at header pins.

---

## 2. Iteration log

### Iteration 0 — inherited interrupted attempt (inspected, not accepted)
- State on disk: `model.glb` 1,287,024 bytes (stale `stats.json` reported 1,835,792 bytes / 49,272 tris / 121 objects), 19 materials, 121 nodes, 34,292 tris in the newer GLB; `top.png`/`back.png` were stale renders from the earlier 49k-tri build; no `qa.md`.
- Defects found by inspecting the existing GLB and shots:
  1. **Over budget:** 1.29–1.84 MB vs 900 KB hard cap; 121 separate objects with 402 accessors (102 KB JSON) and `TEXCOORD_0` on every primitive.
  2. **Text-heavy:** extruded text meshes alone were ~742 KB (60% of the binary); `Side_Model`/`Lbl_Model` 2,048 tris each, `Silk_Trigger` 2,104 tris.
  3. **Silkscreen crowding:** `High/Low Level Trigger` sat ~0.3 mm under `5V RELAY` (visually touching in iso/top); `5V RELAY` left edge nearly touched the bottom-left mounting ring.
  4. **Label spacing:** `NO` label only 0.1 mm from the terminal block and 0.15 mm from the jumper; jumper base overlapped the NO label zone.
  5. **Stale shots:** top/back renders did not correspond to the current GLB (old jumper pins poked through the shunt in the stale top view).
  6. **Excess geometry:** 2-segment bevels on every primitive, 28–32-vert cylinders/rings, 28×14 LED spheres, 28-vert boolean cutters.

### Iteration 1 — optimised rebuild
- Rewrote `generate.py`:
  - Lightweight local helpers: single-segment bevels, 8–24-vert cylinders, 16-vert boolean cutters, 16-seg rings.
  - Text converted to **flat (zero-extrude) single-sided decal meshes** lifted 0.08 mm above the surface; curve `resolution_u` 1–3 (hero label res 2–3, tiny markings res 1).
  - All meshes **merged by material** (19 objects / 19 materials) and all UV layers + colour attributes stripped before export.
  - Layout fixes: `5V RELAY` moved to (−13.2, −9.55) at 2.6 mm, `1 Channel` to (−1.9, −9.55) at 1.85 mm, `High/Low Level Trigger` to (−12.6, −11.9) at 1.25 mm; `NO/COM/NC` moved to x = 13.35 with NO/NC at y = ±5.85; jumper moved to y = 9.95.
- Result: 331,976 bytes, 9,232 tris, 19 objects, bbox 50 × 26 × 17.85.
- Inspection of all four new PNGs: layout and legibility good, no blocking visual defects, but 9,232 tris was just below the 10k floor and small text / hero bevels could be crisper.

### Iteration 2 — quality re-spend (final)
- Changes: hero label and side print text raised to `resolution_u = 3`; resistor/IC/pin-label silkscreen raised to res 2; relay body and terminal block 2-segment bevels; relay flange/top and PCB corner arcs raised to 6/8 segments; screws 24 verts, wells 20 verts, wire holes 16 verts; LEDs 24-seg bodies + 24×10 domes; capacitor 24 verts; relay and header pins got small chamfers; jumper shunt 2-segment bevel.
- Result: **409,412 bytes (399.8 KB), 11,880 tris, 19 objects**.
- Inspection of all four fresh PNGs (iso, front, top, back) plus 2× crops of the relay label, right-hand support area, terminal, and front side print:
  - Relay top label `SONGLE / SRD-05VDC-SL-C / 10A 250VAC / 5VDC` crisp and readable in iso + top; side print crisp in iso + front.
  - Silkscreen `5V RELAY`, `1 Channel`, `High/Low Level Trigger` cleanly separated, no overlap with mounting rings or relay flange.
  - Terminal: 3 recessed silver cross-head screws, top/side grooves, wire entry holes visible on +X face in iso and −X face in back.
  - Header: 3 silver pins upright, VCC/GND/IN labels aligned beneath; jumper shunt clean with no pins poking through.
  - Opto `817` + dot, transistor `J3Y`, diode with silver band, resistor codes `102/472/103/221/331`, cap vent, red/green LEDs all legible.
  - Back view: terminal rear holes, header pins and relay legs read correctly; no missing faces or flipped text (text mirrored from behind is expected).
- Defects remaining: none blocking (see limitations).

---

## 3. Final checklist (manager checklist for Relay)

- [x] Blue PCB 50 × 26 mm with rounded corners and 4 corner mounting holes
- [x] Blue Songle SRD-05VDC-SL-C sugar-cube relay with white label (`SONGLE`, `SRD-05VDC-SL-C`, `10A 250VAC`, `5VDC`) on top and front side
- [x] 5 relay bottom legs + solder pads visible
- [x] 3-pin blue screw terminal on +X edge, chunky (~10.5 mm), 3 silver screw heads, wire entry holes on +X face, NO/COM/NC labels
- [x] 3-pin male header on +Y edge at x = −18 / −12 / −6, black base, silver pins, VCC/GND/IN labels
- [x] 4-pin optocoupler DIP-4 (black IC, dot, `817`)
- [x] SOT-23 transistor (`J3Y`)
- [x] Flyback diode with silver band
- [x] SMD resistors (5, with codes)
- [x] Red power LED + green indicator LED, with PWR/LED silkscreen
- [x] Small electrolytic capacitor
- [x] Blue 2-pin jumper with black shunt
- [x] White silkscreen: `5V RELAY`, `1 Channel`, `High/Low Level Trigger`, pin labels
- [x] Named materials (19)
- [x] Bevels + smooth cylinders; no z-fighting or missing faces in any of the 4 shots
- [x] GLB re-imported by `finalize()` for shots and stats; no cameras/lights/textures/UVs

---

## 4. Final stats (from re-imported `model.glb`, `stats.json`)

| Metric | Value | Budget | Status |
|---|---|---|---|
| Size (X × Y × Z) | 50.0 × 26.0 × 17.85 mm | 50 × 26 × 19 ± 2.0 mm | PASS (diff 0.0 / 0.0 / −1.15 mm) |
| Bounding box | min (−25, −13, 0), max (25, 13, 17.85) | base Z = 0, centred X/Y | PASS |
| Triangles | 11,880 | 10,000–45,000 | PASS |
| GLB size | 409,412 bytes (399.8 KB) | ≤ 900 KB hard | PASS |
| Objects / meshes | 19 (merged by material) | — | PASS |
| Materials | 19 named | — | PASS |
| Vertices / accessors | 13,324 exported vertices (8,561 pre-split), 56 accessors | — | — |
| GLB JSON / binary | 18.9 KB / 390.5 KB | — | — |
| Primitive attributes | `POSITION`, `NORMAL` only (no UVs) | no textures | PASS |
| Cameras / lights / images / textures | 0 / 0 / 0 / 0 | none | PASS |
| Extensions | `KHR_materials_clearcoat`, `KHR_materials_emissive_strength` | standard glTF | PASS |
| Renders | `shots/iso.png`, `front.png`, `top.png`, `back.png` | 4 fresh shots | PASS |

Build command: `blender -b --python assets/models3d/relay-module-5v/generate.py` (Blender 5.2.2 LTS, ~17 s).

---

## 5. Honest limitations

1. **Height is 17.85 mm, not 19 mm** (1.15 mm under catalog target, inside the ±2.0 mm tolerance). Built to the real PCB (1.6) + relay (≈15.2–16.2) stack rather than padding; adding a taller standoff/label would have been artificial.
2. **Pin pitch is 6 mm, not 2.54 mm**, for both header and terminal, to line up with Breadbox's catalog pin coordinates (VCC/GND/IN at x = −18/−12/−6; COM/NO/NC at y = 6/0/−6). A real board uses 2.54 mm header and 5.08 mm terminal pitch, so the header base and terminal block are wider than a physical unit.
3. **Text is flat single-sided geometry**, not extruded ink/print; 0.08 mm above the surface to avoid z-fighting. Materials export double-sided (`doubleSided: true`), so decals stay visible from any angle, but they have no thickness. `SONGLE` uses a generic bold Noto Sans, not the real script logotype.
4. **Terminal internals simplified**: wire entries are blind cylindrical bores with steel back discs and a silver clamp plate; screw heads are fixed with raised dark cross bars (no threads, no moving cage clamp, no through-hole to the opposite side).
5. **Relay is externally styled only**: no underside moulding, coil/contact markings on the sides beyond the front print, or separate base plate; legs are simple pins under the flange. Latches are simplified tabs.
6. **No PCB traces, vias, solder-mask texture or plated hole barrels**; mounting holes are plain bores with flat copper rings. LEDs are permanently emissive (always "on").
7. **Support parts are representative, not literal**: resistor codes, `817` optocoupler and `J3Y` transistor markings are typical values; capacitor has no printed rating; jumper shunt is fixed in the "on" position.
8. Emissive strength and clearcoat rely on `KHR_materials_emissive_strength` / `KHR_materials_clearcoat`; viewers without these extensions still render correct base colours, just flatter.

---

## 6. Artifacts

- `assets/models3d/relay-module-5v/generate.py` — procedural build script (Blender 5.2.2 LTS)
- `assets/models3d/relay-module-5v/model.glb` — 409,412 bytes, 11,880 tris, 19 meshes
- `assets/models3d/relay-module-5v/stats.json` — re-import stats
- `assets/models3d/relay-module-5v/shots/{iso,front,top,back}.png` — QA renders from the re-imported GLB
- `assets/models3d/relay-module-5v/qa.md` — this report

**Final verdict: PASS** — meets every hard gate (GLB ≤ 900 KB, 10k–45k tris, bbox within ±2 mm, no cameras/lights, all four shots inspected across two build iterations after the inherited attempt, no blocking visual defects).
