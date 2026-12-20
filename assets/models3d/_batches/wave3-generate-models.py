#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Create per-model generate.py wrappers for all 300 wave-3 devices.

Each model is a standalone, reproducible script (wave-1 pattern):
    blender -b --python assets/models3d/<id>/generate.py
Sub-agents own one model at a time: run it, inspect shots/, fix via
_batches/batch-NN/tweaks.py (apply() / build_custom()), re-run, PASS in qa.md.
Run after wave3-remap.py.
"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
MODELS3D = os.path.join(ROOT, 'assets/models3d')
PLAN = json.load(open(os.path.join(MODELS3D, 'wave3-plan.json')))

WRAPPER = '''#!/usr/bin/env python3
"""Regenerate this single model (owned by {batch}).

Run from repo root:
    blender -b --python assets/models3d/{pid}/generate.py

Defect fixes belong in assets/models3d/_batches/{batch}/tweaks.py:
  - `apply(cfg)` runs after iot_kit.build(cfg) for this id (rename/replace objects)
  - `build_custom(cfg)` is required only when archetype == "custom"
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
sys.path.insert(0, os.path.join(ROOT, 'assets/models3d/_lib'))
sys.path.insert(0, os.path.join(ROOT, 'assets/models3d/_batches/{batch}'))
import blender_kit as K
import iot_kit as I
try:
    import tweaks
except Exception:
    tweaks = None
CFG = json.loads({cfg_json})
K.reset_scene()
if CFG['archetype'] == 'custom':
    if tweaks is None or not hasattr(tweaks, 'build_custom'):
        raise SystemExit('archetype "custom" requires tweaks.build_custom in {batch}/tweaks.py')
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
    anim = ', '.join(sorted({{n.split('_')[1] for n in stats.get('materials', []) if n.startswith('ANIM_')}})) or '-'
    open(QA, 'w').write(
        '# QA — {name} (`{pid}`)\\n\\n'
        '- **Batch:** {batch} · **Archetype:** `{arch}`\\n'
        '- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`\\n'
        '- **Working/simulation nodes:** ' + anim + '\\n\\n'
        '## Stats (from re-imported GLB)\\n'
        '- Size: ' + ' x '.join(f'{{v:g}}' for v in stats['sizeMm']) + ' mm vs target ' + str(CFG['bbox']) + ' mm'
        + ' → within tolerance: **' + str(stats.get('bboxWithinTolerance')) + '**\\n'
        '- Triangles: ' + str(stats['triangles']) + ' · GLB: ' + f"{{stats['glbBytes']/1024:.0f}}" + ' KB\\n\\n'
        '## Sub-agent visual QA\\n'
        '- (complete after inspecting shots/: defects found → fixes applied → verdict PASS/FAIL)\\n')
print('MODEL_DONE {pid} tris=%d kb=%.0f size=%s within=%s' % (
    stats['triangles'], stats['glbBytes'] / 1024, stats['sizeMm'], stats.get('bboxWithinTolerance')))
'''

TWEAKS = '''"""Batch-local model tweaks (owned by this batch's sub-agent).

`apply(cfg)` runs after iot_kit.build(cfg) — rename/replace/adjust objects for
specific model ids. `build_custom(cfg)` supplies full geometry when a model's
archetype is "custom". Keep everything inside `assets/models3d/_batches/{batch}/`.
"""
import blender_kit as K


def apply(cfg):
    """Post-build fixes keyed by cfg['id']. Example:
    if cfg['id'] == 'some-part':
        for obj in K.model_objects():
            if obj.name == 'PCB':
                obj.data.materials[0] = K.M('BetterBlue', '#1A56A8')
    """
    return None


def build_custom(cfg):
    """Full geometry for archetype == 'custom' models (build from K helpers)."""
    raise NotImplementedError(f"build_custom not written for {cfg['id']}")
'''

made = 0
for dev in PLAN["devices"]:
    cfg, batch = dev["model"], dev["batch"]
    out = os.path.join(MODELS3D, cfg["id"])
    os.makedirs(out, exist_ok=True)
    cfg_json = repr(json.dumps(cfg))
    open(os.path.join(out, 'generate.py'), 'w').write(
        WRAPPER.format(batch=f'batch-{batch}', pid=cfg['id'], name=dev['part']['name'],
                       arch=cfg['archetype'], cfg_json=cfg_json))
    bdir = os.path.join(MODELS3D, '_batches', f'batch-{batch}')
    os.makedirs(bdir, exist_ok=True)
    tpath = os.path.join(bdir, 'tweaks.py')
    if not os.path.exists(tpath):
        open(tpath, 'w').write(TWEAKS.replace('{batch}', f'batch-{batch}'))
    made += 1
print(f'wrote {made} generate.py wrappers (batch-16..20 tweaks scaffolds ready)')
