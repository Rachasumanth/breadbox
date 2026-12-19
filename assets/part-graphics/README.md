# Wiring graphics — top & bottom component illustrations

Transparent-background top and underside graphics for all **100 catalog parts**, used by the 2D WIRE canvas (`apps/web/src/wire2d/Wire2D.tsx`).

## Assets

- `apps/web/public/parts/top/<part-id>.webp` — 100 top-down illustrations
- `apps/web/public/parts/bottom/<part-id>.webp` — 100 underside illustrations
- `manifest.json` — per-part canvas size, footprint size, port layout, source (`agy-nano-banana-3` or `blender-glb-ortho`), bytes and raw dimensions
- Total payload: ~2.4 MB (512 px max edge, WebP q90, alpha preserved)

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

Every catalog pin is listed exactly once — enforced by `wire2d.test.ts`.

## Canvas alignment

Each WebP canvas is generated with the **same aspect ratio as the part's `footprintSize()`** and the trimmed object is centered with a 6% transparent margin. `Wire2D` renders it at `x=-w/2, y=-h/2, width=w, height=h`, so top and bottom graphics share identical pin coordinates. Wires, labels and hit targets stay aligned in both views.

## View toggle

- HUD segmented control: **Top / Bottom** (`data-testid="wiring-view-top|bottom"`, persisted in `localStorage` key `breadbox-wiring-view-side`).
- Keyboard shortcut: **B** (when not typing in an input).
- The label reads `TOP VIEW` / `BOTTOM VIEW`. Wires and pin connections are unchanged when flipping.
- If an asset is missing, that component falls back to the old vector `FootprintBody` without breaking wiring.

## How the images were produced

1. **Primary — local `agy` CLI (Nano Banana / `gemini-nano-banana-3`)**, 10 parallel workers across the eligible local agy profiles, using the existing `/parts/<id>.webp` thumbnails as references and explicit edge/order port instructions.
   - 21 components completed with both top and bottom faces = **42 Nano Banana images**.
   - The remaining agy profiles were either ineligible or hit the 5-hour image-generation quota (`RESOURCE_EXHAUSTED 429`) mid-run.
2. **Quota fallback — Blender 5.2 headless orthographic renders** of the catalog GLB models (`assets/models3d/<id>/model.glb`) for the remaining 79 components = **158 images**:
   - transparent film (`RGBA`, alpha 0 background),
   - straight-down top camera and straight-up bottom camera (underside mirrored horizontally so left/right ports stay aligned with the top view and pin anchors),
   - 640×640 source, then trimmed and fitted to the footprint canvas.
3. Post-processing (`PIL`): trim alpha, center on footprint-aspect canvas, resize to 512 px max edge, save WebP q90, write `manifest.json` and QA contact sheets.

To re-run Nano Banana for the fallback parts after the quota resets, use the same port layout + reference prompts; replace the corresponding `top/<id>.webp` / `bottom/<id>.webp` and update `manifest.json` source fields.

## Verification

- `apps/web/src/wire2d/partGraphics.test.ts` — 100/100 parts have top + bottom assets, aspect ratio matches footprint, manifest/file bytes agree, every part has a port layout.
- `apps/web/src/wire2d/wire2d.test.ts` — every pin has a unique anchor; port layouts cover every catalog pin exactly once.
- `tests/e2e/wiring-graphics.spec.ts` — browser test: all four starter parts load top assets, toggle to bottom assets (all 200 OK), wire `TT motor M+/M- → L298N OUT1/OUT2` while in bottom view, flip back with `B`, wires persist.
