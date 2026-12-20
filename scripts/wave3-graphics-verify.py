#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Verify the 300 wave-3 2D graphics: raw 3-panel sheets, display thumbnails,
top/bottom transparent WebPs, manifest entries and port layouts."""
import argparse
import json
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wave3_graphics_lib import split_sheet  # noqa: E402

RAW_DIR = '/tmp/opencode/wave3-graphics/raw'
PUBLIC = os.path.join(ROOT, 'apps/web/public/parts')
PROMPTS = os.path.join(ROOT, 'assets/part-graphics/wave3-prompts.json')
CATALOG = os.path.join(ROOT, 'assets/part-graphics/wave3-catalog.json')
MANIFEST = os.path.join(ROOT, 'assets/part-graphics/manifest.json')
LAYOUTS = os.path.join(ROOT, 'apps/web/src/wire2d/partPortLayouts.json')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--renders', default='', help='verify code renders dir (iso/top/bottom) instead of raw sheets')
    args = ap.parse_args()
    prompts = json.load(open(PROMPTS))
    catalog = json.load(open(CATALOG))
    manifest = json.load(open(MANIFEST))
    layouts = json.load(open(LAYOUTS))
    errors = []
    warnings = []
    raw_ok = 0
    aspect_outliers = []

    renders_dir = args.renders
    for part in catalog:
        pid = part['id']
        # 1. source graphics: either code renders (iso/top/bottom) or raw 3-panel sheet
        if renders_dir:
            rp = [os.path.join(renders_dir, v, f'{pid}.png') for v in ('iso', 'top', 'bottom')]
            if not all(os.path.exists(p) and os.path.getsize(p) > 2000 for p in rp):
                errors.append(f'{pid}: code render missing (iso/top/bottom)')
            else:
                try:
                    for p in rp:
                        a = np.asarray(Image.open(p).convert('RGBA'))
                        if (a[..., 3] < 10).mean() < 0.05:
                            raise ValueError(f'{os.path.basename(p)} has no transparent background')
                    raw_ok += 1
                except Exception as e:
                    errors.append(f'{pid}: code render invalid: {e}')
        else:
            raw = os.path.join(RAW_DIR, f'{pid}.png')
            if not os.path.exists(raw):
                errors.append(f'{pid}: raw sheet missing')
            else:
                try:
                    panels, meta = split_sheet(raw)
                    raw_ok += 1
                    top, bot = panels[1], panels[2]
                    # bottom/top panels should describe the same footprint
                    rt = top.shape[1] / top.shape[0]
                    rb = bot.shape[1] / bot.shape[0]
                    if abs(rt - rb) / max(rt, rb) > 0.25:
                        aspect_outliers.append((pid, round(rt, 2), round(rb, 2)))
                except Exception as e:
                    errors.append(f'{pid}: raw sheet invalid: {e}')

        # 2. manifest entry
        entry = manifest['parts'].get(pid)
        if not entry:
            errors.append(f'{pid}: missing manifest entry')
            continue
        fp = prompts[pid]['footprint']
        if entry['footprint'] != fp:
            errors.append(f'{pid}: manifest footprint {entry["footprint"]} != {fp}')
        if entry.get('ports') != layouts.get(pid):
            errors.append(f'{pid}: manifest ports differ from partPortLayouts.json')
        listed = [x for side in ('top', 'bottom', 'left', 'right') for x in layouts.get(pid, {}).get(side, [])]
        if sorted(listed) != sorted(part['pins']) or len(set(listed)) != len(listed):
            errors.append(f'{pid}: port layout does not cover catalog pins exactly once')

        # 3. web assets
        thumb = os.path.join(PUBLIC, f'{pid}.webp')
        if not os.path.exists(thumb):
            errors.append(f'{pid}: thumbnail missing')
        else:
            im = Image.open(thumb)
            if max(im.size) > 320 or os.path.getsize(thumb) > 250 * 1024:
                errors.append(f'{pid}: thumbnail over budget {im.size} {os.path.getsize(thumb)}B')
        for side in ('top', 'bottom'):
            p = os.path.join(PUBLIC, side, f'{pid}.webp')
            if not os.path.exists(p):
                errors.append(f'{pid}: {side} webp missing')
                continue
            v = entry['views'].get(side)
            if not v:
                errors.append(f'{pid}: manifest missing {side} view')
                continue
            if os.path.getsize(p) != v['bytes']:
                errors.append(f'{pid}: {side} bytes mismatch {os.path.getsize(p)} != {v["bytes"]}')
            im = Image.open(p)
            if im.mode != 'RGBA':
                errors.append(f'{pid}: {side} not RGBA ({im.mode})')
            if max(im.size) > 512:
                errors.append(f'{pid}: {side} exceeds 512px ({im.size})')
            if abs((im.width / im.height) - (fp['w'] / fp['h'])) > 0.03 * (fp['w'] / fp['h']):
                errors.append(f'{pid}: {side} aspect {im.size} != footprint {fp}')
            if os.path.getsize(p) > 250 * 1024:
                errors.append(f'{pid}: {side} exceeds 250 KB budget')
            # transparency check
            a = im.convert('RGBA').getchannel('A')
            hist = a.histogram()
            transparent = sum(hist[:10]) / (im.width * im.height)
            if transparent < 0.05:
                errors.append(f'{pid}: {side} has no transparent background ({transparent:.2f})')

    if aspect_outliers:
        warnings.append(f'top/bottom aspect outliers ({len(aspect_outliers)}): {aspect_outliers[:12]}')
    if len(manifest['parts']) != 400:
        errors.append(f'manifest has {len(manifest["parts"])} parts, expected 400')
    if len(layouts) != 400:
        errors.append(f'port layouts has {len(layouts)} entries, expected 400')

    print(f'source graphics valid: {raw_ok}/{len(catalog)}')
    print(f'manifest parts: {len(manifest["parts"])}  port layouts: {len(layouts)}')
    if warnings:
        print('WARNINGS:')
        for w in warnings:
            print('  ', w)
    if errors:
        print(f'ERRORS ({len(errors)}):')
        for e in errors[:60]:
            print('  ', e)
        return 1
    print('OK: all 300 wave-3 2D graphics verified (display + top + bottom)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
