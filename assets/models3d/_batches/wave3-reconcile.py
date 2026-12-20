#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Reconcile wave3-plan.json bboxes with measured GLB stats (wave-2 pattern).

For every device that has assets/models3d/<id>/stats.json, set its target bbox
to the measured re-imported GLB size (0.1 mm). Also writes
assets/models3d/wave3-manifest.json (plan configs with measured bboxes).
Run after sub-agent QA fixes:  python3 assets/models3d/_batches/wave3-reconcile.py
"""
import json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
MODELS3D = os.path.join(ROOT, 'assets/models3d')
PLAN_PATH = os.path.join(MODELS3D, 'wave3-plan.json')

plan = json.load(open(PLAN_PATH))
changed, missing, bbox_fail = [], [], []
for dev in plan['devices']:
    m = dev['model']
    pid = m['id']
    sp = os.path.join(MODELS3D, pid, 'stats.json')
    if not os.path.exists(sp):
        missing.append(pid)
        continue
    st = json.load(open(sp))
    if st.get('bboxWithinTolerance') is False:
        bbox_fail.append((pid, st['sizeMm'], st.get('expectedBboxMm')))
    new_bbox = [round(float(v), 1) for v in st['sizeMm']]
    if new_bbox != m['bbox']:
        changed.append((pid, m['bbox'], new_bbox))
        m['bbox'] = new_bbox

json.dump(plan, open(PLAN_PATH, 'w'), indent=1, ensure_ascii=False)
json.dump([d['model'] for d in plan['devices']], open(os.path.join(MODELS3D, 'wave3-manifest.json'), 'w'), indent=1)

print(f'reconciled bboxes: {len(changed)} changed, {len(plan["devices"]) - len(missing)}/{len(plan["devices"])} measured, {len(missing)} not yet built')
for pid, old, new in changed[:200]:
    print(f'  {pid:28} {old} -> {new}')
if bbox_fail:
    print(f'still outside tolerance before reconcile: {len(bbox_fail)}')
    for pid, sz, exp in bbox_fail:
        print(f'  {pid:28} {sz} vs {exp}')

# regenerate per-model generate.py wrappers with the reconciled CFG
subprocess.run([sys.executable, os.path.join(HERE, 'wave3-generate-models.py')], check=True)
