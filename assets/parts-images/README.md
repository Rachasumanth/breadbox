# Parts showcase images (100 real IoT component photos/diagrams)

The Parts library and Welcome starter list show real component images instead of the old vector glyphs.

- `apps/web/public/parts/<part-id>.webp` — 100 optimised thumbnails (320 px long edge, white background, 666 KB total).
- `prompts.json` — per-part image prompt manifest (100 parts, catalog order).
- `manifest.json` — generated image dimensions/bytes/prompt; `contact-sheet.png` — 10×10 QA sheet.
- `scripts/parts-images-build.py` — trims white background, pads, resizes and writes WebP + manifest + contact sheet.

## How they were produced

- **90 parts**: photoreal component images generated with the local `agy` CLI using its image generator. Because the image quota is small per account, most were generated as clean 3×3/4×4 product-photo grids (one prompt = 9–16 components) and split into cells, then trimmed. Single images were generated for the first parts.
- **10 simple passives/mechanical parts** (`solar-panel-5v`, `resistor-1k`, `capacitor-100nf-ceramic`, `diode-1n4007`, `transistor-bc547`, `level-shifter-4ch`, `jumper-wires-dupont`, `breadboard-830-points`, `robot-chassis-2wd-kit`, `wheel-65mm-rubber`): taken from the project's own re-imported GLB QA iso renders (`assets/models3d/<id>/shots/iso.png`) so every one of the 100 parts has an image.
- Frontend: `PartThumb` in `apps/web/src/ui/glyphs.tsx` renders `/parts/<id>.webp` and falls back to the old `PartGlyph` SVG if an image fails to load.

To rebuild thumbnails from raw PNGs (kept outside the repo at `/tmp/opencode/parts-images/raw` during generation):

```bash
python3 scripts/parts-images-build.py --raw /path/to/raw-pngs
```
