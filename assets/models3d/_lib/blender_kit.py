"""Shared Blender modelling + QA-render helpers for Breadbox 3D part models.

Conventions
-----------
* All helper dimensions / positions are in MILLIMETRES.
* Blender scene units: 1 Blender unit = 10 mm (1 cm). The glTF exporter writes
  those units 1:1, and the Breadbox Three.js scene uses 1 unit = 10 mm, so an
  exported GLB lines up with catalog bounding boxes and pin coordinates.
* Axes: +X right, +Y back (away from the viewer), -Y front, +Z up. The base of
  the part sits on Z = 0 and the bounding box is centred on X = 0, Y = 0.
* `finalize()` exports the GLB, re-imports the exported GLB into an empty scene
  and renders the QA screenshots from that re-imported file (so the screenshots
  prove what is actually inside the GLB, not just the source scene).
"""

from __future__ import annotations

import json
import math
import os
import time
from typing import Iterable, Sequence

import bpy
from mathutils import Vector

MM = 0.1  # 1 mm = 0.1 Blender units (cm)

MODEL_COLLECTION = "Model"
_MODEL_OBJECTS: list[bpy.types.Object] = []


# ───────────────────────────── colour / materials ─────────────────────────────


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_color: str) -> tuple[float, float, float, float]:
    h = hex_color.lstrip("#")
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (_srgb_to_linear(r), _srgb_to_linear(g), _srgb_to_linear(b), 1.0)


def mat(
    name: str,
    color: str,
    metallic: float = 0.0,
    roughness: float = 0.5,
    emission: str | None = None,
    emission_strength: float = 0.0,
    alpha: float = 1.0,
    transmission: float = 0.0,
    ior: float = 1.45,
    coat: float = 0.0,
):
    """Create (or fetch) a Principled BSDF material from an sRGB hex colour."""
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear(color)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["IOR"].default_value = ior
    bsdf.inputs["Alpha"].default_value = alpha
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = hex_to_linear(emission)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        try:
            m.surface_render_method = "DITHERED"
        except Exception:
            pass
        if hasattr(m, "blend_method"):
            m.blend_method = "BLEND"
    m.diffuse_color = hex_to_linear(color)
    return m


# ───────────────────────────── scene / collections ─────────────────────────────


def reset_scene() -> None:
    """Start from an empty scene with a fresh `Model` collection."""
    global _MODEL_OBJECTS
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _MODEL_OBJECTS = []
    scene = bpy.context.scene
    col = bpy.data.collections.new(MODEL_COLLECTION)
    scene.collection.children.link(col)


def _model_collection():
    col = bpy.data.collections.get(MODEL_COLLECTION)
    if col is None:
        col = bpy.data.collections.new(MODEL_COLLECTION)
        bpy.context.scene.collection.children.link(col)
    return col


def _register(obj: bpy.types.Object) -> bpy.types.Object:
    """Move an object into the Model collection and remember it for export."""
    col = _model_collection()
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    if obj not in _MODEL_OBJECTS:
        _MODEL_OBJECTS.append(obj)
    return obj


def _apply_modifier(obj: bpy.types.Object, mod: bpy.types.Modifier) -> None:
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def _shade_smooth_by_angle(obj: bpy.types.Object, angle_deg: float = 35.0) -> None:
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle_deg))
    except Exception:
        for p in obj.data.polygons:
            p.use_smooth = True


def _finish_primitive(
    obj: bpy.types.Object,
    material: bpy.types.Material | None,
    bevel: float,
    rot: Sequence[float] | None = None,
    smooth_angle: float = 35.0,
):
    if material is not None:
        obj.data.materials.append(material)
    if rot is not None:
        obj.rotation_euler = tuple(math.radians(a) for a in rot)
    # Apply rotation/scale so bevel widths and exported bounds are predictable.
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if bevel > 0:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel * MM
        mod.segments = 2
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(40)
        _apply_modifier(obj, mod)
    _shade_smooth_by_angle(obj, smooth_angle)
    return _register(obj)


# ───────────────────────────── primitives (mm) ─────────────────────────────


