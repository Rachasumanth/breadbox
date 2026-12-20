#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Import downloaded Gemini-Web / Nano Banana group sheets into raw/<id>.png.

Expects group sheets named g001.png ... g083.png (or .jpg/.webp) in
/tmp/opencode/wave3-graphics/raw-multi/ (or --raw-multi) matching the task
groups in /tmp/opencode/wave3-graphics/tasks-groups.json. Each 3x3 sheet is
validated, split into 3 rows (one row = one component's display/top/bottom
3-panel strip) and written to raw/<id>.png so the regular build script can
produce the WebP assets.
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wave3_graphics_lib import compose_row_png, split_grid_sheet, split_sheet  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
WORK = '/tmp/opencode/wave3-graphics'
TASKS = os.path.join(WORK, 'tasks-groups.json')
RAW_DIR = os.path.join(WORK, 'raw')
RAW_MULTI = os.path.join(WORK, 'raw-multi')


def find_sheet(raw_multi, group):
    for ext in ('.png', '.webp', '.jpg', '.jpeg'):
        p = os.path.join(raw_multi, group + ext)
        if os.path.exists(p) and os.path.getsize(p) > 5000:
            return p
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--tasks', default=TASKS)
    ap.add_argument('--raw', default=RAW_DIR)
    ap.add_argument('--raw-multi', default=RAW_MULTI)
    args = ap.parse_args()
    os.makedirs(args.raw, exist_ok=True)
    tasks = json.load(open(args.tasks))
    ok_parts = []
    failed = []
    for t in tasks:
        ids = t['ids']
        if all(os.path.exists(os.path.join(args.raw, f'{pid}.png')) for pid in ids):
            continue
        kind = t.get('kind', 'single')
        if kind == 'group':
            src = find_sheet(args.raw_multi, t['group'])
            if not src:
                continue
            try:
                grid, meta = split_grid_sheet(src, t.get('rows', len(ids)), 3)
                written = []
                for i, pid in enumerate(ids):
                    dst = os.path.join(args.raw, f'{pid}.png')
                    compose_row_png(grid[i], dst)
                    split_sheet(dst)
                    written.append(dst)
                ok_parts.extend(ids)
            except Exception as e:
                failed.append((t.get('group'), str(e)))
        else:
            pid = ids[0]
            src = t['out'] if os.path.exists(t['out']) else find_sheet(args.raw_multi, pid)
            if not src:
                continue
            try:
                split_sheet(src)
                dst = os.path.join(args.raw, f'{pid}.png')
                if os.path.abspath(src) != os.path.abspath(dst):
                    import shutil
                    shutil.copy(src, dst)
                ok_parts.append(pid)
            except Exception as e:
                failed.append((pid, str(e)))
    print(f'imported {len(ok_parts)} parts from group sheets')
    if failed:
        print(f'FAILED ({len(failed)}):')
        for gid, err in failed[:30]:
            print('  ', gid, '-', err)
    return 0 if not failed else 1


if __name__ == '__main__':
    sys.exit(main())
