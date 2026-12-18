#!/usr/bin/env python3
"""Generate a batch of Breadbox working IoT models, render QA shots from the
re-imported GLBs, write per-part generate.py wrappers + qa.md stubs and a
batch contact sheet.

Run from repo root:
    blender -b --python assets/models3d/_batches/batch-01/generate_batch.py

Sub-agents own their batch folder. To fix model defects, either edit `batch.json`
(supported config keys are read by iot_kit.py) or add a `tweaks.py` next to this
script with `def apply(cfg): ...` that adds/fixes Blender objects after
`iot_kit.build(cfg)` and before `finalize()`. Do NOT edit `_lib/` or other batches.
"""
import json
import os
import sys
import time

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(BASE, '../../../..'))
LIB = os.path.join(ROOT, 'assets/models3d/_lib')
sys.path.insert(0, LIB)
sys.path.insert(0, BASE)

import bpy  # noqa: E402
import blender_kit as K  # noqa: E402
import iot_kit as I  # noqa: E402

try:
    import tweaks  # type: ignore
except Exception:
    tweaks = None

BATCH = os.path.basename(BASE)
CFGS = json.load(open(os.path.join(BASE, 'batch.json')))
VIEWS = [('iso', 38, 26, 1000, 750), ('top', 0, 89, 900, 650), ('front', 0, 10, 900, 650)]
RES_SCALE = 0.82
SAMPLES = 16

WRAPPER = '''#!/usr/bin/env python3
"""Regenerate this single model (owned by BATCH_ID)."""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
sys.path.insert(0, os.path.join(ROOT, 'assets/models3d/_lib'))
sys.path.insert(0, os.path.join(ROOT, 'assets/models3d/_batches/BATCH_ID'))
import blender_kit as K
import iot_kit as I
try:
    import tweaks
except Exception:
    tweaks = None
CFG = json.loads(CFG_JSON)
K.reset_scene()
I.build(CFG)
if tweaks is not None and hasattr(tweaks, 'apply'):
    tweaks.apply(CFG)
K.finalize(CFG['id'], HERE, expected_bbox_mm=CFG['bbox'], tolerance_mm=2.5,
           views=VIEWS_JSON, res_scale=0.82, samples=16)
'''

QA_STUB = """# QA — {name} (`{id}`)

- **Batch:** {batch} · **Archetype:** `{arch}`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `{anim}`

## Stats (from re-imported GLB)
- Size: **{size} mm** vs target {bbox} mm → diff {diff} mm · within tolerance: **{within}**
- Triangles: **{tris}** · GLB: **{kb:.0f} KB** · objects: {objs}
- Materials: {mats}

## Sub-agent visual QA
- (to be completed after inspecting the batch contact sheet and all renders: defects found → fixes applied → final verdict)
"""


def main():
    t0 = time.time()
    results = []
    for cfg in CFGS:
        pid = cfg['id']
        out = os.path.join(ROOT, 'assets/models3d', pid)
        os.makedirs(out, exist_ok=True)
        K.reset_scene()
        I.build(cfg)
        if tweaks is not None and hasattr(tweaks, 'apply'):
            tweaks.apply(cfg)
        stats = K.finalize(
            pid, out, expected_bbox_mm=cfg['bbox'], tolerance_mm=2.5,
            views=VIEWS, res_scale=RES_SCALE, samples=SAMPLES,
        )
        # reproducible single-model wrapper
        wrapper = WRAPPER.replace('BATCH_ID', BATCH).replace('CFG_JSON', repr(json.dumps(cfg))).replace('VIEWS_JSON', repr(VIEWS))
        open(os.path.join(out, 'generate.py'), 'w').write(wrapper)
        # QA stub only if missing
        qa_path = os.path.join(out, 'qa.md')
        if not os.path.exists(qa_path):
            anim = ', '.join(sorted({n for n in _anim_names(pid)})) or '—'
            open(qa_path, 'w').write(QA_STUB.format(
                name=cfg['name'], id=pid, batch=BATCH, arch=cfg['archetype'], anim=anim,
                size=' × '.join(f'{v:g}' for v in stats['sizeMm']), bbox=cfg['bbox'],
                diff=stats.get('bboxDiffMm'), within=stats.get('bboxWithinTolerance'),
                tris=stats['triangles'], kb=stats['glbBytes'] / 1024, objs=stats['objects'],
                mats=', '.join(stats['materials']),
            ))
        results.append((cfg, stats))
        print(f"BATCH_MODEL {pid:28} tris={stats['triangles']:6} kb={stats['glbBytes']/1024:5.0f} size={stats['sizeMm']} bbox={stats.get('bboxWithinTolerance')}")
    _make_sheet(BATCH, results)
    print(f"BATCH_DONE {BATCH} {len(results)} models in {time.time()-t0:.1f}s")