def box(
    name: str,
    size: tuple[float, float, float],
    loc: tuple[float, float, float],
    material: bpy.types.Material | None = None,
    bevel: float = 0.25,
    rot: tuple[float, float, float] | None = None,
    smooth_angle: float = 35.0,
):
    """Axis-aligned box; `size` = full (x, y, z) in mm, `loc` = centre in mm."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=tuple(v * MM for v in loc))
    obj = bpy.context.object
    obj.name = name
    obj.scale = tuple(v * MM for v in size)
    return _finish_primitive(obj, material, bevel, rot, smooth_angle)


def cyl(
    name: str,
    radius: float,
    depth: float,
    loc: tuple[float, float, float],
    material: bpy.types.Material | None = None,
    rot: tuple[float, float, float] | None = None,
    verts: int = 32,
    bevel: float = 0.15,
    smooth_angle: float = 35.0,
):
    """Solid cylinder (default axis +Z). `radius` / `depth` in mm."""
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=verts,
        radius=radius * MM,
        depth=depth * MM,
        location=tuple(v * MM for v in loc),
    )
    obj = bpy.context.object
    obj.name = name
    return _finish_primitive(obj, material, bevel, rot, smooth_angle)


def cone(
    name: str,
    r1: float,
    r2: float,
    depth: float,
    loc: tuple[float, float, float],
    material: bpy.types.Material | None = None,
    rot: tuple[float, float, float] | None = None,
    verts: int = 32,
    bevel: float = 0.1,
    smooth_angle: float = 35.0,
):
    """Frustum / cone with bottom radius r1 and top radius r2 (axis +Z)."""
    bpy.ops.mesh.primitive_cone_add(
        vertices=verts,
        radius1=r1 * MM,
        radius2=r2 * MM,
        depth=depth * MM,
        location=tuple(v * MM for v in loc),
    )
    obj = bpy.context.object
    obj.name = name
    return _finish_primitive(obj, material, bevel, rot, smooth_angle)


def sphere(
    name: str,
    radius: float,
    loc: tuple[float, float, float],
    material: bpy.types.Material | None = None,
    scale: tuple[float, float, float] = (1, 1, 1),
    segments: int = 24,
    rings: int = 12,
):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=segments,
        ring_count=rings,
        radius=radius * MM,
        location=tuple(v * MM for v in loc),
    )
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    return _finish_primitive(obj, material, 0.0, None, 60.0)


def ring(
    name: str,
    outer_radius: float,
    inner_radius: float,
    depth: float,
    loc: tuple[float, float, float],
    material: bpy.types.Material | None = None,
    rot: tuple[float, float, float] | None = None,
    verts: int = 40,
    bevel: float = 0.0,
):
    """Hollow ring / tube along +Z (good for wheels, bezels, standoffs)."""
    import bmesh

    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for z in (-depth / 2 * MM, depth / 2 * MM):
        ring_verts = []
        for i in range(verts):
            a = 2 * math.pi * i / verts
            ring_verts.append(
                (
                    bm.verts.new((math.cos(a) * outer_radius * MM, math.sin(a) * outer_radius * MM, z)),
                    bm.verts.new((math.cos(a) * inner_radius * MM, math.sin(a) * inner_radius * MM, z)),
                )
            )
        rings.append(ring_verts)
    for i in range(verts):
        j = (i + 1) % verts
        ob0, ib0 = rings[0][i]
        ob1, ib1 = rings[0][j]
        ot0, it0 = rings[1][i]
        ot1, it1 = rings[1][j]
        # outer wall
        bm.faces.new((ob0, ob1, ot1, ot0))
        # inner wall
        bm.faces.new((ib1, ib0, it0, it1))
        # top ring
        bm.faces.new((ot0, ot1, it1, it0))
        # bottom ring
        bm.faces.new((ob1, ob0, ib0, ib1))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * MM for v in loc)
    return _finish_primitive(obj, material, bevel, rot, 45.0)


def plane(
    name: str,
    size: tuple[float, float],
    loc: tuple[float, float, float],
    material: bpy.types.Material | None = None,
    rot: tuple[float, float, float] | None = None,
):
    """Flat rectangular plane (default in XY plane, normal +Z)."""
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=tuple(v * MM for v in loc))
    obj = bpy.context.object
    obj.name = name
    obj.scale = (size[0] * MM, size[1] * MM, 1.0)
    return _finish_primitive(obj, material, 0.0, rot, 35.0)


def text(
    name: str,
    body: str,
    size: float,
    loc: tuple[float, float, float],
    material: bpy.types.Material | None = None,
    rot: tuple[float, float, float] | None = None,
    extrude: float = 0.08,
    align: str = "CENTER",
    bold: bool = False,
):
    """Extruded text converted to a mesh. Default lies in XY plane (reads from +Z)."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size * MM
    curve.align_x = align
    curve.align_y = "CENTER"
    curve.extrude = extrude * MM
    curve.offset = (0.02 * MM) if bold else 0.0
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * MM for v in loc)
    if rot is not None:
        obj.rotation_euler = tuple(math.radians(a) for a in rot)
    if material is not None:
        obj.data.materials.append(material)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return _register(obj)


