#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Build all 300 wave-3 2D assets from deterministic code renders.

Reads transparent Blender renders from --renders (iso/<id>.png,
top/<id>.png, bottom/<id>.png) produced by scripts/wave3-render-code.py and:
  - display thumbnail -> apps/web/public/parts/<id>.webp (320 px, white bg)
  - top/bottom        -> apps/web/public/parts/{top,bottom}/<id>.webp
                         (512 px, footprint aspect, transparent, 6% margin)
  - updates assets/part-graphics/manifest.json,
    assets/parts-images/manifest.json, assets/parts-images/prompts.json
  - regenerates wave3 QA contact sheets.
"""
import argparse
import importlib.util
import json
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
RENDERS = '/tmp/opencode/wave3-code'
PUBLIC_PARTS = os.path.join(ROOT, 'apps/web/public/parts')
PROMPTS = os.path.join(ROOT, 'assets/part-graphics/wave3-prompts.json')
CATALOG = os.path.join(ROOT, 'assets/part-graphics/wave3-catalog.json')
GRAPHICS_MANIFEST = os.path.join(ROOT, 'assets/part-graphics/manifest.json')
PARTS_IMG_MANIFEST = os.path.join(ROOT, 'assets/parts-images/manifest.json')
PARTS_IMG_PROMPTS = os.path.join(ROOT, 'assets/parts-images/prompts.json')
SOURCE = 'blender-glb-ortho'

# Reuse the shared WebP/QA helpers from wave3-graphics-build.py
spec = importlib.util.spec_from_file_location('w3build', os.path.join(ROOT, 'scripts/wave3-graphics-build.py'))
w3build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w3build)


def trim_alpha(arr):
    ys, xs = np.where(arr[..., 3] > 8)
    if len(xs) == 0:
        raise ValueError('empty alpha render')
    return arr[int(ys.min()):int(ys.max()) + 1, int(xs.min()):int(xs.max()) + 1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--renders', default=RENDERS)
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
        try:
            iso_path = os.path.join(args.renders, 'iso', f'{pid}.png')
            top_path = os.path.join(args.renders, 'top', f'{pid}.png')
            bot_path = os.path.join(args.renders, 'bottom', f'{pid}.png')
            for p in (iso_path, top_path, bot_path):
                if not os.path.exists(p):
                    raise FileNotFoundError(p)
            iso_arr = np.asarray(Image.open(iso_path).convert('RGBA'))
            top_arr = trim_alpha(np.asarray(Image.open(top_path).convert('RGBA')))
            bot_arr = trim_alpha(np.asarray(Image.open(bot_path).convert('RGBA')))

            fp = prompts[pid]['footprint']
            ports = prompts[pid]['ports']

            thumb_path = os.path.join(PUBLIC_PARTS, f'{pid}.webp')
            tinfo = w3build.build_thumb(iso_arr, thumb_path)

            views = {}
            for side, panel in (('top', top_arr), ('bottom', bot_arr)):
                dst = os.path.join(PUBLIC_PARTS, side, f'{pid}.webp')
                info = w3build.build_footprint(panel, dst, fp)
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
            render_prompt = (
                f"Deterministic code render: Blender 5.2 headless render of assets/models3d/{pid}/model.glb "
                f"(transparent film; 3/4 iso studio view for the display thumbnail, straight-down orthographic "
                f"top view, straight-up orthographic underside mirrored horizontally so ports align with the top view)."
            )
            parts_manifest[pid] = {
                'width': tinfo['width'], 'height': tinfo['height'], 'bytes': tinfo['bytes'],
                'sourceBytes': os.path.getsize(iso_path), 'prompt': render_prompt,
            }
            parts_prompts[pid] = {
                'index': order.index(pid) + 101,
                'name': prompts[pid]['name'],
                'category': prompts[pid]['category'],
                'description': cat_by_id[pid].get('summary', ''),
                'prompt': render_prompt,
            }
            built.append(pid)
        except Exception as e:
            failed.append((pid, str(e)))

    new_parts = {k: manifest['parts'][k] for k in existing_core_order if k in manifest['parts']}
    for pid in order:
        if pid in manifest['parts']:
            new_parts[pid] = manifest['parts'][pid]
    manifest['parts'] = new_parts
    gen = manifest.setdefault('generation', {})
    gen['wave3'] = {
        'method': 'deterministic code render: Blender 5.2 headless orthographic top/bottom renders of each 3D GLB model (transparent film; underside mirrored horizontally so ports align) + 3/4 orthographic iso render composited on white for display thumbnails',
        'sheets': 0,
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
        qa = w3build.make_qa_sheets(order, prompts)
        thumbs = w3build.make_thumb_sheets(order)
        print('QA sheets:', [os.path.basename(p) for p in qa])
        print('thumbnail sheets:', [os.path.basename(p) for p in thumbs])

    total_bytes = sum(
        manifest['parts'][p]['views'][s]['bytes']
        for p in built for s in ('top', 'bottom')
    )
    print(f'built {len(built)}/{len(ids)} parts (code renders); top+bottom payload {total_bytes / 1024:.0f} KB')
    if failed:
        print(f'FAILED ({len(failed)}):')
        for pid, err in failed[:40]:
            print('  ', pid, '-', err)
    return 0 if not failed else 1


if __name__ == '__main__':
    sys.exit(main())
