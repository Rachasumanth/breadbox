"""HC-SR04 ultrasonic distance sensor — Breadbox 3D model (sub-agent A03).

Classic deep-blue 45 x 20 mm PCB with two 16 mm aluminium transducer cans
(dark recessed mesh caps + rolled silver rims), 16 MHz HC-49S crystal between
the cans, MSOP-8 driver IC, trim pot, SMD passives, 4-pin header on the +Y
edge (Breadbox pin dots at x = -18, -6, +6, +18) and white silkscreen.

Run:  blender -b --python assets/models3d/hc-sr04/generate.py
"""

import math
import os
import sys

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")

import bmesh
import bpy
from mathutils import Vector

import blender_kit as K

MM = K.MM
OUT = os.path.dirname(os.path.abspath(__file__))

# ───────────────────────────── layout constants (mm) ─────────────────────────────
PCB_W, PCB_D, PCB_T = 45.0, 20.0, 1.6
PCB_R = 2.0
Z0 = PCB_T

CAN_X = 11.0
CAN_Y = -2.0
CAN_R = 8.0          # outer radius of rolled rim (16 mm diameter)
CAN_TOP = 13.6

PIN_XS = [-17.7, -6.0, 6.0, 17.7]   # Breadbox pin dots ~ -18, -6, +6, +18
PIN_Y = 8.85
PIN_TOP = 15.0

HOLE_X = 20.5
HOLE_Y = 7.2
HOLE_R = 1.5
RING_R = 1.68


# ───────────────────────────── small helpers ─────────────────────────────

def torus(name, major, minor, loc, material, major_seg=48, minor_seg=8):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major * MM,
        minor_radius=minor * MM,
        major_segments=major_seg,
        minor_segments=minor_seg,
        location=tuple(v * MM for v in loc),
    )
    obj = bpy.context.object
    obj.name = name
    return K._finish_primitive(obj, material, 0.0, None, 60.0)


