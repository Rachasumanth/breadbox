#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Plan 2D graphics for the 300 wave-3 IoT components.

For each wave-3 part this script:
  1. derives its canonical 2D port layout (same side/order map used by
     apps/web/src/wire2d/partPortLayouts.json and the pin anchors),
  2. computes the 2D footprint canvas size exactly like footprintSize() in
     apps/web/src/wire2d/footprints.tsx,
  3. writes a single 3-panel Nano Banana prompt (left: 3/4 display photo,
     middle: flat top-down, right: flat underside) that uses the part's
     rendered 3D model (assets/models3d/<id>/shots/iso.png) as reference.

Outputs:
  apps/web/src/wire2d/partPortLayouts.json   (adds 300 new layouts, keeps 100)
  assets/part-graphics/wave3-prompts.json    (prompts + layouts + footprints)
  /tmp/opencode/wave3-graphics/tasks.json    (runner queue)
"""
import argparse
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CATALOG = os.path.join(ROOT, 'assets/part-graphics/wave3-catalog.json')
PORT_LAYOUTS = os.path.join(ROOT, 'apps/web/src/wire2d/partPortLayouts.json')
PROMPTS_OUT = os.path.join(ROOT, 'assets/part-graphics/wave3-prompts.json')
RAW_DIR = '/tmp/opencode/wave3-graphics/raw'
TASKS_OUT = '/tmp/opencode/wave3-graphics/tasks.json'


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


# Keep in sync with the wave-3 board entries in footprintSize() (footprints.tsx).
CUSTOM_FOOTPRINTS = {
    'stm32-blue-pill': (204, 140),
    'stm32-black-pill': (204, 140),
    'arduino-pro-mini': (180, 140),
    'arduino-leonardo': (287, 191),
    'arduino-nano-33-iot': (180, 140),
    'microbit-v2': (190, 160),
    'teensy-4-1': (240, 150),
    'wemos-d1-mini': (160, 100),
    'esp32-c3-supermini': (160, 110),
    'esp32-c6-supermini': (160, 110),
    'seeed-xiao-rp2040': (150, 92),
    'raspberry-pi-pico-w': (198, 140),
    'raspberry-pi-pico-2': (202, 140),
    'raspberry-pi-zero-2-w': (237, 140),
    'jetson-nano-devkit': (300, 220),
    'adafruit-feather-esp32': (186, 140),
    'm5stack-core2': (210, 210),
    'digispark-attiny85': (150, 92),
    'stm32-nucleo-f103rb': (252, 216),
}


def footprint_size(pid, bbox, pin_count):
    """Mirror of footprintSize() in apps/web/src/wire2d/footprints.tsx."""
    if pid in CUSTOM_FOOTPRINTS:
        w, h = CUSTOM_FOOTPRINTS[pid]
        return {'w': w, 'h': h}
    bx, by = (bbox or [40, 28, 12])[:2]
    w = clamp(round(bx * 2.0), 96, 200)
    h = clamp(round(by * 2.0), 68, 160)
    if pin_count > 8:
        w = max(w, 140)
        h = max(h, 92)
    if pin_count <= 4:
        w = max(w, 124)
        h = max(h, 78)
    return {'w': int(w), 'h': int(h)}


def port_layout(pin_ids):
    """Canonical port layout for wave-3 parts.

    <=8 pins: a single header along the bottom edge (matches the common
    breakout-module layout and the existing core-part layouts).
    9..24 pins: split evenly across left/right edges.
    >24 pins (large MCU boards): split across all four edges like the Mega layout.
    """
    n = len(pin_ids)
    if n == 0:
        return {}
    if n <= 8:
        return {'bottom': list(pin_ids)}
    if n <= 24:
        half = (n + 1) // 2
        return {'left': list(pin_ids[:half]), 'right': list(pin_ids[half:])}
    q = (n + 3) // 4
    return {
        'top': list(pin_ids[:q]),
        'bottom': list(pin_ids[q:q * 2]),
        'left': list(pin_ids[q * 2:q * 3]),
        'right': list(pin_ids[q * 3:]),
    }


def ports_instruction(layout):
    chunks = []
    for side in ('top', 'bottom', 'left', 'right'):
        pins = layout.get(side) or []
        if not pins:
            continue
        order = 'left to right' if side in ('top', 'bottom') else 'top to bottom'
        chunks.append(f'{side.upper()} edge, {order}: ' + ', '.join(pins))
    return '; '.join(chunks)


def build_prompt(part, layout, out_path):
    pid = part['id']
    name = part['name']
    summary = (part.get('summary') or '').strip()
    if summary and not summary.endswith('.'):
        summary += '.'
    ref = os.path.join(ROOT, 'assets/models3d', pid, 'shots/iso.png')
    ports = ports_instruction(layout)
    if ports:
        ports_block = (
            'PORTS (clearly visible on both top and bottom views, drawn as realistic '
            'connectors/headers/pins exactly along these edges in this order — '
            f'{ports}.)'
        )
    else:
        ports_block = 'PORTS: none — this component has no electrical pins or headers.'
    return (
        f'Reference image: {ref}. First view the reference image with view_file, then call '
        'generate_image using it as a visual reference to create a clean 2D technical '
        f'illustration sheet. Subject: {name} — {summary} Reproduce the exact component '
        'shown in the reference render (same shape, colors, materials, markings, proportions '
        'and component layout). Create ONE wide landscape image with THREE equal-width '
        'vertical panels side by side, separated by clear transparent gaps, on a fully '
        'transparent background (alpha 0). LEFT panel: 3/4 perspective studio product view '
        'of the component (showing its 3D form, components and connectors) for a '
        'parts-library display thumbnail. MIDDLE panel: perfectly flat orthographic '
        'TOP-DOWN view looking straight down at the top face (90 degrees, no perspective, '
        'no tilt). RIGHT panel: perfectly flat orthographic BOTTOM / UNDERSIDE view looking '
        'straight up at the underside of the SAME component flipped over (no perspective, '
        'no tilt); keep the SAME left-right orientation and same footprint as the top view, '
        'and keep every connector, header, pin row or wire lead at the SAME edge and in the '
        'SAME order so the ports align with the top view; show underside details: solder '
        'joints, copper traces, through-hole pin ends, pads, screws, and back-side casing; '
        f'do NOT show the top face. {ports_block} Each view centered in its own panel, '
        'fully visible, filling about 80% of its panel with small transparent margins, '
        'crisp clean shading, realistic colors and materials but simplified like a premium '
        'vector diagram. NO text, NO letters, NO numbers, NO pin labels, NO watermark, NO '
        'logo, NO drop shadow, NO background scenery, NO panel borders. Isolated on a '
        'fully transparent background (alpha 0). Save the final PNG exactly to '
        f'{out_path}. After saving, reply only with the saved path.'
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw-dir', default=RAW_DIR)
    ap.add_argument('--tasks-out', default=TASKS_OUT)
    ap.add_argument('--write-port-layouts', action='store_true', default=True)
    args = ap.parse_args()

    catalog_parts = json.load(open(CATALOG))
    assert len(catalog_parts) == 300, f'expected 300 wave-3 parts, got {len(catalog_parts)}'

    # --- port layouts -------------------------------------------------------
    existing_text = open(PORT_LAYOUTS).read().rstrip()
    assert existing_text.endswith('}')
    existing = json.loads(existing_text)
    core_layouts = {pid: v for pid, v in existing.items() if pid not in {p['id'] for p in catalog_parts}}
    new_layouts = {}
    for part in catalog_parts:
        pid = part['id']
        if pid in core_layouts:
            raise SystemExit(f'collision: {pid} already has a core port layout')
        new_layouts[pid] = port_layout(part['pins'])

    if args.write_port_layouts:
        # Preserve the existing 100 lines verbatim; append wave-3 entries before the final brace.
        # Rebuild from the core-only text so re-running the planner is idempotent.
        existing = json.loads(existing_text)
        core_ids = [pid for pid in existing if pid in core_layouts]
        orig_lines = existing_text.splitlines()
        core_line_by_id = {}
        for line in orig_lines:
            stripped = line.strip()
            if stripped.startswith('"'):
                key = stripped.split('"')[1]
                core_line_by_id[key] = line
        body_lines = [core_line_by_id[pid].rstrip().rstrip(',') for pid in core_ids]
        for part in catalog_parts:
            pid = part['id']
            body_lines.append('  ' + json.dumps(pid) + ': ' + json.dumps(new_layouts[pid]))
        with open(PORT_LAYOUTS, 'w') as f:
            f.write('{\n' + ',\n'.join(body_lines) + '\n}\n')

    # --- footprints, prompts, tasks ----------------------------------------
    os.makedirs(args.raw_dir, exist_ok=True)
    prompts = {}
    tasks = []
    for part in catalog_parts:
        pid = part['id']
        ids = part['pins']
        fp = footprint_size(pid, part.get('bbox'), len(ids))
        layout = new_layouts[pid]
        out_path = os.path.join(args.raw_dir, f'{pid}.png')
        prompt = build_prompt(part, layout, out_path)
        prompts[pid] = {
            'name': part['name'],
            'category': part['category'],
            'reference': os.path.join('assets/models3d', pid, 'shots/iso.png'),
            'footprint': fp,
            'ports': layout,
            'prompt': prompt,
        }
        tasks.append({'id': pid, 'out': out_path, 'prompt': prompt})

    os.makedirs(os.path.dirname(PROMPTS_OUT), exist_ok=True)
    json.dump(prompts, open(PROMPTS_OUT, 'w'), indent=2, ensure_ascii=False)
    os.makedirs(os.path.dirname(args.tasks_out), exist_ok=True)
    json.dump(tasks, open(args.tasks_out, 'w'), indent=1, ensure_ascii=False)
    print(f'planned {len(tasks)} wave-3 graphics tasks')
    print(f'port layouts: {len(existing)} core + {len(new_layouts)} wave-3 = {len(existing) + len(new_layouts)}')
    print(f'wrote {PROMPTS_OUT}')
    print(f'wrote {args.tasks_out}')


if __name__ == '__main__':
    sys.exit(main())
