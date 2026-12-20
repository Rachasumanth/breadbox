#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Compose the manager's 10-model contact sheet from the exported-GLB QA renders."""
import json
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC = os.path.join(ROOT, 'assets/models3d')
OUT = os.path.join(SRC, '_qa')
os.makedirs(OUT, exist_ok=True)

PARTS = [
    ('arduino-uno-r3', 'Arduino Uno R3'),
    ('esp32-devkit-v1', 'ESP32 DevKit V1'),
    ('hc-sr04', 'HC-SR04 Ultrasonic'),
    ('sg90-servo', 'SG90 Micro Servo'),
    ('l298n-module', 'L298N Motor Driver'),
    ('tt-gear-motor', 'TT Gear Motor + Wheel'),
    ('ssd1306-oled-i2c', '0.96" OLED I2C'),
    ('lcd-16x2-i2c', '16×2 LCD + I2C Backpack'),
    ('dht11', 'DHT11 Temp / Humidity'),
    ('relay-module-5v', '5V Relay Module'),
]

FONT_B = '/usr/share/fonts/noto/NotoSans-Bold.ttf'
FONT_R = '/usr/share/fonts/noto/NotoSans-Regular.ttf'
FONT_M = '/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Regular.ttf'
f_title = ImageFont.truetype(FONT_B, 34)
f_name = ImageFont.truetype(FONT_B, 21)
f_meta = ImageFont.truetype(FONT_M, 14)
f_sub = ImageFont.truetype(FONT_R, 15)

COLS, ROWS = 5, 2
CW, CH = 520, 470
PAD = 26
HEADER = 96
W = COLS * CW + (COLS + 1) * PAD
H = HEADER + ROWS * CH + (ROWS + 1) * PAD
sheet = Image.new('RGB', (W, H), '#F4F4F2')
d = ImageDraw.Draw(sheet)
d.text((PAD, 24), 'Breadbox — 3D Model Wave 1', font=f_title, fill='#1A1A1A')
d.text((PAD, 66), 'Manager contact sheet · every image is rendered from the exported GLB (Blender EEVEE, re-imported)', font=f_sub, fill='#66665F')

for idx, (pid, label) in enumerate(PARTS):
    col, row = idx % COLS, idx // COLS
    x = PAD + col * (CW + PAD)
    y = HEADER + PAD + row * (CH + PAD)
    d.rounded_rectangle((x, y, x + CW, y + CH), radius=16, fill='#FFFFFF', outline='#D8D8D2', width=1)
    iso = os.path.join(SRC, pid, 'shots', 'iso.png')
    stats_path = os.path.join(SRC, pid, 'stats.json')
    if not os.path.exists(iso):
        d.text((x + 24, y + 24), f'MISSING {pid}', font=f_name, fill='#E02424')
        continue
    img = Image.open(iso).convert('RGB')
    # Fit into a 480x300 image well, preserving aspect ratio.
    box_w, box_h = CW - 32, 310
    img.thumbnail((box_w, box_h), Image.LANCZOS)
    ox = x + (CW - img.width) // 2
    oy = y + 14 + (box_h - img.height) // 2
    sheet.paste(img, (ox, oy))
    stats = json.load(open(stats_path)) if os.path.exists(stats_path) else {}
    d.text((x + 22, y + 334), f'{idx + 1:02d}  {label}', font=f_name, fill='#1A1A1A')
    size = stats.get('sizeMm', [])
    meta = f"{stats.get('triangles', '?')} tris · {stats.get('glbBytes', 0) / 1024:.0f} KB · {stats.get('objects', '?')} objs"
    d.text((x + 22, y + 368), meta, font=f_meta, fill='#55554F')
    d.text((x + 22, y + 392), f"bbox {size[0]} × {size[1]} × {size[2]} mm" if len(size) == 3 else 'bbox —', font=f_meta, fill='#55554F')
    within = stats.get('bboxWithinTolerance')
    badge = 'BBOX OK' if within else 'CHECK BBOX'
    color = '#008A52' if within else '#B45309'
    d.text((x + 22, y + 420), f"target {stats.get('expectedBboxMm')}  ·  {badge}", font=f_meta, fill=color)

out = os.path.join(OUT, 'contact-sheet.png')
sheet.save(out)
print('wrote', out, sheet.size)

# Per-part 2x2 view sheets (iso / front / top / back) for manager cross-checks.
for pid, label in PARTS:
    views = ['iso', 'front', 'top', 'back']
    paths = [os.path.join(SRC, pid, 'shots', f'{v}.png') for v in views]
    if not all(os.path.exists(p) for p in paths):
        continue
    tw, th = 720, 540
    s = Image.new('RGB', (tw * 2 + 24, th * 2 + 84), '#F4F4F2')
    dd = ImageDraw.Draw(s)
    dd.text((18, 14), f'{label} — {pid}', font=ImageFont.truetype(FONT_B, 26), fill='#1A1A1A')
    for i, (v, p) in enumerate(zip(views, paths)):
        im = Image.open(p).convert('RGB')
        im.thumbnail((tw, th), Image.LANCZOS)
        cx = 8 + (i % 2) * (tw + 8) + (tw - im.width) // 2
        cy = 64 + (i // 2) * (th + 4) + (th - im.height) // 2
        s.paste(im, (cx, cy))
        dd.text((14 + (i % 2) * (tw + 8), 64 + (i // 2) * (th + 4) + 6), v.upper(), font=ImageFont.truetype(FONT_M, 15), fill='#777770')
    s.save(os.path.join(OUT, f'{pid}-views.png'))
print('wrote per-part view sheets')
