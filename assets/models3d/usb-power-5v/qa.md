# QA — USB 5V Power Adapter (`usb-power-5v`)

- **Batch:** batch-03 · **Archetype:** `usb_adapter`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense` (PWR status LED)

## Stats (from re-imported GLB)
- Size: **36.0 × 36.98 × 25.71 mm** vs target [36, 36, 26] mm → diff [0.0, 0.98, -0.29] mm · within tolerance: **True**
- Triangles: **9856** · GLB: **385 KB** · objects: 18
- Materials: ANIM_Sense_Mat, Adapter_White, Ink_#22242A, Ink_#4A4D55, Prong_Hole, Prong_Metal, USB_Contact, USB_Dark, USB_Shell, USB_Tongue
- GLB hygiene: 0 cameras, 0 lights, 0 textures/images

## Sub-agent visual QA

**Iteration 1 (baseline):** defects found
- Bbox failed: 33.84 × 35.3 × 23.18 mm vs target 36 × 36 × 26 mm.
- Metal prongs were buried inside the white body (never visible from any angle).
- USB port was a plain grey block with no opening, tongue or contacts.
- `5V 2A` label was tiny and clipped at the front top edge; `ANIM_Sense` was a floating blue bar on the top face.

**Fixes (via `batch-03/tweaks.py`):** rebuilt 36 × 28 × 25.5 mm rounded white adapter brick; two NEMA blades with tip holes protrude from the rear (+Y) to complete the 36 mm Y extent; detailed USB-A receptacle on the front (metal frame, dark cavity, light tongue, four gold contacts); readable `5V 2A` on both the top (6.0 mm bold) and front (2.4 mm bold) plus `USB POWER ADAPTER` and `100-240V~ 50/60Hz`; flush blue `PWR` LED carrying `ANIM_Sense`.

**Final inspection (iterations 1–2):** top view shows both prongs, USB-A port reads clearly as a socket, `5V 2A` is large and legible on top and front, no clipped text or floating geometry; bbox now within tolerance on all axes. **Verdict: PASS.**

## Limitations
- Prongs point toward the back (+Y), so they are visible in top/back views but hidden behind the body in the iso/front views; blade length is 8.4 mm (vs ~16 mm real) to stay inside the 36 mm Y target.
- USB-A cavity is layered geometry (frame + dark plate + tongue + contacts) rather than a boolean recess.
- `ANIM_Sense` is a small PWR indicator LED on the top face; adapter internals are not modeled.
