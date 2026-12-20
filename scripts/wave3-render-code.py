#!/usr/bin/env python3
"""Deterministic code renderer for wave-3 2D graphics (Blender headless).

For each wave-3 part GLB (assets/models3d/<id>/model.glb) renders three
transparent-film PNGs:
  <out>/top/<id>.png      straight-down orthographic top view (right=+X, up=+Y)
  <out>/bottom/<id>.png   straight-up orthographic underside, horizontally
                          mirrored so left/right ports align with the top view
  <out>/iso/<id>.png      3/4 orthographic studio view for the display thumbnail

Run:
  blender -b --python scripts/wave3-render-code.py -- --out /tmp/opencode/wave3-code [--shard i/n]
"""
import argparse
import json
import math
import os
import sys

import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CATALOG = os.path.join(ROOT, 'assets/part-graphics/wave3-catalog.json')


def parse_args():
    argv = sys.argv
    argv = argv[argv.index('--') + 1:] if '--' in argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='/tmp/opencode/wave3-code')
    ap.add_argument('--shard', default='0/1')
    ap.add_argument('--only', nargs='*')
    return ap.parse_args(argv)


def hex_to_linear(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple(((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in c) + (1.0,)


def scene_bbox(objects):
    deps = bpy.context.evaluated_depsgraph_get()
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for obj in objects:
        if obj.type != 'MESH':
            continue
        ev = obj.evaluated_get(deps)
        for corner in ev.bound_box:
            w = obj.matrix_world @ Vector(corner)
            mn.x = min(mn.x, w.x); mn.y = min(mn.y, w.y); mn.z = min(mn.z, w.z)
            mx.x = max(mx.x, w.x); mx.y = max(mx.y, w.y); mx.z = max(mx.z, w.z)
    return mn, mx


def setup_scene():
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.image_settings.color_depth = '8'
    scene.render.film_transparent = True
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    try:
        scene.eevee.taa_render_samples = 8
        scene.eevee.use_raytracing = False
    except Exception:
        pass
    world = bpy.data.worlds.new('CodeWorld')
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = hex_to_linear('#E4E3DD')
    bg.inputs['Strength'].default_value = 0.5
    scene.world = world
    cam_data = bpy.data.cameras.new('CodeCam')
    cam_data.type = 'ORTHO'
    cam = bpy.data.objects.new('CodeCam', cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def set_lights(centre, below=False):
    for o in list(bpy.context.scene.objects):
        if o.type == 'LIGHT':
            bpy.data.objects.remove(o, do_unlink=True)
    defs = [
        ((-0.55, -0.7, 1.0), 3.2, (1.0, 0.97, 0.93), 12),
        ((0.9, -0.45, 0.55), 1.1, (0.90, 0.95, 1.0), 30),
        ((0.25, 0.95, 0.7), 1.5, (1.0, 1.0, 1.0), 22),
    ]
    for i, (d, energy, col, ang) in enumerate(defs):
        direction = Vector(d)
        if below:
            direction.z = -abs(direction.z)
        direction.normalize()
        data = bpy.data.lights.new(f'CodeSun{i}', 'SUN')
        data.energy = energy
        data.color = col
        data.angle = math.radians(ang)
        obj = bpy.data.objects.new(f'CodeSun{i}', data)
        bpy.context.scene.collection.objects.link(obj)
        obj.location = centre + direction * 8.0
        obj.rotation_euler = (-direction).to_track_quat('-Z', 'Y').to_euler()


def render_model(pid, glb_path, out_dir):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    if not objs:
        raise RuntimeError(f'no meshes in {glb_path}')
    bpy.context.view_layer.update()
    mn, mx = scene_bbox(objs)
    centre = (mn + mx) * 0.5
    span = max(mx.x - mn.x, mx.y - mn.y, mx.z - mn.z)
    dist = span * 8 + 10
    scene, cam = setup_scene()

    # --- top view -----------------------------------------------------------
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    cam.rotation_euler = (0.0, 0.0, 0.0)
    cam.location = (centre.x, centre.y, mx.z + dist)
    cam.data.ortho_scale = max(mx.x - mn.x, mx.y - mn.y) * 1.12
    set_lights(centre, below=False)
    os.makedirs(os.path.join(out_dir, 'top'), exist_ok=True)
    scene.render.filepath = os.path.join(out_dir, 'top', f'{pid}.png')
    bpy.ops.render.render(write_still=True)

    # --- bottom view (render, then horizontally mirror with PIL afterwards) -
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    cam.rotation_euler = (0.0, math.pi, 0.0)  # looks +Z, right=-X, up=+Y
    cam.location = (centre.x, centre.y, mn.z - dist)
    cam.data.ortho_scale = max(mx.x - mn.x, mx.y - mn.y) * 1.12
    set_lights(centre, below=True)
    os.makedirs(os.path.join(out_dir, 'bottom'), exist_ok=True)
    scene.render.filepath = os.path.join(out_dir, 'bottom', f'{pid}.png')
    bpy.ops.render.render(write_still=True)
    # Horizontal mirror so left/right ports align with the top view.
    try:
        from PIL import Image, ImageOps
        p = scene.render.filepath
        im = Image.open(p)
        ImageOps.mirror(im).save(p)
    except Exception as e:
        print('MIRROR_WARN', pid, e)

    # --- iso / display view ------------------------------------------------
    res_x, res_y = 640, 480
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    az = math.radians(38)
    el = math.radians(26)
    direction = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = centre + direction * dist
    cam.rotation_euler = (-direction).to_track_quat('-Z', 'Y').to_euler()
    rot = cam.rotation_euler.to_matrix()
    right = rot @ Vector((1, 0, 0))
    up = rot @ Vector((0, 1, 0))
    corners = [Vector((x, y, z)) for x in (mn.x, mx.x) for y in (mn.y, mx.y) for z in (mn.z, mx.z)]
    xs = [(c - centre).dot(right) for c in corners]
    ys = [(c - centre).dot(up) for c in corners]
    w_proj = max(xs) - min(xs)
    h_proj = max(ys) - min(ys)
    cam.data.ortho_scale = max(w_proj, h_proj * (res_x / res_y)) * 1.12
    mid = right * ((max(xs) + min(xs)) * 0.5) + up * ((max(ys) + min(ys)) * 0.5)
    cam.location = centre + mid + direction * dist
    set_lights(centre, below=False)
    os.makedirs(os.path.join(out_dir, 'iso'), exist_ok=True)
    scene.render.filepath = os.path.join(out_dir, 'iso', f'{pid}.png')
    bpy.ops.render.render(write_still=True)


def main():
    args = parse_args()
    catalog = json.load(open(CATALOG))
    ids = [p['id'] for p in catalog]
    if args.only:
        wanted = set(args.only)
        ids = [i for i in ids if i in wanted]
    idx, n = (int(x) for x in args.shard.split('/'))
    ids = [pid for k, pid in enumerate(ids) if k % n == idx]
    os.makedirs(args.out, exist_ok=True)
    done = 0
    for pid in ids:
        glb = os.path.join(ROOT, 'assets/models3d', pid, 'model.glb')
        if not os.path.exists(glb):
            print('MISSING_GLB', pid)
            continue
        if all(os.path.exists(os.path.join(args.out, v, f'{pid}.png')) and
               os.path.getsize(os.path.join(args.out, v, f'{pid}.png')) > 2000
               for v in ('top', 'bottom', 'iso')):
            done += 1
            continue
        try:
            render_model(pid, glb, args.out)
            done += 1
            print(f'RENDERED {pid} [{done}/{len(ids)}]', flush=True)
        except Exception as e:
            print('RENDER_FAIL', pid, repr(e), flush=True)
    print(f'SHARD_DONE {idx}/{n} rendered={done}/{len(ids)}')


if __name__ == '__main__':
    main()
