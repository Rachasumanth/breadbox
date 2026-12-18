"""SG90 9g micro servo (TowerPro-style) — Breadbox 3D model generator.

Sub-agent A04. Run:
    blender -b --python assets/models3d/sg90-servo/generate.py

Conventions (see _lib/blender_kit.py): helper units are mm, +X right, +Y back,
-Y front, +Z up, base on Z = 0, bbox centred on X/Y. Output GLB is Y-up.

Design notes
------------
The real SG90 body is 22.8 x 12.2 x 22.5 mm, its 4-arm horn is ~20 mm across
and its 3-pin lead normally hangs off a 25 cm cable, far outside any sane
bbox. Breadbox needs the DuPont connector parked at the +Y pin dots (y ~ +6)
inside the 32.5 x 12 x 30 mm catalog bbox (tolerance +-2 mm). A 4-arm cross of
tip radius R and arm half-width hw always spans at least (R + hw) / sqrt(2)
in Y (X-pose, arms at 45 deg). To keep the Y size within tolerance:
  * body depth is trimmed to 9.55 mm,
  * the connector sits on the ground directly behind the body (+Y), joined
    by a short visible 3-wire fan,
  * the output shaft sits at the bbox centre (0, 0) with a 7.1 mm gear boss,
  * the horn is trimmed to 15.2 mm across (R = 7.6, arms 3.5 wide) in an
    X-pose at 45 deg, so its Y footprint is 2 * 6.61 = 13.2 mm.

Build coordinates are "raw" (body front at y = -6.0); the whole model is
recentred on X/Y just before export so the bbox centre lands on the origin.
"""

import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")
import blender_kit as K

OUT = os.path.dirname(os.path.abspath(__file__))
MM = K.MM

# ───────────────────────────── key dimensions (mm, raw coords) ─────────────────────────────
BODY_W = 22.8
BODY_D = 9.55
BODY_Y0 = -6.0
BODY_Y1 = BODY_Y0 + BODY_D            # +3.55
BODY_YC = (BODY_Y0 + BODY_Y1) * 0.5   # -1.225
BODY_TOP = 22.5

SEAM_Z = 10.9                          # centre of case seam groove

TAB_Z0, TAB_Z1 = 16.0, 18.5            # mounting tabs, 2.5 thick
TAB_X_OUT = 16.25                      # tabs reach x = +-16.25 -> 32.5 wide
TAB_X_IN = 10.8
TAB_HOLE_X = 13.70
TAB_HOLE_R = 1.75

SHAFT_X, SHAFT_Y = 0.0, 0.0            # output spline at bbox centre
HORN_ANGLE = 45.0                      # deg; X pose minimises the Y footprint of a cross
HORN_R = 7.6                           # arm tip radius -> 15.2 mm across
HORN_HW = 1.75                         # arm half-width (3.5 mm arms)
HORN_T = 1.5                           # horn plate thickness
HORN_Z0 = 26.0
HORN_HOLE_R = 0.62
HORN_HOLE_RAD = HORN_R - HORN_HW       # hole / rounded-tip centre radius (5.85)

# wire exit grommet + connector on +Y
GROM_Y0, GROM_Y1 = 3.43, 4.05
GROM_X = -5.4                          # wire exit offset to back-left (visible in back shot)
CONN_Y0, CONN_Y1 = 4.78, 6.50          # 1.72 mm thick DuPont shell
CONN_W, CONN_H = 7.6, 5.0
PIN_Y1 = 6.90                          # pin tips
PIN_XS = (-2.54, 0.0, 2.54)
PIN_Z = 2.5
WIRE_R = 0.30