def add_text(name, body, size, loc, material, max_width=None, rot=(0, 0, 0),
             extrude=0.05, bold=False, res=3, align="CENTER"):
    """Extruded text mesh lying in XY (reads along +X, top toward +Y)."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size * MM
    curve.align_x = align
    curve.align_y = "CENTER"
    curve.extrude = extrude * MM
    curve.offset = (0.018 * MM) if bold else 0.0
    curve.resolution_u = res
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.name = name
    if max_width is not None and obj.dimensions.x > max_width * MM:
        obj.scale.x *= (max_width * MM) / obj.dimensions.x
    obj.rotation_euler = tuple(math.radians(a) for a in rot)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    obj.location = tuple(v * MM for v in loc)
    d = obj.dimensions
    print(f"TEXT_BOUNDS {name}: x=[{loc[0]-d.x/MM/2:.2f},{loc[0]+d.x/MM/2:.2f}] "
          f"y=[{loc[1]-d.y/MM/2:.2f},{loc[1]+d.y/MM/2:.2f}] z_top={(loc[2]+d.z/MM/2):.2f}")
    return K._register(obj)


def rounded_rect_pts(w, d, r, segs=8):
    hw, hd = w / 2.0, d / 2.0
    pts = []
    for cx, cy, a0 in (
        (hw - r, hd - r, 0.0),
        (-(hw - r), hd - r, 90.0),
        (-(hw - r), -(hd - r), 180.0),
        (hw - r, -(hd - r), 270.0),
    ):
        for i in range(segs + 1):
            a = math.radians(a0 + 90.0 * i / segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def rounded_prism(name, w, d, z0, z1, r, material, segs=8, bevel=0.15, smooth=35.0):
    pts = rounded_rect_pts(w, d, r, segs)
    bm = bmesh.new()
    bot = [bm.verts.new((x * MM, y * MM, z0 * MM)) for x, y in pts]
    top = [bm.verts.new((x * MM, y * MM, z1 * MM)) for x, y in pts]
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return K._finish_primitive(obj, material, bevel, None, smooth)


def rounded_line(name, w, d, r, line_w, z, thick, material, segs=8):
    """Flat silkscreen outline strip following a rounded rectangle."""
    outer = rounded_rect_pts(w, d, r, segs)
    inner = rounded_rect_pts(w - 2 * line_w, d - 2 * line_w, max(r - line_w, 0.1), segs)
    bm = bmesh.new()
    ob = [bm.verts.new((x * MM, y * MM, z * MM)) for x, y in outer]
    ot = [bm.verts.new((x * MM, y * MM, (z + thick) * MM)) for x, y in outer]
    ib = [bm.verts.new((x * MM, y * MM, z * MM)) for x, y in inner]
    it = [bm.verts.new((x * MM, y * MM, (z + thick) * MM)) for x, y in inner]
    n = len(outer)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((ob[i], ob[j], ot[j], ot[i]))        # outer wall
        bm.faces.new((ib[j], ib[i], it[i], it[j]))        # inner wall
        bm.faces.new((ot[i], ot[j], it[j], it[i]))        # top
        bm.faces.new((ob[j], ob[i], ib[i], ib[j]))        # bottom
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return K._finish_primitive(obj, material, 0.0, None, 35.0)


def stadium_prism(name, length, width, z0, z1, material, axis="Y", segs=14,
                  bevel=0.0, smooth=40.0):
    """Oval / stadium prism (used for the HC-49S crystal can)."""
    r = width / 2.0
    half = length / 2.0 - r
    pts = []
    for i in range(segs + 1):            # +Y end semicircle: +X -> +Y -> -X
        a = math.radians(90.0 - 180.0 * i / segs)
        pts.append((r * math.sin(a), half + r * math.cos(a)))
    for i in range(segs + 1):            # -Y end semicircle: -X -> -Y -> +X
        a = math.radians(270.0 - 180.0 * i / segs)
        pts.append((r * math.sin(a), -half + r * math.cos(a)))
    if axis == "X":
        pts = [(y, x) for x, y in pts]
    bm = bmesh.new()
    bot = [bm.verts.new((x * MM, y * MM, z0 * MM)) for x, y in pts]
    top = [bm.verts.new((x * MM, y * MM, z1 * MM)) for x, y in pts]
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return K._finish_primitive(obj, material, bevel, None, smooth)


def trace(name, pts, material, width=0.32, z=1.625, thick=0.05):
    """Polyline of flat raised strips (PCB traces)."""
    for i in range(len(pts) - 1):
        (x0, y0), (x1, y1) = pts[i], pts[i + 1]
        dx, dy = x1 - x0, y1 - y0
        ln = math.hypot(dx, dy) + width * 0.6
        ang = math.degrees(math.atan2(dy, dx))
        K.box(f"{name}_{i}", (ln, width, thick),
              ((x0 + x1) / 2.0, (y0 + y1) / 2.0, z), material,
              bevel=0.0, rot=(0, 0, ang))


def group(name, fn):
    """Run `fn` (which creates model objects) and join everything it made."""
    col = bpy.data.collections[K.MODEL_COLLECTION]
    before = set(col.objects)
    fn()
    new = [o for o in col.objects if o not in before]
    if not new:
        raise RuntimeError(f"group {name}: nothing built")
    obj = K.join(name, new)
    obj.data.name = name
    return obj


# ───────────────────────────── materials ─────────────────────────────

def make_materials():
    m = {}
    m["pcb"] = K.mat("PCB_RoyalBlue", "#0B2A90", metallic=0.0, roughness=0.34, coat=0.35)
    m["trace"] = K.mat("PCB_Trace", "#1B44C0", metallic=0.15, roughness=0.30, coat=0.35)
    m["alu"] = K.mat("Aluminium_Brushed", "#C6CAD0", metallic=1.0, roughness=0.30)
    m["rim"] = K.mat("Aluminium_RolledRim", "#DFE2E5", metallic=1.0, roughness=0.20)
    m["alu_dark"] = K.mat("Aluminium_Groove", "#6C7177", metallic=1.0, roughness=0.45)
    m["mesh_dark"] = K.mat("Mesh_Dark", "#0E1013", metallic=0.25, roughness=0.58)
    m["mesh_wire"] = K.mat("Mesh_GrilleWire", "#9CA2A8", metallic=0.85, roughness=0.38)
    m["black"] = K.mat("Plastic_Black", "#101113", metallic=0.0, roughness=0.48)
    m["pin"] = K.mat("Metal_SilverPin", "#D6D9DC", metallic=1.0, roughness=0.24)
    m["crystal"] = K.mat("Metal_CrystalCan", "#CFD3D7", metallic=1.0, roughness=0.22)
    m["crystal_dark"] = K.mat("Metal_CrystalFlange", "#A9AEB4", metallic=1.0, roughness=0.32)
    m["crystal_ink"] = K.mat("Crystal_MarkingInk", "#262B30", metallic=0.0, roughness=0.55)
    m["silk"] = K.mat("Silkscreen_White", "#F3F4EF", metallic=0.0, roughness=0.62)
    m["ic"] = K.mat("IC_EpoxyBlack", "#161719", metallic=0.0, roughness=0.42)
    m["ic_ink"] = K.mat("IC_LaserMarking", "#66696D", metallic=0.0, roughness=0.6)
    m["smd_cap"] = K.mat("SMD_CeramicTan", "#B78B5D", metallic=0.0, roughness=0.45)
    m["smd_res"] = K.mat("SMD_ResistorBlack", "#1B1B1E", metallic=0.0, roughness=0.42)
    m["tin"] = K.mat("Solder_Tin", "#D2D5D8", metallic=1.0, roughness=0.30)
    m["gold"] = K.mat("ENIG_Gold", "#D3A54B", metallic=1.0, roughness=0.30)
    m["trim_blue"] = K.mat("Trimpot_Blue", "#1E4EA6", metallic=0.0, roughness=0.38, coat=0.2)
    m["brass"] = K.mat("Trimpot_BrassScrew", "#C9A24E", metallic=1.0, roughness=0.28)
    m["slot"] = K.mat("Trimpot_SlotDark", "#2A2216", metallic=0.3, roughness=0.6)
    m["via_hole"] = K.mat("Via_DarkHole", "#071230", metallic=0.0, roughness=0.7)
    return m


# ───────────────────────────── PCB ─────────────────────────────

def build_pcb(m):
    pcb = rounded_prism("PCB", PCB_W, PCB_D, 0.0, PCB_T, PCB_R, m["pcb"],
                        segs=10, bevel=0.14, smooth=35.0)
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.hole(pcb, sx * HOLE_X, sy * HOLE_Y, HOLE_R, z_center=PCB_T / 2.0,
                   depth=6.0, verts=28)
    K._shade_smooth_by_angle(pcb, 35.0)

    # ENIG annular rings around the 4 mounting holes
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.ring(f"mount_ring_{sx}_{sy}", RING_R, HOLE_R, 0.07,
                   (sx * HOLE_X, sy * HOLE_Y, PCB_T + 0.015), m["gold"], verts=28)

    # White silkscreen border following the rounded board outline
    rounded_line("silk_border", PCB_W - 1.0, PCB_D - 1.0, 1.55, 0.28,
                 PCB_T + 0.005, 0.035, m["silk"], segs=8)
    return pcb


# ───────────────────────────── transducer cans ─────────────────────────────

def build_can(tag, cx, cy, m):
    # 1. main brushed aluminium wall (z 1.6 .. 12.55)
    K.cyl(f"can_{tag}_wall", 7.84, 10.95, (cx, cy, 7.075), m["alu"],
          verts=48, bevel=0.0, smooth_angle=40.0)
    # 2. rolled base bead where the can meets the PCB
    torus(f"can_{tag}_base_bead", 7.46, 0.42, (cx, cy, 2.02), m["alu"],
          major_seg=48, minor_seg=6)
    # 3. subtle machined groove ring near the top of the wall
    K.ring(f"can_{tag}_groove", 7.885, 7.74, 0.20, (cx, cy, 11.85),
           m["alu_dark"], verts=40)
    # 4. rolled silver top rim (torus: outer R=8.0, top z=13.6)
    torus(f"can_{tag}_rim", 7.30, 0.70, (cx, cy, 12.90), m["rim"],
          major_seg=56, minor_seg=8)
    # 5. dark recessed cavity wall + mesh backing disc (recessed 0.98 mm)
    K.ring(f"can_{tag}_cavity_wall", 6.62, 6.44, 0.78, (cx, cy, 12.92),
           m["mesh_dark"], verts=40)
    K.cyl(f"can_{tag}_cavity_floor", 6.62, 0.16, (cx, cy, 12.50),
          m["mesh_dark"], verts=40, bevel=0.0, smooth_angle=40.0)
    K.cyl(f"can_{tag}_mesh_back", 6.44, 0.10, (cx, cy, 12.57),
          m["mesh_dark"], verts=40, bevel=0.0, smooth_angle=40.0)
    # 6. fine grille: concentric wire rings
    ring_radii = [1.15, 2.00, 2.85, 3.70, 4.55, 5.35, 6.02]
    for i, rr in enumerate(ring_radii):
        torus(f"can_{tag}_grille_ring_{i}", rr, 0.105, (cx, cy, 12.67),
              m["mesh_wire"], major_seg=36, minor_seg=4)
    # 7. radial wire spokes
    n_spokes = 24
    for i in range(n_spokes):
        a = 360.0 * i / n_spokes
        ar = math.radians(a)
        r_mid = 3.50
        K.box(f"can_{tag}_spoke_{i}", (5.05, 0.13, 0.11),
              (cx + r_mid * math.cos(ar), cy + r_mid * math.sin(ar), 12.655),
              m["mesh_wire"], bevel=0.0, rot=(0, 0, a))
    # 8. central phase plug / hub
    K.cyl(f"can_{tag}_hub", 0.92, 0.34, (cx, cy, 12.70), m["mesh_wire"],
          verts=20, bevel=0.08, smooth_angle=45.0)


# ───────────────────────────── crystal (HC-49S) ─────────────────────────────

def build_crystal(m, cy=-0.20):
    # base flange
    stadium_prism("crystal_flange", 10.4, 4.95, Z0, Z0 + 0.32, m["crystal_dark"],
                  axis="Y", segs=12, bevel=0.08)
    # main oval can
    stadium_prism("crystal_can", 10.2, 4.40, Z0 + 0.25, Z0 + 3.25, m["crystal"],
                  axis="Y", segs=14, bevel=0.55, smooth=45.0)
    top_z = Z0 + 3.25
    add_text("crystal_marking", "16.000", 0.90, (0.0, cy, top_z + 0.012), m["crystal_ink"],
             max_width=2.90, extrude=0.025, bold=False, res=2)
    # four silkscreen corner brackets around the crystal (clear of the can + flange)
    bx, by = 2.95, 5.55
    arm = 0.75
    for sx in (-1, 1):
        for sy in (-1, 1):
            px, py = sx * bx, cy + sy * by
            K.box(f"crystal_brk_h_{sx}_{sy}", (arm, 0.18, 0.035),
                  (px - sx * arm / 2.0, py, Z0 + 0.02), m["silk"], bevel=0.0)
            K.box(f"crystal_brk_v_{sx}_{sy}", (0.18, arm, 0.035),
                  (px, py - sy * arm / 2.0, Z0 + 0.02), m["silk"], bevel=0.0)


# ───────────────────────────── header ─────────────────────────────

def build_header(m):
    for i, x in enumerate(PIN_XS):
        # black insulator base
        K.box(f"header_base_{i}", (2.2, 2.2, 2.5), (x, PIN_Y, Z0 + 1.25),
              m["black"], bevel=0.16)
        # small chamfer step on top of base
        K.box(f"header_base_top_{i}", (1.9, 1.9, 0.18), (x, PIN_Y, Z0 + 2.56),
              m["black"], bevel=0.06)
        # square male pin (0.64 mm), up to z = 15.0
        h = PIN_TOP - Z0
        K.box(f"header_pin_{i}", (0.64, 0.64, h), (x, PIN_Y, Z0 + h / 2.0),
              m["pin"], bevel=0.05)
        # tapered tip
        K.cone(f"header_pin_tip_{i}", 0.45, 0.24, 0.55,
               (x, PIN_Y, PIN_TOP - 0.275), m["pin"], verts=4, bevel=0.0, smooth_angle=20.0,
               rot=(0, 0, 45))
        # tiny solder fillet collar on PCB around the pin
        K.cyl(f"header_solder_{i}", 0.95, 0.22, (x, PIN_Y, Z0 + 0.11),
              m["tin"], verts=14, bevel=0.07)


# ───────────────────────────── IC (MSOP-8) ─────────────────────────────

def build_ic(m, cx=-11.6, cy=8.2):
    K.box("ic_body", (3.2, 3.2, 1.15), (cx, cy, Z0 + 0.575), m["ic"], bevel=0.12)
    # pin-1 dimple
    K.cyl("ic_pin1_dimple", 0.22, 0.05, (cx - 1.08, cy - 1.08, Z0 + 1.16),
          m["ic_ink"], verts=12, bevel=0.0)
    add_text("ic_marking", "78P153", 0.62, (cx + 0.02, cy + 0.08, Z0 + 1.165),
             m["ic_ink"], max_width=2.35, extrude=0.02, res=1)
    offs = (-0.975, -0.325, 0.325, 0.975)
    for side in (-1, 1):
        for j, oy in enumerate(offs):
            # gull-wing shoulder
            K.box(f"ic_lead_shoulder_{side}_{j}", (0.62, 0.26, 0.16),
                  (cx + side * (1.6 + 0.28), cy + oy, Z0 + 0.42), m["tin"], bevel=0.0)
            # foot down to the PCB
            K.box(f"ic_lead_foot_{side}_{j}", (0.22, 0.26, 0.44),
                  (cx + side * (1.6 + 0.56), cy + oy, Z0 + 0.22), m["tin"], bevel=0.0)


# ───────────────────────────── trim pot ─────────────────────────────

def build_trimpot(m, cx=11.8, cy=8.35):
    K.box("trimpot_body", (5.0, 3.2, 2.9), (cx, cy, Z0 + 1.45), m["trim_blue"], bevel=0.22)
    top = Z0 + 2.9
    # recessed screw well
    K.ring("trimpot_well", 1.42, 1.10, 0.10, (cx, cy, top + 0.01), m["slot"], verts=28)
    K.cyl("trimpot_well_floor", 1.10, 0.08, (cx, cy, top + 0.0), m["slot"],
          verts=28, bevel=0.0)
    # brass adjustment screw with slot
    K.cyl("trimpot_screw", 1.06, 0.62, (cx, cy, top + 0.22), m["brass"],
          verts=28, bevel=0.09, smooth_angle=45.0)
    K.box("trimpot_screw_slot", (1.85, 0.26, 0.16), (cx, cy, top + 0.535), m["slot"],
          bevel=0.03, rot=(0, 0, 28))
    # 3 legs on the front side
    for i, lx in enumerate((-1.3, 0.0, 1.3)):
        K.box(f"trimpot_leg_{i}", (0.38, 0.85, 0.34), (cx + lx, cy - 1.9, Z0 + 0.17),
              m["pin"], bevel=0.0)


# ───────────────────────────── SMD passives / SOT-23 ─────────────────────────────

def build_passive(name, x, y, kind, m, rotz=0.0, length=1.6, width=0.8, height=0.52):
    body_mat = m["smd_cap"] if kind == "cap" else m["smd_res"]
    ar = math.radians(rotz)
    ca, sa = math.cos(ar), math.sin(ar)

    def place(ox, oy):
        return (x + ox * ca - oy * sa, y + ox * sa + oy * ca)

    bx, by = place(0, 0)
    K.box(f"{name}_body", (length, width, height), (bx, by, Z0 + height / 2.0),
          body_mat, bevel=0.0, rot=(0, 0, rotz))
    for s in (-1, 1):
        ex, ey = place(s * (length / 2.0 - 0.16), 0)
        K.box(f"{name}_cap_{s}", (0.34, width + 0.05, height + 0.05),
              (ex, ey, Z0 + (height + 0.05) / 2.0), m["tin"], bevel=0.0,
              rot=(0, 0, rotz))


def build_sot23(m, cx=3.5, cy=-7.5):
    K.box("sot23_body", (2.9, 1.3, 1.0), (cx, cy, Z0 + 0.5), m["ic"], bevel=0.1)
    for j, ox in enumerate((-0.95, 0.95)):
        K.box(f"sot23_lead_f_{j}", (0.42, 0.62, 0.18), (cx + ox, cy - 0.92, Z0 + 0.09),
              m["tin"], bevel=0.0)
    K.box("sot23_lead_b", (0.42, 0.62, 0.18), (cx, cy + 0.92, Z0 + 0.09),
          m["tin"], bevel=0.0)
    K.cyl("sot23_dot", 0.16, 0.04, (cx - 0.9, cy + 0.3, Z0 + 1.01), m["ic_ink"],
          verts=12, bevel=0.0)


def build_via(name, x, y, m):
    K.ring(name, 0.42, 0.20, 0.06, (x, y, Z0 + 0.035), m["gold"], verts=16)
    K.cyl(f"{name}_hole", 0.20, 0.05, (x, y, Z0 + 0.025), m["via_hole"],
          verts=12, bevel=0.0)


# ───────────────────────────── build ─────────────────────────────

def build():
    K.reset_scene()
    m = make_materials()

    group("PCB", lambda: build_pcb(m))
    group("Can_L", lambda: build_can("L", -CAN_X, CAN_Y, m))
    group("Can_R", lambda: build_can("R", CAN_X, CAN_Y, m))
    group("Crystal_16MHz", lambda: build_crystal(m))
    group("Header_4Pin", lambda: build_header(m))
    group("IC_MSOP8", lambda: build_ic(m))
    group("Trimpot", lambda: build_trimpot(m))
    group("SOT23", lambda: build_sot23(m))

    def passives():
        # SMD passives in the channel in front of / beside the crystal
        build_passive("smd_r1", -2.6, -6.35, "res", m)
        build_passive("smd_c1", 0.0, -6.35, "cap", m)
        build_passive("smd_r2", 2.6, -6.35, "res", m)
        build_passive("smd_c2", -1.9, -7.75, "cap", m)
        build_passive("smd_r3", 0.5, -7.75, "res", m)
        build_passive("smd_r4", -3.6, 2.1, "res", m, rotz=90)
        build_passive("smd_c3", -3.6, 3.9, "cap", m, rotz=90)
        build_passive("smd_c4", 3.6, 2.1, "cap", m, rotz=90)
        build_passive("smd_r5", 3.6, 3.9, "res", m, rotz=90)
    group("SMD_Passives", passives)

    def traces():
        tr = m["trace"]
        trace("tr_cr_bot", [(0.0, -5.42), (0.0, -5.95)], tr)
        trace("tr_r1_out", [(-2.6, -6.35), (-4.25, -6.35)], tr)
        trace("tr_r2_out", [(2.6, -6.35), (4.25, -6.35)], tr)
        trace("tr_c2_out", [(-1.9, -8.15), (-1.9, -8.70), (-4.20, -8.70)], tr)
        trace("tr_r3_out", [(0.5, -8.15), (0.5, -8.70)], tr)
        trace("tr_ic_r", [(-9.33, 7.60), (-7.80, 7.60), (-7.80, 8.85), (-7.10, 8.85)], tr)
        trace("tr_ic_l", [(-13.87, 8.20), (-15.30, 8.20), (-15.30, 8.85), (-16.60, 8.85)], tr)
        trace("tr_tp_l", [(9.30, 8.35), (7.10, 8.35)], tr)
        trace("tr_tp_r", [(14.30, 8.35), (16.60, 8.35)], tr)
    group("PCB_Traces", traces)

    def vias():
        for i, (vx, vy) in enumerate([
            (-4.55, 3.85), (4.55, 3.85), (-8.40, 6.75), (8.30, 6.90),
            (15.00, 6.70), (-14.80, 6.60), (0.0, -8.85),
        ]):
            build_via(f"via_{i}", vx, vy, m)
    group("Vias", vias)

    def silkscreen():
        add_text("silk_title", "HC-SR04", 2.20, (0.0, 7.52, Z0 + 0.03), m["silk"],
                 max_width=7.25, extrude=0.05, bold=True, res=3)
        add_text("silk_subtitle", "Ultrasonic Sensor", 1.18, (0.0, 6.02, Z0 + 0.03),
                 m["silk"], max_width=8.6, extrude=0.04, bold=False, res=2)
        for i, (x, label) in enumerate(zip(PIN_XS, ["VCC", "Trig", "Echo", "GND"])):
            lx = x * 0.969 if abs(x) > 10 else x + 0.05
            add_text(f"silk_pin_{label}", label, 1.56, (lx, 6.96, Z0 + 0.03), m["silk"],
                     max_width=3.15, extrude=0.05, bold=True, res=2)
        # pin-1 dot near IC
        K.cyl("silk_ic_dot", 0.30, 0.04, (-13.0, 6.55, Z0 + 0.02), m["silk"],
              verts=16, bevel=0.0)
    group("Silkscreen", silkscreen)

    # Drop UV layers (no textures are used) so the GLB stays compact.
    col = bpy.data.collections[K.MODEL_COLLECTION]
    for obj in col.objects:
        if obj.type == "MESH":
            while obj.data.uv_layers:
                obj.data.uv_layers.remove(obj.data.uv_layers[0])
            obj.data.update()


def main():
    build()
    stats = K.finalize("hc-sr04", OUT, expected_bbox_mm=[45, 20, 15], tolerance_mm=2.0)
    print("FINALIZE_STATS " + str(stats))


if __name__ == "__main__":
    main()
