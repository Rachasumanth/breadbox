#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Reconcile the 90 Wave-2 model configs/catalog bboxes with the final re-imported GLB stats.

- Collects the final `batch.json` configs from all 15 batches.
- Sets each model's bbox to its measured GLB size (0.1 mm) so catalog geometry matches the model.
- Updates `assets/models3d/wave2-manifest.json`.
- Patches `packages/catalog/src/parts.ts` mechanical bboxes for the 19 existing parts that got GLBs.
- Regenerates `packages/catalog/src/parts-extra.ts` via scripts/gen-parts-extra.py.
"""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
BATCH_DIR = os.path.join(ROOT, 'assets/models3d/_batches')

EXISTING_19 = [
    'arduino-nano-v3', 'raspberry-pi-pico', 'tb6612fng-module', 'piezo-buzzer', 'pump-5v-mini',
    'ir-line-sensor', 'dht22', 'soil-moisture-sensor', 'ldr-module', 'push-button', 'led-5mm',
    'resistor-220', 'capacitor-470uf', 'battery-9v-pp3', 'battery-2s-18650', 'battery-4xaa',
    'usb-power-5v', 'mini-breadboard', 'caster-wheel',
]

configs = {}
for i in range(1, 16):
    batch = f'batch-{i:02d}'
    for cfg in json.load(open(os.path.join(BATCH_DIR, batch, 'batch.json'))):
        configs[cfg['id']] = cfg

if len(configs) != 90:
    print(f'ERROR: expected 90 configs, found {len(configs)}')
    sys.exit(1)

manifest = []
changed = []
missing_stats = []
for pid, cfg in configs.items():
    stats_path = os.path.join(ROOT, 'assets/models3d', pid, 'stats.json')
    if not os.path.exists(stats_path):
        missing_stats.append(pid)
        manifest.append(cfg)
        continue
    st = json.load(open(stats_path))
    if not st.get('bboxWithinTolerance', False):
        print(f'WARNING: {pid} bboxWithinTolerance is false ({st.get("sizeMm")} vs {st.get("expectedBboxMm")})')
    new_bbox = [round(float(v), 1) for v in st['sizeMm']]
    old_bbox = cfg['bbox']
    if new_bbox != old_bbox:
        changed.append((pid, old_bbox, new_bbox))
    cfg['bbox'] = new_bbox
    manifest.append(cfg)

json.dump(manifest, open(os.path.join(ROOT, 'assets/models3d/wave2-manifest.json'), 'w'), indent=1)

# Patch existing 19 bboxes in parts.ts
parts_path = os.path.join(ROOT, 'packages/catalog/src/parts.ts')
s = open(parts_path).read()
for pid in EXISTING_19:
    if pid not in configs:
        continue
    nb = configs[pid]['bbox']
    key = f"id: '{pid}',"
    i = s.index(key)
    j = s.index('mechanical: {', i)
    # find bbox: [ ... ] within the mechanical object
    m = re.search(r'bbox: \[([^\]]+)\]', s[j:j + 260])
    if not m:
        print(f'WARN: no bbox found for {pid}')
        continue
    old = m.group(0)
    new = 'bbox: [' + ', '.join(str(v) for v in nb) + ']'
    if old != new:
        s = s[:j + m.start()] + new + s[j + m.end():]
open(parts_path, 'w').write(s)

print(f'updated manifest with {len(manifest)} models; bbox changes: {len(changed)}; missing stats: {missing_stats or "none"}')
for pid, old, new in changed:
    print(f'  {pid:28} {old} -> {new}')

subprocess.run([sys.executable, os.path.join(ROOT, 'scripts/gen-parts-extra.py')], check=True)
