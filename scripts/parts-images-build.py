#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Optimise agy-generated component images into web-ready WebP thumbnails.

Reads raw PNGs from --raw (default /tmp/opencode/parts-images/raw), trims the
white background to the component's bounding box, adds even padding, resizes to
320 px on the long edge and writes apps/web/public/parts/<id>.webp.

Also writes assets/parts-images/manifest.json and a 10x10 contact sheet at
assets/parts-images/contact-sheet.png for QA.
"""
import argparse
import glob
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT_DIR = os.path.join(ROOT, 'apps/web/public/parts')
PROMPTS = os.path.join(ROOT, 'assets/parts-images/prompts.json')
MANIFEST = os.path.join(ROOT, 'assets/parts-images/manifest.json')
SHEET = os.path.join(ROOT, 'assets/parts-images/contact-sheet.png')


def process(src: str, dst: str, max_side: int = 320, pad_frac: float = 0.07) -> dict:
    im = Image.open(src)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
        bg.alpha_composite(im)
        im = bg
    im = im.convert('RGB')
    arr = np.asarray(im).astype(np.int16)
    # background is near-white; content is anything noticeably darker/coloured
    mask = (arr.min(axis=2) < 236) | ((arr.max(axis=2) - arr.min(axis=2)) > 22)
    ys, xs = np.where(mask)
    if len(xs) == 0:
        raise RuntimeError(f'no foreground detected in {src}')
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    # avoid cutting off soft shadows / highlights: expand a little
    w, h = im.size
    margin = int(max(x1 - x0, y1 - y0) * 0.025)
    x0, y0 = max(0, x0 - margin), max(0, y0 - margin)
    x1, y1 = min(w, x1 + margin), min(h, y1 + margin)
    crop = im.crop((x0, y0, x1, y1))
    # composite onto pure white canvas with padding
    cw, ch = crop.size
    side = int(max(cw, ch) * (1 + 2 * pad_frac))
    # keep natural aspect, pad to side x side? No: pad proportionally but keep
    # aspect by padding only 7% on each edge (non-square) so the tile can fill width.
    canvas = Image.new('RGB', (cw + int(cw * 2 * pad_frac), ch + int(ch * 2 * pad_frac)), (255, 255, 255))
    canvas.paste(crop, ((canvas.width - cw) // 2, (canvas.height - ch) // 2))
    scale = max_side / max(canvas.size)
    if scale < 1:
        canvas = canvas.resize((max(1, round(canvas.width * scale)), max(1, round(canvas.height * scale))), Image.LANCZOS)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    canvas.save(dst, 'WEBP', quality=86, method=6)
    return {'width': canvas.width, 'height': canvas.height, 'bytes': os.path.getsize(dst)}


def contact_sheet(ids, out_path):
    cols, rows = 10, 10
    cw, ch = 200, 160
    pad, head = 14, 66
    W = cols * cw + (cols + 1) * pad
    H = head + rows * ch + (rows + 1) * pad
    sheet = Image.new('RGB', (W, H), '#F4F4F2')
    d = ImageDraw.Draw(sheet)
    try:
        f_title = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 28)
        f_id = ImageFont.truetype('/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Regular.ttf', 10)
    except Exception:
        f_title = f_id = ImageFont.load_default()
    d.text((pad, 16), 'Breadbox — 100 real component images (agy CLI)', font=f_title, fill='#1A1A1A')
    for idx, pid in enumerate(ids):
        col, row = idx % cols, idx // cols
        x = pad + col * (cw + pad)
        y = head + pad + row * (ch + pad)
        d.rounded_rectangle((x, y, x + cw, y + ch), radius=8, fill='#FFFFFF', outline='#D8D8D2')
        p = os.path.join(OUT_DIR, f'{pid}.webp')
        if os.path.exists(p):
            im = Image.open(p).convert('RGB')
            im.thumbnail((cw - 14, ch - 30), Image.LANCZOS)
            sheet.paste(im, (x + (cw - im.width) // 2, y + 5 + (ch - 28 - im.height) // 2))
        d.text((x + 8, y + ch - 20), f'{idx + 1:03d} {pid[:24]}', font=f_id, fill='#55554F')
    sheet.save(out_path)
    return sheet.size


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', default='/tmp/opencode/parts-images/raw')
    ap.add_argument('--only', nargs='*', help='process only these ids')
    args = ap.parse_args()
    prompts = json.load(open(PROMPTS))
    ids = args.only or list(prompts.keys())
    os.makedirs(OUT_DIR, exist_ok=True)
    manifest = {}
    if os.path.exists(MANIFEST) and args.only:
        manifest = json.load(open(MANIFEST))
    missing = []
    total = 0
    for pid in ids:
        src = os.path.join(args.raw, f'{pid}.png')
        if not os.path.exists(src) or os.path.getsize(src) < 10000:
            missing.append(pid)
            continue
        dst = os.path.join(OUT_DIR, f'{pid}.webp')
        info = process(src, dst)
        info['sourceBytes'] = os.path.getsize(src)
        info['prompt'] = prompts[pid]['prompt']
        manifest[pid] = info
        total += info['bytes']
    # keep manifest in catalog order
    ordered = {pid: manifest[pid] for pid in prompts if pid in manifest}
    json.dump(ordered, open(MANIFEST, 'w'), indent=2)
    print(f'processed {len(ordered)}/100 -> {OUT_DIR} ({total / 1024:.0f} KB total)')
    if missing:
        print('MISSING:', missing)
    if len(ordered) == 100:
        print('contact sheet', contact_sheet(list(prompts.keys()), SHEET))
    return 0 if not missing else 1


if __name__ == '__main__':
    sys.exit(main())