def cut(target: bpy.types.Object, cutter: bpy.types.Object) -> None:
    """Boolean-subtract `cutter` from `target` and delete the cutter."""
    bpy.context.view_layer.objects.active = target
    mod = target.modifiers.new("cut", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    mod.object = cutter
    _apply_modifier(target, mod)
    if cutter in _MODEL_OBJECTS:
        _MODEL_OBJECTS.remove(cutter)
    bpy.data.objects.remove(cutter, do_unlink=True)


def hole(
    target: bpy.types.Object,
    x: float,
    y: float,
    radius: float,
    z_center: float | None = None,
    depth: float = 20.0,
    verts: int = 24,
) -> None:
    """Cut a vertical circular hole through `target` at (x, y) mm."""
    if z_center is None:
        z_center = target.location.z / MM
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=verts,
        radius=radius * MM,
        depth=depth * MM,
        location=(x * MM, y * MM, z_center * MM),
    )
    cutter = bpy.context.object
    cutter.name = "cutter"
    cut(target, cutter)


def join(name: str, objects: Iterable[bpy.types.Object]):
    """Join several objects into one (first object becomes the result)."""
    objs = [o for o in objects if o is not None]
    if not objs:
        raise ValueError("join() needs at least one object")
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.object
    obj.name = name
    return obj


# ───────────────────────────── export + QA renders ─────────────────────────────


def _scene_bbox(objects: Sequence[bpy.types.Object]):
    deps = bpy.context.evaluated_depsgraph_get()
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for obj in objects:
        if obj.type != "MESH":
            continue
        ev = obj.evaluated_get(deps)
        for corner in ev.bound_box:
            w = obj.matrix_world @ Vector(corner)
            mins.x = min(mins.x, w.x)
            mins.y = min(mins.y, w.y)
            mins.z = min(mins.z, w.z)
            maxs.x = max(maxs.x, w.x)
            maxs.y = max(maxs.y, w.y)
            maxs.z = max(maxs.z, w.z)
    return mins, maxs


