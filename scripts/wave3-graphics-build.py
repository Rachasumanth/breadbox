#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Post-process wave-3 Nano Banana 3-panel sheets into web-ready assets.

For each raw sheet in /tmp/opencode/wave3-graphics/raw/<id>.png:
  - LEFT panel  -> apps/web/public/parts/<id>.webp          (320 px display thumb, white bg)
  - MIDDLE panel -> apps/web/public/parts/top/<id>.webp     (512 px, footprint aspect, transparent)
  - RIGHT panel  -> apps/web/public/parts/bottom/<id>.webp  (512 px, footprint aspect, transparent)

Also updates assets/part-graphics/manifest.json, assets/parts-images/manifest.json
and assets/parts-images/prompts.json, and writes QA contact sheets.
"""
import argparse
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wave3_graphics_lib import split_sheet  # noqa: E402

RAW_DIR = '/tmp/opencode/wave3-graphics/raw'
PUBLIC_PARTS = os.path.join(ROOT, 'apps/web/public/parts')
PROMPTS = os.path.join(ROOT, 'assets/part-graphics/wave3-prompts.json')
CATALOG = os.path.join(ROOT, 'assets/part-graphics/wave3-catalog.json')
GRAPHICS_MANIFEST = os.path.join(ROOT, 'assets/part-graphics/manifest.json')
PARTS_IMG_MANIFEST = os.path.join(ROOT, 'assets/parts-images/manifest.json')
PARTS_IMG_PROMPTS = os.path.join(ROOT, 'assets/parts-images/prompts.json')
QA_DIR = os.path.join(ROOT, 'assets/part-graphics')
PARTS_IMG_DIR = os.path.join(ROOT, 'assets/parts-images')
SOURCE = 'agy-nano-banana-3'


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def build_thumb(panel, dst, max_side=320, pad_frac=0.07):
    """White-background display thumbnail (mirrors scripts/parts-images-build.py)."""
    rgba = Image.fromarray(panel, 'RGBA')
    bg = Image.new('RGBA', rgba.size, (255, 255, 255, 255))
    bg.alpha_composite(rgba)
    im = bg.convert('RGB')
    arr = np.asarray(im).astype(np.int16)
    mask = (arr.min(axis=2) < 236) | ((arr.max(axis=2) - arr.min(axis=2)) > 22)
    ys, xs = np.where(mask)
    if len(xs) == 0:
        raise ValueError('no foreground in display panel')
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    w, h = im.size
    margin = int(max(x1 - x0, y1 - y0) * 0.025)
    x0, y0 = max(0, x0 - margin), max(0, y0 - margin)
    x1, y1 = min(w, x1 + margin), min(h, y1 + margin)
    crop = im.crop((x0, y0, x1, y1))
    cw, ch = crop.size
    canvas = Image.new('RGB', (cw + int(cw * 2 * pad_frac), ch + int(ch * 2 * pad_frac)), (255, 255, 255))
    canvas.paste(crop, ((canvas.width - cw) // 2, (canvas.height - ch) // 2))
    scale = max_side / max(canvas.size)
    if scale < 1:
        canvas = canvas.resize((max(1, round(canvas.width * scale)), max(1, round(canvas.height * scale))), Image.LANCZOS)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    canvas.save(dst, 'WEBP', quality=86, method=6)
    return {'width': canvas.width, 'height': canvas.height, 'bytes': os.path.getsize(dst)}


def build_footprint(panel, dst, fp, max_edge=512, margin_frac=0.06):
    """Trimmed transparent panel fitted onto the footprint-aspect canvas."""
    h, w = panel.shape[:2]
    fw, fh = fp['w'], fp['h']
    if fw >= fh:
        cw = max_edge
        ch = max(1, round(max_edge * fh / fw))
    else:
        ch = max_edge
        cw = max(1, round(max_edge * fw / fh))
    avail_w = cw * (1 - 2 * margin_frac)
    avail_h = ch * (1 - 2 * margin_frac)
    scale = min(avail_w / w, avail_h / h)
    nw = max(1, round(w * scale))
    nh = max(1, round(h * scale))
    im = Image.fromarray(panel, 'RGBA').resize((nw, nh), Image.LANCZOS)
    canvas = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
    canvas.alpha_composite(im, ((cw - nw) // 2, (ch - nh) // 2))
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    canvas.save(dst, 'WEBP', quality=90, method=6)
    return {
        'width': cw, 'height': ch, 'bytes': os.path.getsize(dst),
        'sourceWidth': w, 'sourceHeight': h,
    }


def make_qa_sheets(ids, prompts, per_sheet=60, cols=6):
    """Grid of (display | top | bottom) per part for visual QA."""
    try:
        f_title = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 24)
        f_id = ImageFont.truetype('/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Regular.ttf', 11)
    except Exception:
        f_title = f_id = ImageFont.load_default()
    cw, ch = 430, 148
    pad, head = 10, 48
    paths = []
    for si in range(0, len(ids), per_sheet):
        chunk = ids[si:si + per_sheet]
        rows = (len(chunk) + cols - 1) // cols
        W = cols * cw + (cols + 1) * pad
        H = head + rows * ch + (rows + 1) * pad
        sheet = Image.new('RGB', (W, H), '#F4F4F2')
        d = ImageDraw.Draw(sheet)
        d.text((pad, 12), f'Breadbox wave-3 2D graphics QA — sheet {si // per_sheet + 1} ({chunk[0]} … {chunk[-1]})', font=f_title, fill='#1A1A1A')
        for idx, pid in enumerate(chunk):
            col, row = idx % cols, idx // cols
            x = pad + col * (cw + pad)
            y = head + pad + row * (ch + pad)
            d.rounded_rectangle((x, y, x + cw, y + ch), radius=8, fill='#FFFFFF', outline='#D8D8D2')
            # display (white bg)
            try:
                im = Image.open(os.path.join(PUBLIC_PARTS, f'{pid}.webp')).convert('RGB')
                im.thumbnail((132, 104), Image.LANCZOS)
                sheet.paste(im, (x + 8 + (132 - im.width) // 2, y + 6 + (104 - im.height) // 2))
            except Exception:
                pass
            # top / bottom on a subtle checker
            for k, side in enumerate(('top', 'bottom')):
                try:
                    im = Image.open(os.path.join(PUBLIC_PARTS, side, f'{pid}.webp')).convert('RGBA')
                    im.thumbnail((132, 104), Image.LANCZOS)
                    bx = x + 150 + k * 140
                    by = y + 6
                    d.rectangle((bx, by, bx + 132, by + 104), fill='#ECECE7')
                    sheet.paste(im, (bx + (132 - im.width) // 2, by + (104 - im.height) // 2), im)
                except Exception:
                    pass
            d.text((x + 8, y + ch - 22), f'{pid[:36]}', font=f_id, fill='#55554F')
        out = os.path.join(QA_DIR, f'wave3-qa-{si // per_sheet + 1}.png')
        sheet.save(out)
        paths.append(out)
    return paths


def make_thumb_sheets(ids, per_sheet=150, cols=10):
    try:
        f_title = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 24)
        f_id = ImageFont.truetype('/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Regular.ttf', 10)
    except Exception:
        f_title = f_id = ImageFont.load_default()
    cw, ch = 200, 150
    pad, head = 12, 52
    paths = []
    for si in range(0, len(ids), per_sheet):
        chunk = ids[si:si + per_sheet]
        rows = (len(chunk) + cols - 1) // cols
        W = cols * cw + (cols + 1) * pad
        H = head + rows * ch + (rows + 1) * pad
        sheet = Image.new('RGB', (W, H), '#F4F4F2')
        d = ImageDraw.Draw(sheet)
        d.text((pad, 14), f'Breadbox wave-3 part thumbnails — sheet {si // per_sheet + 1}', font=f_title, fill='#1A1A1A')
        for idx, pid in enumerate(chunk):
            col, row = idx % cols, idx // cols
            x = pad + col * (cw + pad)
            y = head + pad + row * (ch + pad)
            d.rounded_rectangle((x, y, x + cw, y + ch), radius=8, fill='#FFFFFF', outline='#D8D8D2')
            try:
                im = Image.open(os.path.join(PUBLIC_PARTS, f'{pid}.webp')).convert('RGB')
                im.thumbnail((cw - 14, ch - 30), Image.LANCZOS)
                sheet.paste(im, (x + (cw - im.width) // 2, y + 5 + (ch - 28 - im.height) // 2))
            except Exception:
                pass
            d.text((x + 8, y + ch - 20), f'{si + idx + 101:03d} {pid[:24]}', font=f_id, fill='#55554F')
        out = os.path.join(PARTS_IMG_DIR, f'wave3-contact-sheet-{si // per_sheet + 1}.png')
        sheet.save(out)
        paths.append(out)
    return paths


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', default=RAW_DIR)
    ap.add_argument('--only', nargs='*')
    args = ap.parse_args()

    prompts = json.load(open(PROMPTS))
    catalog = json.load(open(CATALOG))
    cat_by_id = {p['id']: p for p in catalog}
    order = [p['id'] for p in catalog]
    ids = args.only or order

    manifest = json.load(open(GRAPHICS_MANIFEST))
    parts_manifest = json.load(open(PARTS_IMG_MANIFEST))
    parts_prompts = json.load(open(PARTS_IMG_PROMPTS))
    existing_core_order = [k for k in manifest['parts'] if k not in prompts]

    built, failed = [], []
    for pid in ids:
        raw = os.path.join(args.raw, f'{pid}.png')
        if not os.path.exists(raw):
            failed.append((pid, 'raw PNG missing'))
            continue
        try:
            panels, meta = split_sheet(raw)
            fp = prompts[pid]['footprint']
            ports = prompts[pid]['ports']
            src_bytes = os.path.getsize(raw)

            # display thumbnail
            thumb_path = os.path.join(PUBLIC_PARTS, f'{pid}.webp')
            tinfo = build_thumb(panels[0], thumb_path)

            # top & bottom
            views = {}
            for side, panel in (('top', panels[1]), ('bottom', panels[2])):
                dst = os.path.join(PUBLIC_PARTS, side, f'{pid}.webp')
                info = build_footprint(panel, dst, fp)
                views[side] = {
                    'side': side, 'source': SOURCE,
                    'width': info['width'], 'height': info['height'], 'bytes': info['bytes'],
                    'sourceWidth': info['sourceWidth'], 'sourceHeight': info['sourceHeight'],
                }

            manifest['parts'][pid] = {
                'name': prompts[pid]['name'],
                'category': prompts[pid]['category'],
                'footprint': fp,
                'ports': ports,
                'views': views,
            }
            parts_manifest[pid] = {
                'width': tinfo['width'], 'height': tinfo['height'], 'bytes': tinfo['bytes'],
                'sourceBytes': src_bytes, 'prompt': prompts[pid]['prompt'],
            }
            parts_prompts[pid] = {
                'index': order.index(pid) + 101,
                'name': prompts[pid]['name'],
                'category': prompts[pid]['category'],
                'description': cat_by_id[pid].get('summary', ''),
                'prompt': prompts[pid]['prompt'],
            }
            built.append(pid)
        except Exception as e:
            failed.append((pid, str(e)))

    # Preserve core order first, then wave-3 catalog order.
    new_parts = {k: manifest['parts'][k] for k in existing_core_order if k in manifest['parts']}
    for pid in order:
        if pid in manifest['parts']:
            new_parts[pid] = manifest['parts'][pid]
    manifest['parts'] = new_parts
    gen = manifest.setdefault('generation', {})
    gen['wave3'] = {
        'method': 'local agy CLI (Nano Banana / gemini-nano-banana-3) 3-panel transparent sheet per part (display + top + bottom), 10 parallel workers, reference = 3D model iso QA render',
        'sheets': len([p for p in order if p in new_parts]),
        'parts': len([p for p in order if p in new_parts]),
    }
    json.dump(manifest, open(GRAPHICS_MANIFEST, 'w'), indent=2)

    new_pm = {k: parts_manifest[k] for k in existing_core_order if k in parts_manifest}
    for pid in order:
        if pid in parts_manifest:
            new_pm[pid] = parts_manifest[pid]
    json.dump(new_pm, open(PARTS_IMG_MANIFEST, 'w'), indent=2)

    new_pp = {k: parts_prompts[k] for k in existing_core_order if k in parts_prompts}
    for pid in order:
        if pid in parts_prompts:
            new_pp[pid] = parts_prompts[pid]
    json.dump(new_pp, open(PARTS_IMG_PROMPTS, 'w'), indent=2, ensure_ascii=False)

    if built and not args.only:
        qa = make_qa_sheets(order, prompts)
        thumbs = make_thumb_sheets(order)
        print('QA sheets:', [os.path.basename(p) for p in qa])
        print('thumbnail sheets:', [os.path.basename(p) for p in thumbs])

    total_bytes = sum(
        manifest['parts'][p]['views'][s]['bytes']
        for p in built for s in ('top', 'bottom')
    )
    print(f'built {len(built)}/{len(ids)} parts; top+bottom payload {total_bytes / 1024:.0f} KB')
    if failed:
        print(f'FAILED ({len(failed)}):')
        for pid, err in failed[:40]:
            print('  ', pid, '-', err)
    return 0 if not failed else 1


if __name__ == '__main__':
    sys.exit(main())
