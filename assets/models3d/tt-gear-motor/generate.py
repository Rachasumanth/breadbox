"""TT yellow gear motor with 65 mm wheel — Breadbox 3D model (catalog id: tt-gear-motor).

Real TT right-angle gearmotor orientation (manager QA correction, reference: Xem Studio /
Adafruit TT dimension sheet):
  * Motor can + yellow gearbox lie along X: motor can toward -X (x -35..-12), yellow
    gearbox toward +X (x -12..+25, 37 x 22.5 x 18.5 mm per the reference sheet).
  * The output shaft exits the SIDE (+Y face) of the gearbox, perpendicular to the motor
    can; the 65 mm wheel lies in the XZ plane (axle along Y) on the +Y side of the gearbox,
    centred at x = +2.5, y = +11.4, z = 32.5.
  * Side-by-side gearbox + wheel gives Y = 36.0 mm (y -18..+18, centred); base on Z = 0
    (wheel touches Z = 0 and Z = 65); X = 70.0 mm (motor end -35 .. wheel edge +35).
  * 2-pin white lead connector on the base plane at the Breadbox pin dots M+ (0,-10,0) /
    M- (8,-10,0), fed by red/black leads from the motor end-bell tabs.
  * GLB packaging: one mesh per material (17), unused UV/colour layers stripped.

Run:  blender -b --python assets/models3d/tt-gear-motor/generate.py
"""
import math
import os
import sys

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")
import blender_kit as K  # noqa: E402

import bmesh  # noqa: E402
import bpy  # noqa: E402

OUT = os.path.dirname(os.path.abspath(__file__))
MM = K.MM

# ───────────────────────────── key layout constants (mm) ─────────────────────────────
# Wheel (XZ plane, axle along Y, +Y side of the gearbox)
WHEEL_XC = 2.5
WHEEL_YC = 11.4          # tyre spans y 5.0 .. 17.8 (12.8 mm wide)
WHEEL_ZC = 32.5
TYRE_W = 12.8
TYRE_Y0, TYRE_Y1 = 5.0, 17.8

# Gearbox (yellow): 37.0 x 22.5 x 18.5 mm including front panel/screws
GB_X0, GB_X1 = -12.0, 25.0       # 37.0 mm long, centre x = 6.5
GB_CX = 0.5 * (GB_X0 + GB_X1)
GB_CORE_Y0, GB_CORE_Y1 = -17.0, 4.5   # 21.5 mm core; front panel + screws reach y = -18.0
GB_YC = 0.5 * (GB_CORE_Y0 + GB_CORE_Y1)   # -6.25
GB_Z0, GB_Z1 = 21.5, 40.0        # 18.5 mm tall
GB_ZC = 0.5 * (GB_Z0 + GB_Z1)    # 30.75

# Output shaft / wheel axis height on the gearbox side face
SHAFT_Z = WHEEL_ZC               # 32.5

# Motor can (Ø18.5 mm, 130-size) coaxial with the gearbox body, toward -X
MOTOR_YC = GB_YC                 # -6.25
MOTOR_ZC = GB_ZC                 # 30.75
MOTOR_R = 9.25

# 2-pin lead connector on the base plane at catalog pins M+ (0,-10,0) / M- (8,-10,0)
CONN_X = 4.0
CONN_Y = -9.7
CONN_Z = 2.3