# ───────────────────────────── small helpers ─────────────────────────────
def world_bbox_mm():
    """World-space bbox of every mesh object in the Model collection (mm)."""
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mn = [1e9, 1e9, 1e9]
    mx = [-1e9, -1e9, -1e9]
    for o in bpy.data.collections[K.MODEL_COLLECTION].objects:
        if o.type != "MESH":
            continue
        ev = o.evaluated_get(deps)
        for c in ev.bound_box:
            w = o.matrix_world @ Vector(c)
            for i in range(3):
                mn[i] = min(mn[i], w[i] * 10.0)
                mx[i] = max(mx[i], w[i] * 10.0)
    return mn, mx


def recentre_xy():
    """Shift all model objects so the overall bbox is centred on X/Y."""
    mn, mx = world_bbox_mm()
    dx = (mn[0] + mx[0]) * 0.5
    dy = (mn[1] + mx[1]) * 0.5
    for o in bpy.data.collections[K.MODEL_COLLECTION].objects:
        o.location.x -= dx * MM
        o.location.y -= dy * MM
    bpy.context.view_layer.update()
    return dx, dy


def add_text(name, body, size, loc, material, rot, extrude=0.07, bold=True, res=3):
    """Extruded mesh text (like K.text) with a low curve resolution to save tris."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size * MM
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = extrude * MM
    curve.offset = (0.018 * MM) if bold else 0.0
    curve.resolution_u = res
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


def wire_tube(name, pts, radius, material, samples=7, bevel_res=2):
    """Smooth tube through control points (Catmull-Rom sampled, bevel curve)."""
    sp = []
    n = len(pts)
    for i in range(n - 1):
        p0 = pts[max(i - 1, 0)]
        p1 = pts[i]
        p2 = pts[i + 1]
        p3 = pts[min(i + 2, n - 1)]
        for s in range(samples):
            t = s / samples
            t2, t3 = t * t, t * t * t
            c = []
            for k in range(3):
                c.append(
                    0.5
                    * (
                        2 * p1[k]
                        + (-p0[k] + p2[k]) * t
                        + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2
                        + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3
                    )
                )
            sp.append(c)
    sp.append(list(pts[-1]))

    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    spl = cu.splines.new("POLY")
    spl.points.add(len(sp) - 1)
    for i, p in enumerate(sp):
        spl.points[i].co = (p[0] * MM, p[1] * MM, p[2] * MM, 1.0)
    cu.bevel_depth = radius * MM
    cu.bevel_resolution = bevel_res
    cu.use_fill_caps = True
    obj = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(material)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.name = name
    K._register(obj)
    K._shade_smooth_by_angle(obj, 60.0)
    return obj


def gear_spline(name, cx, cy, z0, z1, r_out, r_in, teeth, material):
    """Fluted output spline (alternating-radius prism)."""
    n = teeth * 2
    bm = bmesh.new()
    bot, top = [], []
    for i in range(n):
        a = 2 * math.pi * i / n
        r = r_out if i % 2 == 0 else r_in
        x = cx + r * math.cos(a)
        y = cy + r * math.sin(a)
        bot.append(bm.verts.new((x * MM, y * MM, z0 * MM)))
        top.append(bm.verts.new((x * MM, y * MM, z1 * MM)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(material)
    K._register(obj)
    return obj


def add_screw(name, x, y, z_top, r_head, h_head, slot_len, mat_head, mat_slot, rot_deg=20.0):
    """Small pan-head Phillips screw sitting on z_top (slot at top)."""
    K.cyl(name + "_head", r_head, h_head, (x, y, z_top + h_head * 0.5 - 0.03),
          mat_head, verts=18, bevel=min(0.22, h_head * 0.35))
    z_slot = z_top + h_head - 0.01
    K.box(name + "_slotA", (slot_len, slot_len * 0.2, 0.08), (x, y, z_slot),
          mat_slot, bevel=0.0, rot=(0, 0, rot_deg))
    K.box(name + "_slotB", (slot_len * 0.2, slot_len, 0.08), (x, y, z_slot),
          mat_slot, bevel=0.0, rot=(0, 0, rot_deg))


# ───────────────────────────── build ─────────────────────────────
K.reset_scene()

# Materials
M_BLUE = K.mat("SG90_Blue_Case", "#1E62C6", roughness=0.30, coat=0.55, ior=1.50)
M_BLUE_TOP = K.mat("SG90_Blue_Case_Light", "#2A72D8", roughness=0.26, coat=0.65, ior=1.50)
M_BLUE_DARK = K.mat("SG90_Blue_Case_Dark", "#123F8C", roughness=0.42, coat=0.2)
M_BLUE_DEEP = K.mat("SG90_Blue_Recess", "#0C2C63", roughness=0.55)
M_GROMMET = K.mat("SG90_Grommet", "#0E2853", roughness=0.6)
M_HORN = K.mat("SG90_White_Horn", "#F1EFE6", roughness=0.34, coat=0.35)
M_SPLINE = K.mat("SG90_White_Spline", "#EDE9DC", roughness=0.28, coat=0.3)
M_SILVER = K.mat("SG90_Silver_Metal", "#C9CED4", metallic=0.88, roughness=0.27)
M_BRASS = K.mat("SG90_Brass", "#C9A24A", metallic=0.92, roughness=0.30)
M_SLOT = K.mat("SG90_Screw_Slot", "#2B2F36", metallic=0.5, roughness=0.55)
M_BROWN = K.mat("SG90_Wire_Brown", "#5B3521", roughness=0.48, coat=0.25)
M_RED = K.mat("SG90_Wire_Red", "#D2201F", roughness=0.46, coat=0.25)
M_ORANGE = K.mat("SG90_Wire_Orange", "#F5821F", roughness=0.46, coat=0.25)
M_BLACK = K.mat("SG90_Black_Connector", "#16171A", roughness=0.42, coat=0.25)
M_BLACK_RIB = K.mat("SG90_Connector_Rib", "#2A2C31", roughness=0.5)
M_RECESS = K.mat("SG90_Connector_Recess", "#060607", roughness=0.7)
M_TEXT = K.mat("SG90_Marking_White", "#F3F3EE", roughness=0.5)
M_TEXT_TOP = K.mat("SG90_Marking_Moulded", "#7FB0F0", roughness=0.4, coat=0.4)

# ── 1. blue case: lower shell, seam groove, upper shell ──
lower_h = SEAM_Z - 0.22
K.box("Case_Lower", (BODY_W, BODY_D, lower_h), (0, BODY_YC, lower_h * 0.5),
      M_BLUE, bevel=0.9)
K.box("Case_Seam", (BODY_W - 0.55, BODY_D - 0.55, 0.62), (0, BODY_YC, SEAM_Z),
      M_BLUE_DARK, bevel=0.12)
upper_z0 = SEAM_Z + 0.18
upper_h = BODY_TOP - upper_z0
K.box("Case_Upper", (BODY_W, BODY_D, upper_h), (0, BODY_YC, upper_z0 + upper_h * 0.5),
      M_BLUE_TOP, bevel=0.9)

# snap-fit latches along the seam (two per side)
for sx in (-1, 1):
    for sy_off in (-2.6, 2.6):
        K.box(f"Seam_Latch_{sx}_{sy_off}", (0.42, 1.7, 1.15),
              (sx * (BODY_W * 0.5 + 0.02), BODY_YC + sy_off, SEAM_Z + 0.05),
              M_BLUE_DARK, bevel=0.14)

# ── 2. mounting tabs with screw holes + hole highlight rings + root gussets ──
tab_cx = (TAB_X_IN + TAB_X_OUT) * 0.5
tab_w = TAB_X_OUT - TAB_X_IN
tab_cz = (TAB_Z0 + TAB_Z1) * 0.5
tab_t = TAB_Z1 - TAB_Z0
for sx, tag in ((-1, "L"), (1, "R")):
    tab = K.box(f"Mount_Tab_{tag}", (tab_w, BODY_D, tab_t),
                (sx * tab_cx, BODY_YC, tab_cz), M_BLUE_TOP, bevel=0.8)
    cutter = K.cyl(f"cut_tab_{tag}", TAB_HOLE_R, 6.0,
                   (sx * TAB_HOLE_X, BODY_YC, tab_cz), verts=32, bevel=0.0)
    K.cut(tab, cutter)
    K._shade_smooth_by_angle(tab, 35.0)
    # dark-blue chamfer ring framing the hole on the top face
    K.ring(f"Tab_Hole_Ring_{tag}", TAB_HOLE_R + 0.55, TAB_HOLE_R - 0.02, 0.14,
           (sx * TAB_HOLE_X, BODY_YC, TAB_Z1 + 0.02), M_BLUE_DARK, verts=28, bevel=0.0)
    # reinforcing gusset under the tab root
    K.box(f"Tab_Gusset_{tag}", (2.4, 5.6, 1.6), (sx * 10.85, BODY_YC, 15.85),
          M_BLUE, bevel=0.55)

# ── 3. top gear housing boss around the output spline ──
K.cyl("Gear_Boss_Lower", 3.55, 1.95, (SHAFT_X, SHAFT_Y, 23.37),
      M_BLUE_TOP, verts=48, bevel=0.30)
K.cyl("Gear_Boss_Upper", 3.05, 0.70, (SHAFT_X, SHAFT_Y, 24.50),
      M_BLUE, verts=40, bevel=0.18)
# thin moulded ring detail on the boss shoulder
K.ring("Gear_Boss_Ring", 3.42, 3.18, 0.14, (SHAFT_X, SHAFT_Y, 24.34),
       M_BLUE_DARK, verts=36, bevel=0.0)
# brass bushing where the spline exits
K.ring("Spline_Bushing", 2.72, 2.26, 0.34, (SHAFT_X, SHAFT_Y, 24.88),
       M_BRASS, verts=28, bevel=0.0)
# fluted output spline
gear_spline("Output_Spline", SHAFT_X, SHAFT_Y, 24.80, 26.15, 2.22, 1.97, 21, M_SPLINE)
K._shade_smooth_by_angle(bpy.data.objects["Output_Spline"], 18.0)

# ── 4. four corner case screws on the top cover ──
for sx in (-1, 1):
    for sy in (-1, 1):
        px = sx * 8.55
        py = BODY_YC + sy * 2.62
        K.cyl(f"Case_Screw_Recess_{sx}_{sy}", 1.22, 0.14, (px, py, BODY_TOP + 0.02),
              M_BLUE_DEEP, verts=20, bevel=0.0)
        add_screw(f"Case_Screw_{sx}_{sy}", px, py, BODY_TOP + 0.05, 0.95, 0.50, 1.15,
                  M_SILVER, M_SLOT, rot_deg=25.0 + 40.0 * sx * sy)

# ── 5. white 4-arm servo horn + hub + centre screw ──
# Each arm box is a clean manifold and gets its two tip holes cut BEFORE the
# join (boolean on joined overlapping shells is unreliable). Rounded tips are
# hollow rings sharing the same hole radius.
horn_cz = HORN_Z0 + HORN_T * 0.5
horn_parts = []
for i, ang in enumerate((HORN_ANGLE, HORN_ANGLE + 90.0)):
    arm = K.box(f"Horn_Arm_{i}", (HORN_R * 2.0, HORN_HW * 2.0, HORN_T),
                (SHAFT_X, SHAFT_Y, horn_cz), M_HORN, bevel=0.40, rot=(0, 0, ang))
    a = math.radians(ang)
    for s in (-1, 1):
        hx = SHAFT_X + s * HORN_HOLE_RAD * math.cos(a)
        hy = SHAFT_Y + s * HORN_HOLE_RAD * math.sin(a)
        hc = K.cyl(f"cut_horn_{i}_{s}", HORN_HOLE_R, 4.0, (hx, hy, horn_cz),
                   verts=20, bevel=0.0)
        K.cut(arm, hc)
    K._shade_smooth_by_angle(arm, 35.0)
    horn_parts.append(arm)
for i in range(4):
    a = math.radians(HORN_ANGLE + 90.0 * i)
    tx = SHAFT_X + HORN_HOLE_RAD * math.cos(a)
    ty = SHAFT_Y + HORN_HOLE_RAD * math.sin(a)
    horn_parts.append(
        K.ring(f"Horn_Tip_{i}", HORN_HW, HORN_HOLE_R, HORN_T, (tx, ty, horn_cz),
               M_HORN, verts=32, bevel=0.22)
    )
horn_parts.append(
K.cyl("Horn_Hub", 3.00, 2.38, (SHAFT_X, SHAFT_Y, 27.17), M_HORN,
          verts=36, bevel=0.32)
)
horn = K.join("Servo_Horn", horn_parts)
K._shade_smooth_by_angle(horn, 35.0)
# hub top collar + centre screw
K.cyl("Horn_Hub_Collar", 1.90, 0.34, (SHAFT_X, SHAFT_Y, 28.50), M_HORN,
      verts=28, bevel=0.12)
K.cyl("Horn_Screw_Head", 1.30, 1.22, (SHAFT_X, SHAFT_Y, 29.20), M_SILVER,
      verts=24, bevel=0.36)
K.box("Horn_Screw_SlotA", (1.55, 0.24, 0.09), (SHAFT_X, SHAFT_Y, 29.805), M_SLOT,
      bevel=0.0, rot=(0, 0, 18.0))
K.box("Horn_Screw_SlotB", (1.55, 0.24, 0.09), (SHAFT_X, SHAFT_Y, 29.805), M_SLOT,
      bevel=0.0, rot=(0, 0, 108.0))

# ── 6. front / back / top markings ──
add_text("Marking_SG90_Front", "SG90", 3.5, (0.0, BODY_Y0 - 0.035, 19.75),
         M_TEXT, rot=(90, 0, 0), extrude=0.07)
add_text("Marking_9g_Front", "9g", 2.5, (0.0, BODY_Y0 - 0.035, 16.55),
         M_TEXT, rot=(90, 0, 0), extrude=0.07)
add_text("Marking_SG90_Back", "SG90", 3.5, (0.0, BODY_Y1 + 0.035, 19.75),
         M_TEXT, rot=(90, 0, 180), extrude=0.07)
# top-face moulded "9g": unrotated (reads left-to-right along +X in the top view)
add_text("Marking_9g_Top", "9g", 2.0, (-6.9, BODY_YC, BODY_TOP + 0.035),
         M_TEXT_TOP, rot=(0, 0, 0), extrude=0.05, res=2)

# ── 7. wire exit grommet on bottom-back edge (offset right, toward +X GND) ──
K.box("Wire_Grommet", (2.6, GROM_Y1 - GROM_Y0, 2.4),
      (GROM_X, (GROM_Y0 + GROM_Y1) * 0.5, 1.85), M_GROMMET, bevel=0.26)
# 3 crimp sleeves where the wires leave the grommet (stacked vertically)
WIRE_Z = {"orange": 2.52, "red": 1.80, "brown": 1.10}
for name, z in WIRE_Z.items():
    K.cyl(f"Grommet_Sleeve_{name}", 0.46, 0.40, (GROM_X, GROM_Y1 - 0.03, z),
          M_GROMMET, rot=(90, 0, 0), verts=16, bevel=0.07)

# ── 8. 3-wire lead: exits the grommet stacked vertically, runs along the
#        back gap and fans into the DuPont rear entries ──
# Pin mapping follows Breadbox's dots: orange (SIG) -> -X pin, red (VCC) ->
# centre pin, brown (GND) -> +X pin. Orange starts on top, brown at the bottom,
# so the three tubes never intersect while fanning out.
WIRE_PTS = {
    "orange": [
        (-5.40, 3.50, 2.52), (-5.40, 4.02, 2.52), (-5.15, 4.22, 2.52),
        (-4.30, 4.22, 2.51), (-3.50, 4.20, 2.50), (-3.05, 4.25, 2.49),
        (-2.70, 4.50, 2.49), (-2.54, 4.86, 2.50),
    ],
    "red": [
        (-5.40, 3.50, 1.80), (-5.40, 4.02, 1.80), (-5.15, 4.20, 1.81),
        (-4.40, 4.20, 1.83), (-3.30, 4.19, 1.87), (-1.90, 4.19, 1.93),
        (-0.95, 4.24, 2.10), (-0.45, 4.42, 2.36), (-0.10, 4.70, 2.48),
        (0.00, 4.86, 2.50),
    ],
    "brown": [
        (-5.40, 3.50, 1.10), (-5.40, 4.02, 1.10), (-5.15, 4.18, 1.11),
        (-4.40, 4.18, 1.13), (-3.00, 4.17, 1.17), (-1.00, 4.17, 1.24),
        (0.60, 4.19, 1.36), (1.60, 4.24, 1.60), (2.20, 4.38, 1.95),
        (2.48, 4.62, 2.30), (2.54, 4.86, 2.50),
    ],
}
WIRE_MATS = {"brown": M_BROWN, "red": M_RED, "orange": M_ORANGE}
for name, pts in WIRE_PTS.items():
    wire_tube(f"Wire_{name.capitalize()}", pts, WIRE_R, WIRE_MATS[name], samples=8, bevel_res=2)

# ── 9. black 3-pin DuPont connector with silver pins ──
conn_cy = (CONN_Y0 + CONN_Y1) * 0.5
K.box("Connector_Body", (CONN_W, CONN_Y1 - CONN_Y0, CONN_H),
      (0, conn_cy, CONN_H * 0.5), M_BLACK, bevel=0.28)
# latch / polarising bump on top
K.box("Connector_Latch", (2.7, 0.55, 0.45), (0, CONN_Y0 + 0.92, CONN_H + 0.12),
      M_BLACK, bevel=0.14)
# side grip ribs (2 per side)
for sx in (-1, 1):
    for ry in (-0.42, 0.42):
        K.box(f"Connector_Rib_{sx}_{ry}", (0.12, 0.42, 2.9),
              (sx * (CONN_W * 0.5 + 0.02), conn_cy + ry, CONN_H * 0.5), M_BLACK_RIB,
              bevel=0.04)
# wire entry collars on the rear face
for x in PIN_XS:
    K.cyl(f"Connector_Entry_{x}", 0.56, 0.30, (x, CONN_Y0 - 0.03, PIN_Z),
          M_BLACK_RIB, rot=(90, 0, 0), verts=18, bevel=0.08)
# front pin windows + silver pins
for i, x in enumerate(PIN_XS):
    K.box(f"Connector_Window_{i}", (1.00, 0.10, 1.00), (x, CONN_Y1 + 0.005, PIN_Z),
          M_RECESS, bevel=0.05)
    pin_len = PIN_Y1 - CONN_Y1
    K.box(f"Connector_Pin_{i}", (0.52, pin_len, 0.52),
          (x, CONN_Y1 + pin_len * 0.5 - 0.01, PIN_Z), M_SILVER, bevel=0.06)

# ───────────────────────────── recentre + finalize ─────────────────────────────
dx, dy = recentre_xy()
mn, mx = world_bbox_mm()
print(f"BUILD_BBOX min={['%.2f' % v for v in mn]} max={['%.2f' % v for v in mx]} "
      f"size={['%.2f' % (mx[i] - mn[i]) for i in range(3)]} shift=({dx:.2f},{dy:.2f})")

stats = K.finalize("sg90-servo", OUT, expected_bbox_mm=[32.5, 12, 30], tolerance_mm=2.0)
