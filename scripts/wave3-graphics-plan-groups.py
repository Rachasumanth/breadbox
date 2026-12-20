#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Pack the remaining wave-3 parts into 3-part (3x3) Nano Banana sheets.

Each sheet contains up to 3 parts (3 reference renders = generate_image's
ImagePaths limit) arranged as 3 rows x 3 columns:
  each row = one part: display (left) | top-down (middle) | underside (right).

Reads the catalog + per-part prompts and skips parts that already have a
valid raw/<id>.png. Writes:
  assets/part-graphics/wave3-group-prompts.json
  /tmp/opencode/wave3-graphics/tasks-groups.json
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wave3_graphics_lib import split_sheet  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CATALOG = os.path.join(ROOT, 'assets/part-graphics/wave3-catalog.json')
PROMPTS = os.path.join(ROOT, 'assets/part-graphics/wave3-prompts.json')
GROUP_PROMPTS = os.path.join(ROOT, 'assets/part-graphics/wave3-group-prompts.json')
WORK = '/tmp/opencode/wave3-graphics'
RAW_DIR = os.path.join(WORK, 'raw')
RAW_MULTI = os.path.join(WORK, 'raw-multi')
TASKS = os.path.join(WORK, 'tasks-groups.json')


def ports_instruction(layout):
    chunks = []
    for side in ('top', 'bottom', 'left', 'right'):
        pins = layout.get(side) or []
        if not pins:
            continue
        order = 'left to right' if side in ('top', 'bottom') else 'top to bottom'
        chunks.append(f'{side.upper()} edge, {order}: ' + ', '.join(pins))
    return '; '.join(chunks)


def build_group_prompt(parts, out_path):
    """parts: list of dicts with id, name, summary, ref, layout."""
    n = len(parts)
    refs = [p['ref'] for p in parts]
    lines = []
    lines.append(
        'Reference images: ' + '; '.join(f"Part {i+1}: {p['ref']}" for i, p in enumerate(parts)) + '. '
        'First view all reference images with view_file, then call generate_image ONCE using '
        'ImagePaths=[' + ', '.join(refs) + '] to create a clean 2D technical illustration contact sheet.'
    )
    lines.append(
        f'Create ONE square image with a {n}x3 grid of panels ({n} rows x 3 columns), separated by '
        'clear transparent gaps, on a fully transparent background (alpha 0). Each row shows a '
        'DIFFERENT component — do not mix components between rows.'
    )
    for i, p in enumerate(parts):
        summary = (p.get('summary') or '').strip()
        if summary and not summary.endswith('.'):
            summary += '.'
        ports = ports_instruction(p['layout'])
        if ports:
            ports_block = (
                'PORTS (clearly visible on both top and bottom views, drawn as realistic '
                'connectors/headers/pins exactly along these edges in this order — '
                f'{ports}.)'
            )
        else:
            ports_block = 'PORTS: none — this component has no electrical pins or headers.'
        lines.append(
            f"Row {i+1} — Part {i+1}: Subject: {p['name']} — {summary} Reproduce the exact "
            f'component shown in Reference {i+1} (same shape, colors, materials, markings, '
            'proportions and component layout). In this row: LEFT panel = 3/4 perspective studio '
            'product view of the component (showing its 3D form, components and connectors) for a '
            'parts-library display thumbnail; MIDDLE panel = perfectly flat orthographic TOP-DOWN '
            'view looking straight down at the top face (90 degrees, no perspective, no tilt); '
            'RIGHT panel = perfectly flat orthographic BOTTOM / UNDERSIDE view looking straight up '
            'at the underside of the SAME component flipped over (no perspective, no tilt), keeping '
            'the SAME left-right orientation and same footprint as the top view, with every '
            'connector/header/pin row at the SAME edge and in the SAME order so the ports align, '
            'showing solder joints, copper traces, through-hole pin ends, pads, screws and '
            f'back-side casing and NOT the top face. {ports_block}'
        )
    lines.append(
        'Each of the panels: component centered in its own panel, fully visible, filling about 80% '
        'of its panel with small transparent margins, crisp clean shading, realistic colors and '
        'materials but simplified like a premium vector diagram. NO text, NO letters, NO numbers, '
        'NO pin labels, NO watermark, NO logo, NO drop shadow, NO background scenery, NO panel '
        'borders. Isolated on a fully transparent background (alpha 0). Save the final PNG exactly '
        f'to {out_path}. After saving, reply only with the saved path.'
    )
    return ' '.join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw-dir', default=RAW_DIR)
    args = ap.parse_args()
    catalog = json.load(open(CATALOG))
    prompts = json.load(open(PROMPTS))
    os.makedirs(RAW_MULTI, exist_ok=True)

    pending = []
    for part in catalog:
        pid = part['id']
        raw = os.path.join(args.raw_dir, f'{pid}.png')
        if os.path.exists(raw):
            try:
                split_sheet(raw)
                continue
            except Exception:
                pass
        pending.append(part)

    tasks = []
    group_prompts = {}
    # Group by category (keeps similar-sized parts together), then catalog order.
    by_cat = {}
    for part in pending:
        by_cat.setdefault(part['category'], []).append(part)
    ordered = []
    for cat in ['sensor', 'display', 'passive', 'actuator', 'connectivity', 'board', 'driver', 'power', 'mechanical']:
        ordered.extend(by_cat.pop(cat, []))
    for rest in by_cat.values():
        ordered.extend(rest)

    idx = 0
    for gi in range(0, len(ordered), 3):
        chunk = ordered[gi:gi + 3]
        if len(chunk) == 1:
            # single-part sheet uses the existing per-part prompt
            pid = chunk[0]['id']
            tasks.append({
                'kind': 'single', 'id': pid, 'ids': [pid],
                'out': os.path.join(args.raw_dir, f'{pid}.png'),
                'prompt': prompts[pid]['prompt'],
            })
            continue
        idx += 1
        gid = f'g{idx:03d}'
        out = os.path.join(RAW_MULTI, f'{gid}.png')
        parts = []
        for part in chunk:
            pid = part['id']
            parts.append({
                'id': pid,
                'name': part['name'],
                'summary': part.get('summary', ''),
                'ref': os.path.join(ROOT, 'assets/models3d', pid, 'shots/iso.png'),
                'layout': prompts[pid]['ports'],
            })
        prompt = build_group_prompt(parts, out)
        tasks.append({
            'kind': 'group', 'group': gid, 'ids': [p['id'] for p in parts],
            'rows': len(parts), 'out': out, 'prompt': prompt,
        })
        group_prompts[gid] = {
            'ids': [p['id'] for p in parts],
            'rows': len(parts),
            'out': out,
            'prompt': prompt,
        }

    json.dump(group_prompts, open(GROUP_PROMPTS, 'w'), indent=2, ensure_ascii=False)
    json.dump(tasks, open(TASKS, 'w'), indent=1, ensure_ascii=False)
    n_parts = sum(len(t['ids']) for t in tasks)
    print(f'pending parts: {len(pending)} -> {len(tasks)} tasks ({sum(1 for t in tasks if t["kind"]=="group")} group sheets, {sum(1 for t in tasks if t["kind"]=="single")} single)')
    print(f'wrote {TASKS}')
    print(f'wrote {GROUP_PROMPTS}')


if __name__ == '__main__':
    main()