# ───────────────────────────── local mesh helpers ─────────────────────────────
def cbox(name, size, loc, material, bevel=0.25, rot=None, segments=1):
    """Box with controllable bevel segments (kit box() always uses 2)."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=tuple(v * MM for v in loc))
    obj = bpy.context.object
    obj.name = name
    obj.scale = tuple(v * MM for v in size)
    if material is not None:
        obj.data.materials.append(material)
    if rot is not None:
        obj.rotation_euler = tuple(math.radians(a) for a in rot)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if bevel > 0:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel * MM
        mod.segments = segments
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(40)
        K._apply_modifier(obj, mod)
    K._shade_smooth_by_angle(obj, 35.0)
    K._register(obj)
    return obj


def prism_mesh(name, verts_mm, faces, material, bevel=0.4, smooth_angle=35.0):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bv = [bm.verts.new((x * MM, y * MM, z * MM)) for x, y, z in verts_mm]
    for f in faces:
        bm.faces.new([bv[i] for i in f])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    if bevel > 0:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel * MM
        mod.segments = 2
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(40)
        K._apply_modifier(obj, mod)
    K._shade_smooth_by_angle(obj, smooth_angle)
    K._register(obj)
    return obj


def spoke(name, angle_deg, r0, r1, w0, w1, thick, xc, yc, zc, material, bevel=0.35):
    """Tapered radial spoke prism in the XZ plane, centred at (xc, yc, zc).

    Local axes: X = tangential, Y = wheel thickness, Z = radial; rotated about Y.
    angle 0 points to +Z (top), 90 deg points to +X.
    """
    t = thick / 2.0
    local = [
        (-w0, -t, r0), (w0, -t, r0), (w1, -t, r1), (-w1, -t, r1),
        (-w0, t, r0), (w0, t, r0), (w1, t, r1), (-w1, t, r1),
    ]
    faces = [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (3, 2, 6, 7), (0, 3, 7, 4), (1, 5, 6, 2)]
    a = math.radians(angle_deg)
    ca, sa = math.cos(a), math.sin(a)
    world = []
    for x, y, z in local:
        x2 = x * ca + z * sa
        z2 = -x * sa + z * ca
        world.append((xc + x2, yc + y, zc + z2))
    return prism_mesh(name, world, faces, material, bevel=bevel, smooth_angle=40.0)


def wire(name, pts, radius, material, resolution_u=5, bevel_resolution=1):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = resolution_u
    curve.bevel_depth = radius * MM
    curve.bevel_resolution = bevel_resolution
    curve.use_fill_caps = True
    sp = curve.splines.new("NURBS")
    sp.points.add(len(pts) - 1)
    for p, (x, y, z) in zip(sp.points, pts):
        p.co = (x * MM, y * MM, z * MM, 1.0)
    sp.order_u = 4
    sp.use_endpoint_u = True
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    for o in bpy.context.selected_objects:
        o.select_set(False)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.data.materials.append(material)
    K._shade_smooth_by_angle(obj, 60.0)
    K._register(obj)
    return obj


# ───────────────────────────── build ─────────────────────────────
def build():
    K.reset_scene()

    # Materials
    yellow = K.mat("Gearbox Yellow", "#F0B400", roughness=0.36, coat=0.25)
    yellow_shade = K.mat("Gearbox Yellow Shade", "#CC9400", roughness=0.45, coat=0.15)
    yellow_seam = K.mat("Gearbox Seam", "#7C5C00", roughness=0.6)
    ink = K.mat("Marking Ink", "#2B2314", roughness=0.55)
    white = K.mat("Wheel White Plastic", "#F1F0EA", roughness=0.42)
    nylon = K.mat("Connector White Nylon", "#ECE9DF", roughness=0.5)
    rubber = K.mat("Tyre Rubber Black", "#17181A", roughness=0.9)
    tread = K.mat("Rubber Tread", "#26272B", roughness=0.84)
    steel = K.mat("Motor Can Steel", "#C4C8CD", metallic=0.92, roughness=0.28)
    steel_dark = K.mat("Motor Cap Steel", "#80858C", metallic=0.9, roughness=0.38)
    dark = K.mat("Motor End Cap Dark", "#25272A", roughness=0.55)
    brass = K.mat("Brass Terminal", "#C99C3F", metallic=0.9, roughness=0.3)
    axle_mat = K.mat("Steel Axle", "#B6BBC2", metallic=0.95, roughness=0.22)
    screw = K.mat("Screw Silver", "#D6D9DD", metallic=0.95, roughness=0.25)
    red = K.mat("Wire Red", "#C2281F", roughness=0.5)
    black = K.mat("Wire Black", "#151618", roughness=0.5)
    bushing = K.mat("Bushing Brass", "#A98645", metallic=0.85, roughness=0.35)

    # ══════════════════════════ 1. WHEEL (XZ plane, +Y side of gearbox) ══════════════════════════
    # Black rubber carcass ring, Ø63 mm at the tread base (lugs bring it to Ø65).
    K.ring(
        "Tyre_Carcass", outer_radius=31.5, inner_radius=26.6, depth=TYRE_W,
        loc=(WHEEL_XC, WHEEL_YC, WHEEL_ZC), material=rubber, rot=(90, 0, 0), verts=72, bevel=0.8,
    )

    # Tread lugs: 48 positions in the XZ plane; even = full-width rib, odd = two shoulder blocks.
    # Left un-bevelled (crisp moulded rubber edges) to keep 72 duplicated lugs cheap.
    n_lugs = 48
    for k in range(n_lugs):
        phi = 360.0 * k / n_lugs
        a = math.radians(phi)
        r_mid = 31.85  # radial 31.2 .. 32.5
        lx = WHEEL_XC + r_mid * math.sin(a)
        lz = WHEEL_ZC + r_mid * math.cos(a)
        rot = (0, phi, 0)
        if k % 2 == 0:
            cbox(f"Tread_Lug_{k:02d}", (2.3, 10.4, 1.3), (lx, WHEEL_YC, lz), tread,
                 bevel=0.0, rot=rot, segments=1)
        else:
            cbox(f"Tread_Lug_{k:02d}a", (2.3, 3.0, 1.3), (lx, WHEEL_YC - 3.7, lz), tread,
                 bevel=0.0, rot=rot, segments=1)
            cbox(f"Tread_Lug_{k:02d}b", (2.3, 3.0, 1.3), (lx, WHEEL_YC + 3.7, lz), tread,
                 bevel=0.0, rot=rot, segments=1)

    # White plastic rim ring
    K.ring(
        "Wheel_Rim", outer_radius=27.4, inner_radius=21.6, depth=10.0,
        loc=(WHEEL_XC, WHEEL_YC, WHEEL_ZC), material=white, rot=(90, 0, 0), verts=72, bevel=0.6,
    )

    # Hub tube
    K.cyl(
        "Wheel_Hub_Tube", radius=7.5, depth=8.8, loc=(WHEEL_XC, WHEEL_YC, WHEEL_ZC), material=white,
        rot=(90, 0, 0), verts=48, bevel=0.6,
    )

    # 6 spokes on both the outer (+Y) face and inner (-Y) face of the dished hub
    for i in range(6):
        ang = 60.0 * i
        spoke(f"Wheel_Spoke_Outer_{i}", ang, 5.6, 22.6, 2.4, 1.8, 2.8,
              WHEEL_XC, 14.8, WHEEL_ZC, white, bevel=0.35)
        spoke(f"Wheel_Spoke_Inner_{i}", ang, 5.6, 22.6, 2.4, 1.8, 2.4,
              WHEEL_XC, 8.2, WHEEL_ZC, white, bevel=0.35)

    # Axle hub cap: white flange + silver washer + hex nut + steel axle end (y max = +18.0)
    K.cyl(
        "Wheel_Hub_Flange", radius=9.0, depth=1.3, loc=(WHEEL_XC, 16.25, WHEEL_ZC), material=white,
        rot=(90, 0, 0), verts=48, bevel=0.3,
    )
    K.cyl(
        "Axle_Washer", radius=5.6, depth=0.4, loc=(WHEEL_XC, 17.05, WHEEL_ZC), material=screw,
        rot=(90, 0, 0), verts=40, bevel=0.12,
    )
    K.cyl(
        "Axle_Hex_Nut", radius=4.4, depth=0.55, loc=(WHEEL_XC, 17.475, WHEEL_ZC), material=screw,
        rot=(90, 0, 0), verts=6, bevel=0.2, smooth_angle=20.0,
    )
    K.cyl(
        "Axle_End_Tip", radius=1.8, depth=0.3, loc=(WHEEL_XC, 17.85, WHEEL_ZC), material=axle_mat,
        rot=(90, 0, 0), verts=24, bevel=0.08,
    )

    # ══════════════════════════ 2. YELLOW GEARBOX (37 x 22.5 x 18.5 mm) ══════════════════════════
    # Core housing: x -12..+25, y -17..+4.5 (front panel + screws bring Y to -18.0), z 21.5..40.0
    K.box(
        "Gearbox_Body", (GB_X1 - GB_X0, GB_CORE_Y1 - GB_CORE_Y0, GB_Z1 - GB_Z0),
        (GB_CX, GB_YC, GB_ZC), yellow, bevel=1.6,
    )

    # Stepped moulded panel on the front (-Y) face: darker raised frame + brighter inner plate
    cbox("Gearbox_PanelFrame", (22.0, 0.8, 12.6), (GB_CX, -17.3, 30.5), yellow_shade, bevel=0.35, segments=2)
    cbox("Gearbox_PanelPlate", (19.6, 0.5, 10.6), (GB_CX, -17.65, 30.5), yellow, bevel=0.25, segments=1)

    # Moulded ribs on the top and bottom faces
    for idx, ry in enumerate((-13.5, -6.25, 1.0)):
        cbox(f"Gearbox_Rib_Top_{idx}", (29.0, 1.2, 0.55), (GB_CX, ry, 40.15), yellow, bevel=0.2, segments=1)
        cbox(f"Gearbox_Rib_Bot_{idx}", (29.0, 1.2, 0.55), (GB_CX, ry, 21.35), yellow, bevel=0.2, segments=1)

    # "TT" + "1:48" moulded marking on the front panel (faces -Y, reads left-to-right)
    K.text("Marking_TT", "TT", 4.6, (GB_CX, -17.84, 32.2), ink, rot=(90, 0, 0), extrude=0.10, bold=True)
    K.text("Marking_Ratio", "1:48", 2.2, (GB_CX, -17.84, 28.5), ink, rot=(90, 0, 0), extrude=0.10, bold=True)
    # Bar sits 0.03 mm proud of the panel plate face (y = -17.90) so it cannot z-fight.
    cbox("Marking_Bar", (5.6, 0.14, 0.4), (GB_CX, -17.86, 26.6), ink, bevel=0.0)

    # Screws: 4 on the front (-Y) face + 2 on the far (+X) end face = 6 silver Phillips heads.
    # Front screws protrude to y = -18.0 (sets the gearbox's 22.5 mm Y width together with the core).
    def front_screw(tag, sx, sz):
        K.cyl(f"Screw_Boss_{tag}", radius=1.85, depth=0.8, loc=(sx, -17.35, sz),
              material=yellow_shade, rot=(90, 0, 0), verts=20, bevel=0.2)
        K.cyl(f"Screw_Head_{tag}", radius=1.35, depth=0.45, loc=(sx, -17.70, sz),
              material=screw, rot=(90, 0, 0), verts=18, bevel=0.15)
        cbox(f"Screw_Cross_{tag}a", (1.5, 0.10, 0.34), (sx, -17.95, sz), ink, bevel=0.0, rot=(0, 45, 0))
        cbox(f"Screw_Cross_{tag}b", (0.34, 0.10, 1.5), (sx, -17.95, sz), ink, bevel=0.0, rot=(0, 45, 0))

    for idx, (sx, sz) in enumerate(((-8.3, 24.9), (21.3, 24.9), (-8.3, 35.1), (21.3, 35.1))):
        front_screw(f"F{idx}", sx, sz)

    def end_screw(tag, sz):
        K.cyl(f"Screw_Boss_{tag}", radius=1.85, depth=0.8, loc=(25.3, GB_YC, sz),
              material=yellow_shade, rot=(0, 90, 0), verts=20, bevel=0.2)
        K.cyl(f"Screw_Head_{tag}", radius=1.35, depth=0.45, loc=(25.62, GB_YC, sz),
              material=screw, rot=(0, 90, 0), verts=18, bevel=0.15)
        cbox(f"Screw_Cross_{tag}a", (0.10, 1.5, 0.34), (25.87, GB_YC, sz), ink, bevel=0.0, rot=(45, 0, 0))
        cbox(f"Screw_Cross_{tag}b", (0.10, 0.34, 1.5), (25.87, GB_YC, sz), ink, bevel=0.0, rot=(45, 0, 0))

    end_screw("E0", 24.9)
    end_screw("E1", 35.1)

    # Bearing boss on the +Y side face where the output shaft exits toward the wheel
    # (r = 5.6 keeps it inside the flat part of the 18.5 mm-tall side face below the top bevel).
    K.cyl("Bearing_Boss_Outer", radius=5.6, depth=1.3, loc=(WHEEL_XC, 5.15, SHAFT_Z),
          material=yellow, rot=(90, 0, 0), verts=48, bevel=0.3)
    K.cyl("Bearing_Boss_Inner", radius=4.2, depth=1.7, loc=(WHEEL_XC, 5.35, SHAFT_Z),
          material=yellow_shade, rot=(90, 0, 0), verts=40, bevel=0.22)
    K.cyl("Axle_Bushing", radius=3.2, depth=1.4, loc=(WHEEL_XC, 6.5, SHAFT_Z),
          material=bushing, rot=(90, 0, 0), verts=32, bevel=0.15)
    K.cyl("Axle_Shaft", radius=2.0, depth=8.0, loc=(WHEEL_XC, 11.0, SHAFT_Z),
          material=axle_mat, rot=(90, 0, 0), verts=20, bevel=0.15)

    # Yellow collar where the gearbox moulds around the motor can (x -13.2..-10.4) + dark seam ring
    K.cyl("Gearbox_MotorCollar", radius=10.3, depth=2.8, loc=(-11.8, MOTOR_YC, MOTOR_ZC),
          material=yellow, rot=(0, 90, 0), verts=56, bevel=0.4)
    K.cyl("Gearbox_CollarSeam", radius=10.38, depth=0.3, loc=(-12.35, MOTOR_YC, MOTOR_ZC),
          material=yellow_seam, rot=(0, 90, 0), verts=56, bevel=0.0)

    # ══════════════════════════ 3. SILVER DC MOTOR CAN (-X) ══════════════════════════
    # Ø18.5 mm silver can: visible x -32.6..-13.2 (the remaining ~10 mm of the 33 mm motor sits
    # inside the gearbox, hidden).
    K.cyl("Motor_Can", radius=MOTOR_R, depth=19.4, loc=(-22.9, MOTOR_YC, MOTOR_ZC),
          material=steel, rot=(0, 90, 0), verts=56, bevel=0.45)
    # Rolled seam ring near the rear
    K.cyl("Motor_Can_Seam", radius=9.38, depth=0.6, loc=(-31.6, MOTOR_YC, MOTOR_ZC),
          material=steel_dark, rot=(0, 90, 0), verts=56, bevel=0.15)
    # Two small dark ventilation slots on the upper-front quadrant of the can
    vent_a = math.radians(42.0)
    for i, xx in enumerate((-27.4, -25.2)):
        vy = MOTOR_YC - 9.25 * math.sin(vent_a)
        vz = MOTOR_ZC + 9.25 * math.cos(vent_a)
        cbox(f"Motor_Vent_{i}", (2.0, 0.9, 0.4), (xx, vy, vz), dark, bevel=0.12, rot=(42.0, 0, 0), segments=1)
    # White nylon end bell at the rear (x -34.75..-32.55) with dark inner cap and brass pin
    K.cyl("Motor_EndBell_White", radius=9.7, depth=2.2, loc=(-33.65, MOTOR_YC, MOTOR_ZC),
          material=nylon, rot=(0, 90, 0), verts=56, bevel=0.4)
    # Dark cap front face at x = -34.94; brass pin reaches x = -35.0 (0.06 mm proud, no z-fight).
    K.cyl("Motor_EndCap_Dark", radius=6.4, depth=0.5, loc=(-34.69, MOTOR_YC, MOTOR_ZC),
          material=dark, rot=(0, 90, 0), verts=44, bevel=0.15)
    K.cyl("Motor_RearPin_Brass", radius=1.5, depth=0.14, loc=(-34.93, MOTOR_YC, MOTOR_ZC),
          material=brass, rot=(0, 90, 0), verts=24, bevel=0.0)
    # Brass solder tabs at the bottom of the end bell
    for name, ty in (("Motor_Terminal_A", MOTOR_YC - 2.4), ("Motor_Terminal_B", MOTOR_YC + 2.4)):
        cbox(name, (2.0, 0.9, 1.5), (-33.8, ty, 21.7), brass, bevel=0.2, segments=1)

    # ══════════════════════════ 4. WIRE LEADS + 2-PIN CONNECTOR ══════════════════════════
    # Red lead: motor tab A -> down to the base plane -> connector pin at x = 0 (M+)
    wire("Wire_Red", [
        (-33.8, -8.65, 21.0), (-34.1, -9.8, 15.0), (-34.0, -10.8, 8.0), (-32.8, -11.5, 2.8),
        (-29.5, -11.7, 1.0), (-22.0, -11.4, 0.9), (-14.0, -10.8, 0.9), (-6.5, -10.2, 1.2),
        (-2.0, -9.0, 2.1), (0.0, -9.2, 2.3),
    ], 0.62, red)
    # Black lead: motor tab B -> down to the base plane -> connector pin at x = 8 (M-)
    wire("Wire_Black", [
        (-33.8, -3.85, 21.0), (-34.0, -5.0, 15.5), (-33.8, -7.2, 9.0), (-32.6, -9.4, 3.4),
        (-29.8, -10.6, 1.2), (-23.0, -10.6, 0.9), (-15.0, -10.3, 0.9), (-7.0, -10.0, 1.0),
        (-1.0, -10.0, 1.1), (4.5, -9.4, 1.9), (8.0, -9.4, 2.3),
    ], 0.62, black)

    # White 2-pin lead connector resting on the base plane at pins (0,-10,0) and (8,-10,0)
    K.box("Terminal_Header_Housing", (11.4, 4.6, 4.6), (CONN_X, CONN_Y, CONN_Z), nylon, bevel=0.6)
    cbox("Terminal_Header_Latch", (9.4, 3.2, 0.6), (CONN_X, CONN_Y + 0.2, 4.85), nylon, bevel=0.25, segments=1)
    for px in (0.0, 8.0):
        cbox(f"Header_Socket_{int(px)}", (2.6, 0.35, 2.6), (px, -12.02, 2.3), dark, bevel=0.0)
        cbox(f"Header_Pin_{int(px)}", (1.0, 0.4, 1.0), (px, -12.12, 2.3), brass, bevel=0.1)
    cbox("Header_Pin1_Mark", (1.2, 1.2, 0.12), (CONN_X - 4.2, -10.6, 4.62), ink, bevel=0.0)

    merge_by_material()
    strip_unused_data()


# ───────────────────────────── GLB size reduction ─────────────────────────────
def merge_by_material():
    """Join every primitive that shares a material into one single-material mesh.

    Every helper in this script assigns exactly one material per object, so this
    produces one named mesh per material (17 nodes / 17 primitives) with identical
    geometry to the unmerged build.
    """
    by_mat: dict[str, list] = {}
    for obj in list(K._model_collection().objects):
        if obj.type != "MESH":
            continue
        mat = obj.data.materials[0] if obj.data.materials else None
        key = mat.name if mat is not None else "Unassigned"
        by_mat.setdefault(key, []).append(obj)
    for key, objs in sorted(by_mat.items()):
        safe = "".join(ch if ch.isalnum() else "_" for ch in key).strip("_")
        name = f"TT_{safe}"
        if len(objs) > 1:
            K.join(name, objs)
        else:
            objs[0].name = name


def strip_unused_data():
    """Remove data the GLB does not need (no textures are used anywhere).

    The glTF exporter always writes every UV layer / colour attribute it finds;
    font-converted text and the kit primitives carry unused UV maps that would add
    ~180 KB of TEXCOORD_0 to the GLB. Normals and smooth/flat shading are kept.
    """
    for obj in K._model_collection().objects:
        if obj.type != "MESH":
            continue
        me = obj.data
        while me.uv_layers:
            me.uv_layers.remove(me.uv_layers[0])
        for attr in list(me.color_attributes):
            me.color_attributes.remove(attr)
        # Every merged mesh carries exactly one material; point all faces at slot 0.
        for p in me.polygons:
            p.material_index = 0
        me.update()


if __name__ == "__main__":
    build()
    K.finalize("tt-gear-motor", OUT, expected_bbox_mm=[70, 36, 65], tolerance_mm=2.5)
