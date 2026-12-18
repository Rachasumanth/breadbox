"""Breadbox 3D model — DHT11 temperature & humidity sensor (catalog id `dht11`).

Run:  blender -b --python assets/models3d/dht11/generate.py

Layout (mm): +X right, +Y back, -Y front, +Z up. Base sits on Z = 0 and the
overall bounding box (housing + pins + mounting ear) is centred on X/Y by
`centre_model()` at the end of `build()`.

Real-part cues modelled:
  * blue rounded plastic housing (~15.0 x 11.6 x 5.5 mm) on four tiny feet,
    with a slightly inset darker base skirt forming a moulded seam line;
  * lighter-blue grille plate on top with a 4 x 5 grid of recessed vent slots
    (rounded openings, thin blue ribs) over a dark inner cavity holding a PCB
    hint and a small ceramic humidity-sensor block;
  * 4 gold leads on a 2.54 mm pitch (x = -3.81, -1.27, +1.27, +3.81) exiting
    moulded bosses on the +Y (back) edge near the base (z = 1.55);
  * moulded -X mounting ear with a vertical through-hole;
  * white "DHT11" / "AOSONG" front marking, back "PIN1" legend + square pad
    above pin 1, and a small white pin-1 dot on the grille border.
"""

import math
import os
import sys

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")

import bmesh
import bpy

import blender_kit as K

OUT = "/home/sumanth/breadbox/assets/models3d/dht11"
MM = K.MM

# ───────────────────────────── local helpers ─────────────────────────────


