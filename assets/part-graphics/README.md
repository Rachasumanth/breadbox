# Wiring graphics — top & bottom component illustrations

Transparent-background top and underside graphics for all **400 catalog parts**, used by the 2D WIRE canvas (`apps/web/src/wire2d/Wire2D.tsx`), plus white-background display thumbnails for the Parts library.

## Assets

- `apps/web/public/parts/<part-id>.webp` — 400 display thumbnails (320 px max edge, white background)
- `apps/web/public/parts/top/<part-id>.webp` — 400 top-down illustrations (512 px max edge, transparent)
- `apps/web/public/parts/bottom/<part-id>.webp` — 400 underside illustrations (512 px max edge, transparent)
- `manifest.json` — per-part canvas size, footprint size, port layout, source, bytes and raw dimensions
- `wave3-prompts.json` — prompts + reference paths + port layouts for the 300 wave-3 parts
- `wave3-catalog.json` — catalog snapshot (pins, bbox, summary) used to plan wave-3 layouts/prompts
- `wave3-qa-1..5.png` — visual QA contact sheets of the 300 wave-3 3-view sets
- `../../assets/parts-images/wave3-contact-sheet-1..2.png` — thumbnail contact sheets

## Port layout contract

`apps/web/src/wire2d/partPortLayouts.json` is the single source of truth for **where every electrical pin sits**:

```json
"l298n-module": {
  "top": ["12V", "GND", "5V"],
  "left": ["IN1", "IN2", "IN3", "IN4", "ENA", "ENB"],
  "right": ["OUT1", "OUT2", "OUT3", "OUT4"]
}
```

The same side/order map drives:

1. the illustration prompts (connectors are requested on those exact edges in that order), and
2. `computePinAnchors()` in `footprints.tsx`, so clickable pin dots and wire endpoints land on the drawn connectors.

Every catalog pin is listed exactly once — enforced by `wire2d.test.ts` for all 400 parts.

Wave-3 layouts are generated deterministically by `scripts/wave3-graphics-plan.py`:
- 0 pins → `{}`
- ≤8 pins → single header along the **bottom** edge (left → right)
- 9–24 pins → split evenly across **left** / **right** edges (top → bottom)
- >24 pins (large MCU boards) → split across **top / bottom / left / right** edges

## Canvas alignment

Each top/bottom WebP canvas is generated with the **same aspect ratio as the part's `footprintSize()`** and the trimmed object is centered with a 6% transparent margin. `Wire2D` renders it at `x=-w/2, y=-h/2, width=w, height=h`, so top and bottom graphics share identical pin coordinates. Wires, labels and hit targets stay aligned in both views.

## View toggle

- HUD segmented control: **Top / Bottom** (`data-testid="wiring-view-top|bottom"`, persisted in `localStorage` key `breadbox-wiring-view-side`).
- Keyboard shortcut: **B** (when not typing in an input).
- The label reads `TOP VIEW` / `BOTTOM VIEW`. Wires and pin connections are unchanged when flipping.
- If an asset is missing, that component falls back to the old vector `FootprintBody` without breaking wiring.

## How the images were produced

### Core 100 parts (wave 1–2)
1. **Primary — local `agy` CLI (Nano Banana / `gemini-nano-banana-3`)**, 10 parallel workers across eligible local profiles, using the existing `/parts/<id>.webp` thumbnails as references and explicit edge/order port instructions (42 images before the 5-hour image quota hit).
2. **Quota fallback — Blender 5.2 headless orthographic renders** of the catalog GLB models for the remaining 79 components (158 images), trimmed/fitted to the footprint canvas.

### Wave-3 (300 new IoT components) — all deterministic code renders
All 300 wave-3 parts ship **code-rendered** 2D graphics (Blender 5.2 headless renders of `assets/models3d/<id>/model.glb`), so every wave-3 part has the same rendering style with zero AI-image dependency:

1. `scripts/wave3-graphics-plan.py` generates the canonical port layouts + footprint sizes (mirroring `footprintSize()` in `footprints.tsx`). Wave-3 board footprints are sized in the custom map for readable multi-header pin anchors.
2. `scripts/wave3-render-code.py` (run with `blender -b --python ... -- --out /tmp/opencode/wave3-code --shard i/n`) imports each GLB and renders three transparent-film RGBA PNGs:
   - `top/<id>.png` — straight-down orthographic top view,
   - `bottom/<id>.png` — straight-up orthographic underside, horizontally mirrored so left/right ports align with the top view,
   - `iso/<id>.png` — 3/4 orthographic studio view for the display thumbnail.
3. `scripts/wave3-graphics-build-code.py` trims/fits the top/bottom renders onto the footprint-aspect transparent canvas (512 px WebP q90, 6% margin), composites the iso render on white (320 px WebP q86 display thumbnail), updates `manifest.json`, `assets/parts-images/manifest.json`, `prompts.json` and regenerates the wave-3 QA sheets (`wave3-qa-1..5.png`, `wave3-contact-sheet-1..2.png`).
4. `scripts/wave3-graphics-verify.py --renders /tmp/opencode/wave3-code` checks all 300 parts (renders, thumbnails, top/bottom WebPs, aspect ratio, alpha, manifest bytes, port-layout pin coverage).

To regenerate wave-3 assets:

```bash
python3 scripts/wave3-graphics-plan.py
python3 scripts/wave3-render-code.py   # via: blender -b --python scripts/wave3-render-code.py -- --out /tmp/opencode/wave3-code
python3 scripts/wave3-graphics-build-code.py
python3 scripts/wave3-graphics-verify.py --renders /tmp/opencode/wave3-code
```

Optional AI-sheet tooling is kept for future use (`scripts/wave3-graphics-plan-groups.py`, `wave3-graphics-run.py`, `wave3-graphics-build.py`, `wave3-graphics-import-groups.py`, and `GEMINI-WEB-PROMPTS.md` for Gemini Web), but the shipped wave-3 assets are all code renders.

## Verification

- `apps/web/src/wire2d/partGraphics.test.ts` — 400/400 parts have display thumbnail + top + bottom assets, aspect ratio matches footprint, manifest/file bytes agree, every part has a port layout.
- `apps/web/src/wire2d/wire2d.test.ts` — every pin has a unique anchor; port layouts cover every catalog pin exactly once.
- `tests/e2e/wiring-graphics.spec.ts` — browser test: all four starter parts load top assets, toggle to bottom assets (all 200 OK), wire `TT motor M+/M- → L298N OUT1/OUT2` while in bottom view, flip back with `B`, wires persist.
- `npx tsx scripts/catalog-qa.ts --strict` — 400/400 parts with thumbnails, top/bottom footprints and 400 verified GLBs.
