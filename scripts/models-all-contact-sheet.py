#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Compose a 20x20 contact sheet of all 400 working IoT models from their iso renders."""
import json
import os
import urllib.request
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'assets/models3d/_qa/all-400-contact-sheet.png')
os.makedirs(os.path.dirname(OUT), exist_ok=True)

# catalog from the running API, fallback to stats folders
try:
    parts = json.load(urllib.request.urlopen('http://localhost:4311/catalog', timeout=5))['parts']
except Exception:
    parts = [{'id': d, 'name': d} for d in sorted(os.listdir(os.path.join(ROOT, 'assets/models3d'))) if os.path.exists(os.path.join(ROOT, 'assets/models3d', d, 'model.glb'))]

total = len(parts)
cols = 20
rows = max(1, (total + cols - 1) // cols)
cw, ch = 250, 220
pad, head = 16, 88
W = cols * cw + (cols + 1) * pad
H = head + rows * ch + (rows + 1) * pad
sheet = Image.new('RGB', (W, H), '#F4F4F2')
d = ImageDraw.Draw(sheet)
try:
    f_title = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 38)
    f_sub = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Regular.ttf', 17)
    f_id = ImageFont.truetype('/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Regular.ttf', 12)
    f_name = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 14)
except Exception:
    f_title = f_sub = f_id = f_name = ImageFont.load_default()

d.text((pad, 18), f'Breadbox — {total} working IoT components', font=f_title, fill='#1A1A1A')
d.text((pad, 62), f'Catalog · {total} GLB models · simulation-bound animation nodes · QA renders from re-imported GLBs', font=f_sub, fill='#66665F')

for idx, p in enumerate(parts):
    pid = p['id']
    col, row = idx % cols, idx // cols
    x = pad + col * (cw + pad)
    y = head + pad + row * (ch + pad)
    d.rounded_rectangle((x, y, x + cw, y + ch), radius=10, fill='#FFFFFF', outline='#D8D8D2')
    iso = os.path.join(ROOT, 'assets/models3d', pid, 'shots', 'iso.png')
    if os.path.exists(iso):
        im = Image.open(iso).convert('RGB')
        im.thumbnail((cw - 16, 150), Image.LANCZOS)
        sheet.paste(im, (x + (cw - im.width) // 2, y + 6 + (150 - im.height) // 2))
    else:
        d.text((x + 16, y + 70), 'NO RENDER', font=f_id, fill='#B91C1C')
    d.text((x + 12, y + 162), f"{idx + 1:03d}  {p['name'][:28]}", font=f_name, fill='#1A1A1A')
    d.text((x + 12, y + 184), pid[:31], font=f_id, fill='#55554F')
    d.text((x + 12, y + 200), f"{p.get('category', '')} · {p.get('behavioral', {}).get('kind', '')}", font=f_id, fill='#777770')

sheet.save(OUT)
print('wrote', OUT, sheet.size)