def rounded_prism(
    name,
    w,
    d,
    z0,
    z1,
    r,
    seg=8,
    center=(0.0, 0.0),
    material=None,
    bevel=0.0,
    bevel_seg=3,
    bevel_top=True,
    bevel_bottom=True,
    smooth_angle=35.0,
):
    """Rounded-rectangle footprint prism between z0 and z1 (mm), optional rim bevel."""
    cx, cy = center
    hw, hd = w / 2.0, d / 2.0
    pts = []
    for ox, oy, a0 in (
        (hw - r, hd - r, 0.0),
        (-(hw - r), hd - r, 90.0),
        (-(hw - r), -(hd - r), 180.0),
        (hw - r, -(hd - r), 270.0),
    ):
        for i in range(seg + 1):
            a = math.radians(a0 + 90.0 * i / seg)
            pts.append((cx + ox + r * math.cos(a), cy + oy + r * math.sin(a)))

    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    vb = [bm.verts.new((x * MM, y * MM, z0 * MM)) for x, y in pts]
    vt = [bm.verts.new((x * MM, y * MM, z1 * MM)) for x, y in pts]
    n = len(pts)
    bm.faces.new(list(reversed(vb)))
    bm.faces.new(vt)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((vb[i], vb[j], vt[j], vt[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    if bevel > 0:
        z0r, z1r = round(z0 * MM, 5), round(z1 * MM, 5)
        edges = []
        for e in bm.edges:
            za = round(e.verts[0].co.z, 5)
            zb = round(e.verts[1].co.z, 5)
            if za == zb and (
                (za == z0r and bevel_bottom) or (za == z1r and bevel_top)
            ):
                edges.append(e)
        if edges:
            bmesh.ops.bevel(
                bm,
                geom=edges,
                offset=bevel * MM,
                offset_type="OFFSET",
                segments=bevel_seg,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )

    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    K._register(obj)
    K._shade_smooth_by_angle(obj, smooth_angle)
    return obj


def embossed_text(
    name,
    body,
    size,
    loc,
    material,
    rot,
    extrude=0.10,
    align="CENTER",
    offset=0.0,
    resolution=4,
):
    """Extruded text mesh with a controllable outline offset (heavier moulded strokes)."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size * MM
    curve.align_x = align
    curve.align_y = "CENTER"
    curve.extrude = extrude * MM
    curve.offset = offset * MM
    curve.resolution_u = resolution
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * MM for v in loc)
    obj.rotation_euler = tuple(math.radians(a) for a in rot)
    obj.data.materials.append(material)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return K._register(obj)


def lead_pin(
    name,
    x,
    z,
    y0,
    y_shoulder,
    y_tip,
    w,
    h,
    tip_w,
    tip_h,
    material,
    bevel=0.05,
):
    """Flat stamped lead along +Y with a chamfered / tapered tip."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for y, ww, hh in ((y0, w, h), (y_shoulder, w, h), (y_tip, tip_w, tip_h)):
        rings.append(
            [
                bm.verts.new(((x - ww / 2.0) * MM, y * MM, (z - hh / 2.0) * MM)),
                bm.verts.new(((x + ww / 2.0) * MM, y * MM, (z - hh / 2.0) * MM)),
                bm.verts.new(((x + ww / 2.0) * MM, y * MM, (z + hh / 2.0) * MM)),
                bm.verts.new(((x - ww / 2.0) * MM, y * MM, (z + hh / 2.0) * MM)),
            ]
        )
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    for a, b in zip(rings[:-1], rings[1:]):
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel * MM,
            offset_type="OFFSET",
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(material)
    K._register(obj)
    K._shade_smooth_by_angle(obj, 35.0)
    return obj


def centre_model():
    """Shift every model object so the overall bbox is centred on X/Y with min Z = 0."""
    bpy.context.view_layer.update()
    objs = [o for o in bpy.data.collections[K.MODEL_COLLECTION].objects if o.type == "MESH"]
    mins, maxs = K._scene_bbox(objs)
    dx = -(mins.x + maxs.x) * 0.5
    dy = -(mins.y + maxs.y) * 0.5
    dz = -mins.z
    for o in objs:
        o.location.x += dx
        o.location.y += dy
        o.location.z += dz
    bpy.context.view_layer.update()
    mins, maxs = K._scene_bbox(objs)
    print(
        "CENTRE_SHIFT_MM dx=%.3f dy=%.3f dz=%.3f -> bbox min=[%.2f, %.2f, %.2f] max=[%.2f, %.2f, %.2f]"
        % (
            dx * 10, dy * 10, dz * 10,
            mins.x * 10, mins.y * 10, mins.z * 10,
            maxs.x * 10, maxs.y * 10, maxs.z * 10,
        )
    )


# ───────────────────────────── dimensions (mm) ─────────────────────────────
# All positions below are relative to the housing centre (0, 0) on the bench.

BODY_W = 15.00         # X — blue housing width
BODY_D = 11.60         # Y — blue housing depth
BODY_R = 1.05          # vertical corner radius
BODY_BEVEL = 0.30

FOOT_H = 0.20          # feet lift the housing slightly off the bench
SEAM_Z = 1.15          # top of the darker base skirt (moulded seam line)
BODY_Z0 = 1.05         # upper shell starts 0.10 mm below the skirt top (overhang step)
BODY_Z1 = 5.36         # body top (grille plate adds 0.34 mm -> 5.70 total)
SKIRT_INSET = 0.10     # skirt is inset from the upper shell -> shadow seam

PLATE_W = BODY_W - 0.28        # lighter-blue grille plate, inset 0.14 -> seam
PLATE_D = BODY_D - 0.28
PLATE_Z0 = 5.26
PLATE_Z1 = 5.70
PLATE_R = 1.00
PLATE_BEVEL = 0.22

CAVITY_W = 13.20       # dark inner cavity under the grille
CAVITY_D = 9.80
CAVITY_Z0 = 3.55
CAVITY_R = 0.55
FLOOR_TOP = 4.25
PCB_TOP = 4.42

SLOT_COLS = 4
SLOT_ROWS = 5
SLOT_W = 2.36          # slot opening X
SLOT_D = 1.24          # slot opening Y
SLOT_PITCH_X = 3.22    # -> rib 0.86 mm
SLOT_PITCH_Y = 1.90    # -> rib 0.66 mm
SLOT_BEVEL = 0.16
SLOT_CUT_Z = 5.50      # cutter centre (spans 4.95..6.05)
SLOT_XS = [(c - (SLOT_COLS - 1) / 2.0) * SLOT_PITCH_X for c in range(SLOT_COLS)]
SLOT_YS = [(r - (SLOT_ROWS - 1) / 2.0) * SLOT_PITCH_Y for r in range(SLOT_ROWS)]

PIN_XS = (-3.81, -1.27, 1.27, 3.81)   # 2.54 mm pitch
PIN_Z = 1.55
PIN_W = 0.66
PIN_H = 0.44
PIN_Y0 = BODY_D / 2.0 - 1.20          # embedded inside the housing
PIN_Y_SHOULDER = BODY_D / 2.0 + 1.16
PIN_Y_TIP = BODY_D / 2.0 + 1.40       # protrudes 1.40 mm beyond the +Y face
PIN_TIP_W = 0.42
PIN_TIP_H = 0.25
BOSS_W = 0.98
BOSS_H = 0.90
BOSS_Y0 = BODY_D / 2.0 - 0.08
BOSS_Y1 = BODY_D / 2.0 + 0.34

EAR_PROTRUDE = 1.25    # mounting ear beyond the -X housing face
EAR_EMBED = 0.40       # how far the ear root sinks into the housing
EAR_Y = -1.60          # ear centre along Y
EAR_W = 3.80           # ear width along Y
EAR_H = 2.00           # ear height along Z
EAR_Z = 1.85           # ear centre height
EAR_BEVEL = 0.22
EAR_HOLE_R = 0.32
EAR_OUTER_X = -BODY_W / 2.0 - EAR_PROTRUDE
EAR_HOLE_X = EAR_OUTER_X + 0.625

TEXT_PROUD = 0.070     # markings stand proud of the housing wall by < 0.1 mm
TEXT_EXTRUDE = 0.080   # half-thickness of extruded text; centre = face - (EXTRUDE - PROUD)


def build():
    K.reset_scene()

    # ── materials ──────────────────────────────────────────────────────────
    blue_body = K.mat("DHT11_Blue_Housing", "#1A5FC4", roughness=0.38, coat=0.25)
    blue_grille = K.mat("DHT11_Blue_Grille", "#3F8FEA", roughness=0.36, coat=0.25)
    blue_dark = K.mat("DHT11_Blue_Dark", "#144A9E", roughness=0.45, coat=0.15)
    cavity = K.mat("DHT11_Cavity_Dark", "#050D16", roughness=0.90)
    inner_pcb = K.mat("DHT11_Inner_PCB", "#0C2A25", roughness=0.65)
    ceramic = K.mat("DHT11_Sensor_Ceramic", "#8E8672", roughness=0.78)
    pin_gold = K.mat("DHT11_Pin_Gold", "#E2CC8A", metallic=0.95, roughness=0.22)
    white = K.mat("DHT11_Marking_White", "#F2F6FC", roughness=0.45)

    # ── 1. darker base skirt (moulded seam) + upper housing shell ───────────
    rounded_prism(
        "BaseSkirt",
        BODY_W - 2 * SKIRT_INSET, BODY_D - 2 * SKIRT_INSET, FOOT_H, SEAM_Z + 0.06,
        BODY_R - SKIRT_INSET, seg=8, material=blue_dark, bevel=0.14, bevel_seg=2,
        bevel_top=False,
    )
    body = rounded_prism(
        "HousingBody", BODY_W, BODY_D, BODY_Z0, BODY_Z1, BODY_R,
        seg=8, material=blue_body, bevel=BODY_BEVEL, bevel_seg=3, bevel_bottom=False,
    )
    cav_cutter = rounded_prism(
        "CavityCutter", CAVITY_W, CAVITY_D, CAVITY_Z0, BODY_Z1 + 0.30, CAVITY_R,
        seg=5, center=(0.0, 0.0),
    )
    K.cut(body, cav_cutter)
    K._shade_smooth_by_angle(body, 35.0)

    # ── 2. dark inner cavity: floor, PCB hint, ceramic humidity sensor ───────
    K.box(
        "CavityFloor",
        (CAVITY_W - 0.05, CAVITY_D - 0.05, 0.25),
        (0.0, 0.0, FLOOR_TOP - 0.125),
        cavity,
        bevel=0.06,
    )
    K.box(
        "InnerPCB",
        (CAVITY_W - 0.60, CAVITY_D - 0.60, 0.16),
        (0.0, 0.0, PCB_TOP - 0.08),
        inner_pcb,
        bevel=0.04,
    )
    # small ceramic humidity-sensor block (faintly visible through the right-hand slots)
    K.box(
        "HumiditySensor",
        (1.70, 2.50, 0.26),
        (SLOT_XS[3], 2.85, PCB_TOP + 0.10),
        ceramic,
        bevel=0.08,
    )
    # tiny dark IC under the centre-left slot
    K.box(
        "InnerIC",
        (1.50, 1.10, 0.24),
        (SLOT_XS[1], 0.0, PCB_TOP + 0.11),
        cavity,
        bevel=0.05,
    )

    # ── 3. lighter-blue grille plate with 4 x 5 recessed vent slots ─────────
    plate = rounded_prism(
        "GrillePlate", PLATE_W, PLATE_D, PLATE_Z0, PLATE_Z1, PLATE_R,
        seg=8, material=blue_grille, bevel=PLATE_BEVEL, bevel_seg=3,
        bevel_bottom=False,
    )
    cutters = []
    for c, x in enumerate(SLOT_XS):
        for r, y in enumerate(SLOT_YS):
            cutters.append(
                K.box(
                    f"SlotCutter_{c}_{r}",
                    (SLOT_W, SLOT_D, 1.10),
                    (x, y, SLOT_CUT_Z),
                    None,
                    bevel=SLOT_BEVEL,
                )
            )
    slots = K.join("SlotCutters", cutters)
    K.cut(plate, slots)
    K._shade_smooth_by_angle(plate, 35.0)

    # ── 4. pins: moulded bosses on the back face + 4 tapered gold leads ─────
    for i, px in enumerate(PIN_XS):
        K.box(
            f"PinBoss_{i + 1}",
            (BOSS_W, BOSS_Y1 - BOSS_Y0, BOSS_H),
            (px, (BOSS_Y0 + BOSS_Y1) / 2.0, PIN_Z),
            blue_dark,
            bevel=0.10,
        )
        lead_pin(
            f"Pin_{i + 1}", px, PIN_Z, PIN_Y0, PIN_Y_SHOULDER, PIN_Y_TIP,
            PIN_W, PIN_H, PIN_TIP_W, PIN_TIP_H, pin_gold, bevel=0.05,
        )

    # ── 5. tiny corner feet under the housing ───────────────────────────────
    for i, (fx, fy) in enumerate(((5.35, 3.95), (-5.35, 3.95), (-5.35, -3.95), (5.35, -3.95))):
        K.cyl(
            f"Foot_{i + 1}", 0.60, 0.30, (fx, fy, 0.15), blue_dark,
            verts=24, bevel=0.06,
        )

    # ── 6. moulded mounting ear on the -X side with a vertical through-hole ──
    ear_x0 = EAR_OUTER_X
    ear_x1 = -BODY_W / 2.0 + EAR_EMBED
    tab = K.box(
        "MountingEar",
        (ear_x1 - ear_x0, EAR_W, EAR_H),
        ((ear_x0 + ear_x1) / 2.0, EAR_Y, EAR_Z),
        blue_body,
        bevel=EAR_BEVEL,
    )
    K.hole(tab, EAR_HOLE_X, EAR_Y, EAR_HOLE_R, z_center=EAR_Z, depth=3.2, verts=24)
    K._shade_smooth_by_angle(tab, 40.0)

    # ── 7. moulded markings ─────────────────────────────────────────────────
    # Front face (-Y): "DHT11" + small "AOSONG" wordmark, reading left-to-right.
    t_shift = TEXT_EXTRUDE - TEXT_PROUD
    front_y = -BODY_D / 2.0 - t_shift
    embossed_text(
        "Mark_DHT11", "DHT11", 2.45, (-1.45, front_y, 3.05), white,
        rot=(90.0, 0.0, 0.0), extrude=TEXT_EXTRUDE, offset=0.045,
    )
    embossed_text(
        "Mark_AOSONG", "AOSONG", 0.95, (4.70, front_y, 2.92), white,
        rot=(90.0, 0.0, 0.0), extrude=TEXT_EXTRUDE, offset=0.02,
    )

    # Back face (+Y): square pin-1 pad above pin 1 + "PIN1" legend.
    back_y = BODY_D / 2.0 + t_shift
    K.box(
        "Pin1Pad", (1.25, 0.10, 1.25), (PIN_XS[0], BODY_D / 2.0 + 0.01, 3.72),
        white, bevel=0.10,
    )
    embossed_text(
        "Mark_PIN1", "PIN1", 1.00, (-5.95, back_y, 3.72), white,
        rot=(90.0, 0.0, 180.0), extrude=TEXT_EXTRUDE, offset=0.02,
    )

    # Pin-1 dot on the grille border near the back-left corner (top view cue).
    K.cyl(
        "Pin1Dot", 0.25, 0.09, (-6.68, 4.97, PLATE_Z1 - 0.025), white,
        verts=24, bevel=0.03,
    )

    # ── 8. centre the overall bbox on X/Y and seat it on Z = 0 ──────────────
    centre_model()


def main():
    build()
    os.makedirs(OUT, exist_ok=True)
    K.finalize("dht11", OUT, expected_bbox_mm=[15, 12, 6], tolerance_mm=2.0)


if __name__ == "__main__":
    main()