def _anim_names(pid):
    out = []
    try:
        import struct
        glb = open(os.path.join(ROOT, 'assets/models3d', pid, 'model.glb'), 'rb').read()
        clen, _ = struct.unpack('<II', glb[12:20])
        j = json.loads(glb[20:20 + clen])
        for n in j.get('nodes', []):
            nm = n.get('name', '')
            if nm.startswith('ANIM_'):
                out.append(nm.split('_')[1] if '_' in nm else nm)
        # legacy names
        legacy = [n.get('name', '') for n in j.get('nodes', []) if any(k in n.get('name', '') for k in ('Servo_Horn', 'TT_Wheel', 'OLED_Pixels', 'LCD_Pixels'))]
        if legacy:
            out.append('legacy:' + ','.join(legacy[:4]))
    except Exception:
        pass
    return out


def _make_sheet(batch, results):
    try:
        from PIL import Image, ImageDraw, ImageFont
    except Exception:
        print('PIL unavailable; skipping contact sheet')
        return
    outdir = os.path.join(ROOT, 'assets/models3d/_qa/batches')
    os.makedirs(outdir, exist_ok=True)
    cols, rows = 3, 2
    cw, ch = 560, 470
    pad, head = 20, 74
    W = cols * cw + (cols + 1) * pad
    H = head + rows * ch + (rows + 1) * pad
    sheet = Image.new('RGB', (W, H), '#F4F4F2')
    d = ImageDraw.Draw(sheet)
    try:
        fb = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 28)
        fn = ImageFont.truetype('/usr/share/fonts/noto/NotoSans-Bold.ttf', 19)
        fm = ImageFont.truetype('/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Regular.ttf', 13)
    except Exception:
        fb = fn = fm = ImageFont.load_default()
    d.text((pad, 18), f'Breadbox — {batch} · working IoT models', font=fb, fill='#1A1A1A')
    for idx, (cfg, st) in enumerate(results):
        col, row = idx % cols, idx // cols
        x = pad + col * (cw + pad)
        y = head + pad + row * (ch + pad)
        d.rounded_rectangle((x, y, x + cw, y + ch), radius=14, fill='#FFFFFF', outline='#D8D8D2')
        iso = os.path.join(ROOT, 'assets/models3d', cfg['id'], 'shots', 'iso.png')
        if os.path.exists(iso):
            im = Image.open(iso).convert('RGB')
            im.thumbnail((cw - 24, 310), Image.LANCZOS)
            sheet.paste(im, (x + (cw - im.width) // 2, y + 10 + (310 - im.height) // 2))
        d.text((x + 18, y + 332), f"{idx+1+0:02d}  {cfg['name']}", font=fn, fill='#1A1A1A')
        d.text((x + 18, y + 362), f"{cfg['id']} · {cfg['archetype']}", font=fm, fill='#55554F')
        d.text((x + 18, y + 384), f"{st['triangles']} tris · {st['glbBytes']/1024:.0f} KB · {st['sizeMm']} mm", font=fm, fill='#55554F')
        ok = st.get('bboxWithinTolerance')
        d.text((x + 18, y + 408), f"bbox {cfg['bbox']} · {'BBOX OK' if ok else 'CHECK BBOX'}", font=fm, fill='#008A52' if ok else '#B45309')
    out = os.path.join(outdir, f'{batch}.png')
    sheet.save(out)
    print('SHEET', out)


if __name__ == '__main__':
    main()
