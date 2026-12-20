#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Build a 3x2 contact sheet for a model batch from its iso QA renders.

Usage: python3 scripts/models-batch-sheet.py batch-01
"""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
batch = sys.argv[1] if len(sys.argv) > 1 else 'batch-01'
bdir = os.path.join(ROOT, 'assets/models3d/_batches', batch)
cfgs = json.load(open(os.path.join(bdir, 'batch.json')))
outdir = os.path.join(ROOT, 'assets/models3d/_qa/batches')
os.makedirs(outdir, exist_ok=True)

cols, rows = 3, 2
cw, ch = 560, 470
pad, head = 20, 74
W = cols * cw + (cols + 1) * pad
H = head + rows * ch + (rows + 1) * pad
sheet = Image.new('RGB', (W, H), '#F4F4F2')
d = ImageDraw.Draw(sheet)
try:
    fb = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 28)
    fn = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 19)
    fm = ImageFont.truetype('/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Regular.ttf', 13)
except Exception:
    fb = fn = fm = ImageFont.load_default()
d.text((pad, 18), f'Breadbox — {batch} · working IoT models', font=fb, fill='#1A1A1A')

for idx, cfg in enumerate(cfgs):
    col, row = idx % cols, idx // cols
    x = pad + col * (cw + pad)
    y = head + pad + row * (ch + pad)
    d.rounded_rectangle((x, y, x + cw, y + ch), radius=14, fill='#FFFFFF', outline='#D8D8D2')
    pid = cfg['id']
    iso = os.path.join(ROOT, 'assets/models3d', pid, 'shots', 'iso.png')
    stats_path = os.path.join(ROOT, 'assets/models3d', pid, 'stats.json')
    st = json.load(open(stats_path)) if os.path.exists(stats_path) else {}
    if os.path.exists(iso):
        im = Image.open(iso).convert('RGB')
        im.thumbnail((cw - 24, 310), Image.LANCZOS)
        sheet.paste(im, (x + (cw - im.width) // 2, y + 10 + (310 - im.height) // 2))
    else:
        d.text((x + 18, y + 150), 'MISSING RENDER', font=fn, fill='#B91C1C')
    d.text((x + 18, y + 332), f"{idx + 1:02d}  {cfg['name']}", font=fn, fill='#1A1A1A')
    d.text((x + 18, y + 362), f"{pid} · {cfg['archetype']}", font=fm, fill='#55554F')
    d.text((x + 18, y + 384), f"{st.get('triangles', '?')} tris · {st.get('glbBytes', 0) / 1024:.0f} KB · {st.get('sizeMm', '?')} mm", font=fm, fill='#55554F')
    ok = st.get('bboxWithinTolerance')
    d.text((x + 18, y + 408), f"bbox {cfg['bbox']} · {'BBOX OK' if ok else 'CHECK BBOX'}", font=fm, fill='#008A52' if ok else '#B45309')

out = os.path.join(outdir, f'{batch}.png')
sheet.save(out)
print('wrote', out, sheet.size)