def export_glb(path: str) -> dict:
    """Export every object in the Model collection to a GLB."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    model_objs = [o for o in _model_collection().objects if o.type == "MESH"]
    if not model_objs:
        raise RuntimeError("No mesh objects in the Model collection — nothing to export")
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in model_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = model_objs[0]
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_cameras=False,
        export_lights=False,
        export_extras=False,
    )
    return {"file": path, "objects": len(model_objs)}


def _studio_scene(bbox_min: Vector, bbox_max: Vector, samples: int = 48):
    """Create a neutral studio (backdrop, lights, cameras) around the imported GLB."""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    try:
        scene.eevee.taa_render_samples = samples
        scene.eevee.use_raytracing = True
    except Exception:
        pass

    # World — soft warm grey studio.
    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = hex_to_linear("#E4E3DD")
    bg.inputs["Strength"].default_value = 0.45
    scene.world = world

    # Ground plane just below the model base.
    bpy.ops.mesh.primitive_plane_add(size=60.0, location=(0, 0, bbox_min.z - 0.01))
    ground = bpy.context.object
    ground.name = "QA_Ground"
    gm = mat("QA_Ground", "#DEDDD6", roughness=0.95, metallic=0.0)
    ground.data.materials.append(gm)

    centre = (bbox_min + bbox_max) * 0.5

    def sun(name, direction, energy, color, angle_deg=18.0):
        data = bpy.data.lights.new(name, "SUN")
        data.energy = energy
        data.color = color
        data.angle = math.radians(angle_deg)
        obj = bpy.data.objects.new(name, data)
        scene.collection.objects.link(obj)
        obj.location = centre + Vector(direction) * 8.0
        obj.rotation_euler = (-Vector(direction)).to_track_quat("-Z", "Y").to_euler()
        return obj

    # Sun lights keep exposure identical for a 12 mm sensor and a 70 mm board.
    sun("Key", (-0.55, -0.7, 1.0), 3.2, (1.0, 0.97, 0.93), 12)
    sun("Fill", (0.9, -0.45, 0.55), 1.1, (0.90, 0.95, 1.0), 30)
    sun("Rim", (0.25, 0.95, 0.7), 1.5, (1.0, 1.0, 1.0), 22)

    cam_data = bpy.data.cameras.new("QA_Cam")
    cam_data.type = "ORTHO"
    cam = bpy.data.objects.new("QA_Cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    return cam, centre, bbox_min, bbox_max


def _place_camera(cam, centre: Vector, bbox_min: Vector, bbox_max: Vector, az_deg: float, el_deg: float, margin: float = 1.16):
    az = math.radians(az_deg)
    el = math.radians(el_deg)
    # Camera sits at azimuth az around +Z, measuring from the -Y (front) axis toward +X.
    direction = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    span = max((bbox_max - bbox_min).x, (bbox_max - bbox_min).y, (bbox_max - bbox_min).z)
    cam.location = centre + direction * (span * 8 + 10)
    cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()

    # Fit orthographic scale from projected bounding-box corners.
    rot = cam.rotation_euler.to_matrix()
    right = rot @ Vector((1, 0, 0))
    up = rot @ Vector((0, 1, 0))
    corners = [
        Vector((x, y, z))
        for x in (bbox_min.x, bbox_max.x)
        for y in (bbox_min.y, bbox_max.y)
        for z in (bbox_min.z, bbox_max.z)
    ]
    xs = [(c - centre).dot(right) for c in corners]
    ys = [(c - centre).dot(up) for c in corners]
    width = max(xs) - min(xs)
    height = max(ys) - min(ys)
    cam.data.ortho_scale = max(width, height * (1200 / 900)) * margin
    # Centre the projected bbox precisely.
    mid = right * ((max(xs) + min(xs)) * 0.5) + up * ((max(ys) + min(ys)) * 0.5)
    cam.location = centre + mid + direction * (span * 8 + 10)


DEFAULT_VIEWS = [
    ("iso", 38, 26, 1200, 900),
    ("front", 0, 10, 1100, 800),
    ("top", 0, 89, 1100, 800),
    ("back", 218, 24, 1100, 800),
]


def render_glb(
    glb_path: str,
    out_dir: str,
    prefix: str = "",
    views: Sequence[Sequence] | None = None,
    res_scale: float = 1.0,
    samples: int = 48,
) -> dict:
    """Re-import the exported GLB into an empty scene, render QA views, return stats."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    imported = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not imported:
        raise RuntimeError("GLB import produced no meshes")
    bpy.context.view_layer.update()
    bbox_min, bbox_max = _scene_bbox(imported)
    cam, centre, bmin, bmax = _studio_scene(bbox_min, bbox_max, samples=samples)

    shots_dir = os.path.join(out_dir, "shots")
    os.makedirs(shots_dir, exist_ok=True)
    scene = bpy.context.scene
    view_list = list(views) if views is not None else DEFAULT_VIEWS
    rendered = []
    for view, az, el, w, h in view_list:
        _place_camera(cam, centre, bmin, bmax, az, el)
        scene.render.resolution_x = max(320, int(w * res_scale))
        scene.render.resolution_y = max(240, int(h * res_scale))
        name = f"{prefix}{view}.png" if prefix else f"{view}.png"
        scene.render.filepath = os.path.join(shots_dir, name)
        bpy.ops.render.render(write_still=True)
        rendered.append(os.path.join("shots", name))

    tris = 0
    for o in imported:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            tris += len(o.data.loop_triangles)
    size_mm = [(bmax[i] - bmin[i]) * 10.0 for i in range(3)]
    stats = {
        "glb": os.path.relpath(glb_path, out_dir),
        "glbBytes": os.path.getsize(glb_path),
        "objects": len(imported),
        "triangles": tris,
        "materials": sorted({m.name for o in imported if o.type == "MESH" for m in o.data.materials if m}),
        "bboxMinMm": [round(v * 10.0, 2) for v in bmin],
        "bboxMaxMm": [round(v * 10.0, 2) for v in bmax],
        "sizeMm": [round(v, 2) for v in size_mm],
        "renders": rendered,
    }
    return stats


def finalize(
    part_id: str,
    out_dir: str,
    expected_bbox_mm: Sequence[float] | None = None,
    tolerance_mm: float = 1.5,
    views: Sequence[Sequence] | None = None,
    res_scale: float = 1.0,
    samples: int = 48,
) -> dict:
    """Export `out_dir/model.glb`, render QA shots from the GLB, write `stats.json`."""
    glb_path = os.path.join(out_dir, "model.glb")
    export_glb(glb_path)
    stats = render_glb(glb_path, out_dir, views=views, res_scale=res_scale, samples=samples)
    stats["partId"] = part_id
    if expected_bbox_mm is not None:
        stats["expectedBboxMm"] = [float(v) for v in expected_bbox_mm]
        diff = [round(stats["sizeMm"][i] - expected_bbox_mm[i], 2) for i in range(3)]
        stats["bboxDiffMm"] = diff
        stats["bboxWithinTolerance"] = all(abs(d) <= tolerance_mm for d in diff)
    with open(os.path.join(out_dir, "stats.json"), "w") as f:
        json.dump(stats, f, indent=2)
    print("FINALIZE_STATS " + json.dumps(stats))
    return stats
