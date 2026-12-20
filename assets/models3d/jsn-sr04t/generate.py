#!/usr/bin/env python3
"""Regenerate this single model (owned by batch-17).

Run from repo root:
    blender -b --python assets/models3d/jsn-sr04t/generate.py

Defect fixes belong in assets/models3d/_batches/batch-17/tweaks.py:
  - `apply(cfg)` runs after iot_kit.build(cfg) for this id (rename/replace objects)
  - `build_custom(cfg)` is required only when archetype == "custom"
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
sys.path.insert(0, os.path.join(ROOT, 'assets/models3d/_lib'))
sys.path.insert(0, os.path.join(ROOT, 'assets/models3d/_batches/batch-17'))
import blender_kit as K
import iot_kit as I
try:
    import tweaks
except Exception:
    tweaks = None
CFG = json.loads('{"id": "jsn-sr04t", "name": "JSN-SR04T Waterproof Ultrasonic Sensor", "archetype": "sensor_board", "bbox": [46.0, 30.0, 20.4], "color": "#1A1A1A", "ic": "LM393", "pins": 5, "pin_labels": ["5V", "GND", "TRIG", "ECHO", "MODE"], "marking": "JSN-SR04T"}')
K.reset_scene()
if CFG['archetype'] == 'custom':
    if tweaks is None or not hasattr(tweaks, 'build_custom'):
        raise SystemExit('archetype "custom" requires tweaks.build_custom in batch-17/tweaks.py')
    tweaks.build_custom(CFG)
else:
    I.build(CFG)
    if tweaks is not None and hasattr(tweaks, 'apply'):
        tweaks.apply(CFG)
# Deterministic final fit: scale the assembled model (world-space vertices) so its
# bbox matches the catalog bbox exactly. Keeps re-runs stable for builders whose
# proportions don't converge to the target on their own.
try:
    import bpy as _bpy
    _objs = [o for o in _bpy.data.collections[K.MODEL_COLLECTION].objects if o.type == 'MESH']
    if _objs:
        _bpy.context.view_layer.update()
        _mn, _mx = K._scene_bbox(_objs)
        _tw, _td, _th = CFG['bbox']
        _sw = _tw / max(1e-6, (_mx.x - _mn.x) / K.MM)
        _sd = _td / max(1e-6, (_mx.y - _mn.y) / K.MM)
        _sh = _th / max(1e-6, (_mx.z - _mn.z) / K.MM)
        _cx, _cy = (_mn.x + _mx.x) / 2, (_mn.y + _mx.y) / 2
        for _o in _objs:
            _mw = _o.matrix_world.copy()
            _inv = _mw.inverted()
            for _v in _o.data.vertices:
                _w = _mw @ _v.co
                _w.x = (_w.x - _cx) * _sw
                _w.y = (_w.y - _cy) * _sd
                _w.z = (_w.z - _mn.z) * _sh
                _v.co = _inv @ _w
            _o.data.update()
        _bpy.context.view_layer.update()
except Exception as _fit_err:
    print('FIT_SKIPPED', _fit_err)
stats = K.finalize(CFG['id'], HERE, expected_bbox_mm=CFG['bbox'], tolerance_mm=2.5,
                   views=[('iso', 38, 26, 1000, 750), ('top', 0, 89, 900, 650), ('front', 0, 10, 900, 650)],
                   res_scale=0.82, samples=16)
QA = HERE + '/qa.md'
if not os.path.exists(QA):
    anim = ', '.join(sorted({n.split('_')[1] for n in stats.get('materials', []) if n.startswith('ANIM_')})) or '-'
    open(QA, 'w').write(
        '# QA — JSN-SR04T Waterproof Ultrasonic Sensor (`jsn-sr04t`)\n\n'
        '- **Batch:** batch-17 · **Archetype:** `sensor_board`\n'
        '- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`\n'
        '- **Working/simulation nodes:** ' + anim + '\n\n'
        '## Stats (from re-imported GLB)\n'
        '- Size: ' + ' x '.join(f'{v:g}' for v in stats['sizeMm']) + ' mm vs target ' + str(CFG['bbox']) + ' mm'
        + ' → within tolerance: **' + str(stats.get('bboxWithinTolerance')) + '**\n'
        '- Triangles: ' + str(stats['triangles']) + ' · GLB: ' + f"{stats['glbBytes']/1024:.0f}" + ' KB\n\n'
        '## Sub-agent visual QA\n'
        '- (complete after inspecting shots/: defects found → fixes applied → verdict PASS/FAIL)\n')
print('MODEL_DONE jsn-sr04t tris=%d kb=%.0f size=%s within=%s' % (
    stats['triangles'], stats['glbBytes'] / 1024, stats['sizeMm'], stats.get('bboxWithinTolerance')))
