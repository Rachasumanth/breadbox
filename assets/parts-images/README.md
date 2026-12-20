# Parts showcase images (400 real IoT component photos/diagrams)

The Parts library and Welcome starter list show real component images instead of the old vector glyphs.

- `apps/web/public/parts/<part-id>.webp` — 400 optimised thumbnails (320 px long edge, white background): 100 core parts + 300 wave-3 parts.
- `prompts.json` — per-part image prompt manifest (400 parts, catalog order).
- `manifest.json` — generated image dimensions/bytes/prompt.
- `contact-sheet.png` — 10×10 QA sheet for the core 100; `wave3-contact-sheet-1..2.png` — QA sheets for the 300 wave-3 thumbnails.
- `scripts/parts-images-build.py` — trims white background, pads, resizes and writes WebP + manifest + contact sheet for the core 100.
- `scripts/wave3-graphics-build.py` — extracts the display panel from each wave-3 3-panel Nano Banana sheet, composites it on white, and writes the 300 wave-3 thumbnails (+ top/bottom wire-menu WebPs).

## How they were produced

- **Core 100 — 90 parts**: photoreal component images generated with the local `agy` CLI using its image generator. Because the image quota is small per account, most were generated as clean 3×3/4×4 product-photo grids (one prompt = 9–16 components) and split into cells, then trimmed. Single images were generated for the first parts.
- **Core 100 — 10 simple passives/mechanical parts** (`solar-panel-5v`, `resistor-1k`, `capacitor-100nf-ceramic`, `diode-1n4007`, `transistor-bc547`, `level-shifter-4ch`, `jumper-wires-dupont`, `breadboard-830-points`, `robot-chassis-2wd-kit`, `wheel-65mm-rubber`): taken from the project's own re-imported GLB QA iso renders (`assets/models3d/<id>/shots/iso.png`) so every one of the 100 parts has an image.
- **Wave-3 — 300 new IoT parts**: deterministic **code renders** of the 3D GLB models (`assets/models3d/<id>/model.glb`) via Blender headless (`scripts/wave3-render-code.py` + `scripts/wave3-graphics-build-code.py`): 3/4 orthographic iso render composited on white for `/parts/<id>.webp` (320 px), plus transparent orthographic top and underside renders fitted to footprint canvases for `/parts/top|bottom/<id>.webp` (512 px). See `assets/part-graphics/README.md`.
- Frontend: `PartThumb` in `apps/web/src/ui/glyphs.tsx` renders `/parts/<id>.webp` and falls back to the old `PartGlyph` SVG if an image fails to load.

To rebuild thumbnails from raw PNGs (kept outside the repo at `/tmp/opencode/parts-images/raw` during generation):

```bash
python3 scripts/parts-images-build.py --raw /path/to/raw-pngs
```
