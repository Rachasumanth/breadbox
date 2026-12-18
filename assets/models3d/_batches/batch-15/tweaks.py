"""Per-batch visual fixes for batch-15 (applied after iot_kit.build, before finalize).

Rebuilds the six archetype models with corrected proportions, real-component
detail, readable silkscreen and complete ANIM_* node coverage while keeping the
exact target bounding boxes.
"""
from __future__ import annotations

import math

import bpy

import blender_kit as K
import iot_kit as I

MM = K.MM


# ───────────────────────────── helpers ─────────────────────────────


def _model_objs():
    return list(bpy.data.collections[K.MODEL_COLLECTION].objects)


def _clear():
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    K._MODEL_OBJECTS.clear()


def _recenter():
    objs = [o for o in bpy.data.collections[K.MODEL_COLLECTION].objects if o.type == "MESH"]
    if not objs:
        return
    bpy.context.view_layer.update()
    mn, mx = K._scene_bbox(objs)
    dx, dy, dz = -(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z
    if abs(dx) + abs(dy) + abs(dz) > 1e-7:
        for o in objs:
            o.location.x += dx
            o.location.y += dy
            o.location.z += dz
        bpy.context.view_layer.update()


def _tube(name, pts, radius, mat, bevel_res=2, res_u=5):
    """Smooth NURBS tube through control points (mm), converted to mesh."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.resolution_u = res_u
    cu.bevel_depth = radius * MM
    cu.bevel_resolution = bevel_res
    cu.use_fill_caps = True
    sp = cu.splines.new("NURBS")
    sp.points.add(len(pts) - 1)
    for i, (x, y, z) in enumerate(pts):
        sp.points[i].co = (x * MM, y * MM, z * MM, 1.0)
    sp.use_endpoint_u = True
    sp.order_u = min(4, len(pts))
    obj = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    for o in bpy.context.selected_objects:
        o.select_set(False)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.name = name
    return K._register(obj)


def _screw_hole(x, y, z, r=0.85, ring_w=0.4):
    K.cyl(f"Hole_{x}_{y}", r, 0.08, (x, y, z + 0.02), I.dark("Hole_Dark"), verts=16, bevel=0.0)
    K.ring(f"Ring_{x}_{y}", r + ring_w, r, 0.10, (x, y, z + 0.04), I.gold("Hole_Gold"), verts=18)


def _smd_led(name, x, y, z, color_name, color, size=(1.6, 1.0, 0.75)):
    m = I.M(f"ANIM_LED_{color_name}", color, roughness=0.25, emission=color,
            emission_strength=0.25, coat=0.4)
    return K.box(name, size, (x, y, z + size[2] / 2), m, bevel=0.18)


def _label(name, body, size, x, y, z, color="#F5F5F0", extrude=0.03, bold=False):
    """Low-resolution extruded text (keeps small silkscreen labels lean)."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size * MM
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = extrude * MM
    curve.resolution_u = 3
    curve.offset = (0.02 * MM) if bold else 0.0
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = (x * MM, y * MM, z * MM)
    obj.data.materials.append(I.M(f"Ink_{color}", color, roughness=0.6))
    for o in bpy.context.selected_objects:
        o.select_set(False)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.name = name
    return K._register(obj)


# ───────────────────────────── 1. jumper wires ─────────────────────────────


def _fix_jumper(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 70 x 38 x 8
    colors = ["#D22B2B", "#F47A20", "#F2C230", "#22A65A", "#1E5BC6", "#8B5CF6"]
    arches = [5.1, 5.9, 4.4, 5.6, 5.9, 4.8]
    sways = [0.8, -0.7, 0.9, -0.9, 0.7, -0.8]
    for i, col in enumerate(colors):
        y0 = -16.6 + i * 6.64
        z0 = 1.75
        # Black Dupont connector housings at both ends (long axis along X).
        for side, tag in ((-1, "L"), (1, "R")):
            hx = side * 27.9
            K.box(f"Jumper_Housing_{tag}_{i}", (7.2, 3.2, 3.4), (hx, y0, 1.7),
                  I.black("Dupont_Black"), bevel=0.45)
            # moulded grip ridges + metal contact window
            for g in (-1.0, 0.0, 1.0):
                K.box(f"Jumper_Ridge_{tag}_{i}_{g}", (0.45, 3.35, 0.35),
                      (side * 25.4 + g * 0.8, y0, 3.35),
                      I.dark("Dupont_Ridge"), bevel=0.12)
            K.box(f"Jumper_Window_{tag}_{i}", (2.0, 1.15, 0.12),
                  (side * 29.6, y0, 3.42), I.dark("Dupont_Window"), bevel=0.08)
            # square male pin pointing outward
            K.box(f"Jumper_Pin_{tag}_{i}", (4.4, 0.85, 0.85),
                  (side * 32.9, y0, 1.7), I.metal(), bevel=0.14)
        # gentle curved wire between the two housings
        pts = []
        n = 7
        for k in range(n):
            t = k / (n - 1)
            x = -24.3 + 48.6 * t
            z = z0 + arches[i] * math.sin(math.pi * t) + 0.30 * math.sin(2 * math.pi * t) * (1 if i % 2 else -1)
            y = y0 + sways[i] * math.sin(2 * math.pi * t)
            pts.append((x, y, z))
        mat = I.M(f"Jumper_{col}", col, roughness=0.36, coat=0.25)
        _tube(f"Jumper_Wire_{i}", pts, 0.68, mat, bevel_res=2, res_u=5)


# ───────────────────────────── 2. breadboard ─────────────────────────────


def _fix_breadboard(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 165 x 55 x 10
    K.box("BB_Body", (w, d, h), (0, 0, h / 2), I.white("BB_White"), bevel=0.9)

    # Recessed centre channel (darker trough with soft shadow strip).
    K.box("BB_Channel", (w * 0.92, 4.4, 0.30), (0, 0, h - 0.06),
          I.M("BB_Channel", "#C9C9C1", roughness=0.7), bevel=0.12)
    K.box("BB_ChannelShade", (w * 0.88, 1.1, 0.10), (0, 0, h + 0.07),
          I.M("BB_ChannelShade", "#B7B7AF", roughness=0.75), bevel=0.05)

    hole_mat = I.dark("BB_Hole")
    holes = []
    cols = 30
    xs = [-w * 0.45 + c * (w * 0.90 / (cols - 1)) for c in range(cols)]

    # 30 x 5 tie-point grid each side of the channel.
    for side in (-1, 1):
        for r in range(5):
            y = side * (4.8 + r * 2.9)
            for c, x in enumerate(xs):
                holes.append(K.box(f"BB_Tie_{side}_{r}_{c}", (0.95, 0.95, 0.12),
                                   (x, y, h + 0.0), hole_mat, bevel=0.0))

    # Red / blue power rails + rail holes each side.
    rail_r = I.M("BB_Rail_R", "#D22B2B", roughness=0.6)
    rail_b = I.M("BB_Rail_B", "#1E5BC6", roughness=0.6)
    for side in (-1, 1):
        K.box(f"BB_RailLine_B_{side}", (w * 0.90, 0.85, 0.10), (0, side * 19.6, h + 0.03),
              rail_b, bevel=0.0)
        K.box(f"BB_RailLine_R_{side}", (w * 0.90, 0.85, 0.10), (0, side * 23.2, h + 0.03),
              rail_r, bevel=0.0)
        for c, x in enumerate(xs):
            holes.append(K.box(f"BB_RailHole_B_{side}_{c}", (0.95, 0.95, 0.12),
                               (x, side * 21.0, h + 0.0), hole_mat, bevel=0.0))
            holes.append(K.box(f"BB_RailHole_R_{side}_{c}", (0.95, 0.95, 0.12),
                               (x, side * 24.5, h + 0.0), hole_mat, bevel=0.0))

    K.join("BB_Holes", holes)

    # Row letters a-e / f-j in the left margin.
    labels = []
    for r, ch in enumerate("abcde"):
        labels.append(_label(f"BB_Row_{ch}", ch, 2.4, -79.6, -(4.8 + r * 2.9), h + 0.08,
                             "#555555", extrude=0.03))
    for r, ch in enumerate("fghij"):
        labels.append(_label(f"BB_Row_{ch}", ch, 2.4, -79.6, (4.8 + r * 2.9), h + 0.08,
                             "#555555", extrude=0.03))
    # Rail polarity markings at both ends.
    for side in (-1, 1):
        labels.append(_label(f"BB_Plus_{side}", "+", 3.4, 78.9, side * 23.2, h + 0.08,
                             "#D22B2B", extrude=0.03, bold=True))
        labels.append(_label(f"BB_Minus_{side}", "-", 3.8, 78.9, side * 19.6, h + 0.08,
                             "#1E5BC6", extrude=0.03, bold=True))
    labels.append(_label("BB_Col1", "1", 1.9, -74.0, 26.0, h + 0.08, "#555555", extrude=0.03))
    labels.append(_label("BB_Col30", "30", 1.9, 74.0, 26.0, h + 0.08, "#555555", extrude=0.03))
    # Product marking on the centre channel.
    labels.append(_label("BB_Title", "BREADBOARD 830", 2.1, 0, 0, h + 0.12, "#555555",
                         extrude=0.03, bold=True))
    # Join all silkscreen text into one multi-material mesh to keep the GLB lean.
    K.join("BB_Labels", labels)


# ───────────────────────────── 3. 2WD chassis ─────────────────────────────


def _wheel_side(prefix, cx, cy, cz, r_outer, width):
    """Black tyre + white 5-spoke hub + silver cap, axle along X."""
    rubber = I.M("Chassis_Wheel", "#14161A", roughness=0.7)
    tread_m = I.M("Chassis_Tread", "#22252B", roughness=0.75)
    white = I.white("Chassis_Hub")
    silver = I.metal("Chassis_Cap")
    K.ring(f"{prefix}_Tyre", r_outer - 1.3, r_outer - 8.2, width - 1.0,
           (cx, cy, cz), rubber, rot=(0, 90, 0), verts=40)
    n = 20
    for k in range(n):
        a = 2 * math.pi * k / n
        rr = r_outer - 1.5
        K.box(f"{prefix}_Tread_{k}", (width, 3.0, 4.6),
              (cx, cy + rr * math.cos(a), cz + rr * math.sin(a)),
              tread_m, bevel=0.35, rot=(math.degrees(a), 0, 0))
    K.ring(f"{prefix}_HubRim", r_outer - 8.0, r_outer - 11.2, width - 3.2,
           (cx, cy, cz), white, rot=(0, 90, 0), verts=32)
    for k in range(5):
        a = 2 * math.pi * k / 5
        rr = (r_outer - 11.2 + 6.0) / 2
        K.box(f"{prefix}_Spoke_{k}", (width - 4.4, 3.6, r_outer - 17.2),
              (cx, cy + rr * math.cos(a), cz + rr * math.sin(a)),
              white, bevel=0.35, rot=(math.degrees(a), 0, 0))
    K.cyl(f"{prefix}_Boss", 6.2, width - 2.4, (cx, cy, cz), white,
          rot=(0, 90, 0), verts=24, bevel=0.35)
    K.cyl(f"{prefix}_Cap", 3.4, width - 0.2, (cx, cy, cz), silver,
          rot=(0, 90, 0), verts=20, bevel=0.35)


def _fix_chassis(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 165 x 108 x 60
    plate_z = 29.5
    plate_t = 3.0
    plate_bot = plate_z - plate_t / 2  # 28.0

    # Dark acrylic lower plate with real cut-outs.
    plate = K.box("Chassis_Plate", (136.0, 108.0, plate_t), (0, 0, plate_z),
                  I.M("Chassis_Acrylic", "#1B1E25", roughness=0.25, coat=0.5), bevel=1.0)
    cutters = []
    # central wiring hole
    cutters.append(K.cyl("cut_c", 9.0, 8.0, (0, 0, plate_z), None, verts=32, bevel=0.0))
    for sx in (-1, 1):
        for y in (-34.0, 36.0):
            cutters.append(K.cyl(f"cut_r_{sx}_{y}", 4.2, 8.0, (sx * 26.0, y, plate_z),
                                 None, verts=24, bevel=0.0))
    for sx in (-1, 1):
        cutters.append(K.box(f"cut_s1_{sx}", (20.0, 4.5, 8.0), (sx * 34.0, 12.0, plate_z),
                             None, bevel=0.0))
        cutters.append(K.box(f"cut_s2_{sx}", (14.0, 4.0, 8.0), (sx * 24.0, -47.0, plate_z),
                             None, bevel=0.0))
    for c in cutters:
        K.cut(plate, c)
    # Flat-shade the cut acrylic so boolean ngons do not produce warped normals.
    for p in plate.data.polygons:
        p.use_smooth = False

    # 4 brass hex standoffs (plate top 31 -> 60).
    for i, (x, y) in enumerate([(-58, -46), (58, -46), (-58, 46), (58, 46)]):
        K.cyl(f"Chassis_Standoff_{i}", 3.4, h - (plate_bot + plate_t), (x, y, (h + plate_bot + plate_t) / 2),
              I.gold("Standoff"), verts=6, bevel=0.3)
        K.cyl(f"Chassis_StandoffNut_{i}", 4.4, 1.2, (x, y, plate_bot + plate_t + 0.6),
              I.gold("Standoff"), verts=6, bevel=0.2)

    # 2 yellow TT gear motors under the plate + side wheels.
    yellow = I.M("Chassis_Motor", "#E8B800", roughness=0.45)
    can_m = I.steel("Chassis_Can")
    bracket_m = I.M("Chassis_Bracket", "#3A3F48", roughness=0.4, metallic=0.6)
    wheel_cy = 14.0
    wheel_cz = 27.5
    wheel_r = 27.5
    for side in (-1, 1):
        # yellow gearbox (output axle near its top edge)
        K.box(f"Chassis_Gearbox_{side}", (18.0, 30.0, 19.5), (side * 57.0, 14.0, 17.75),
              yellow, bevel=1.0)
        # gearbox moulded side ribs + screw heads
        for ry in (-7.0, 7.0):
            K.box(f"Chassis_Rib_{side}_{ry}", (0.8, 2.2, 15.0), (side * 66.1, 14.0 + ry, 17.75),
                  I.M("Chassis_MotorShade", "#C99C00", roughness=0.5), bevel=0.2)
        K.cyl(f"Chassis_MotorScrew_{side}", 1.5, 0.6, (side * 66.25, 14.0, 22.0),
              I.metal(), rot=(0, 90, 0), verts=14, bevel=0.1)
        # motor can pointing inward
        K.cyl(f"Chassis_MotorCan_{side}", 8.2, 20.0, (side * 39.0, 14.0, 17.75),
              can_m, rot=(0, 90, 0), verts=28, bevel=0.4)
        K.cyl(f"Chassis_MotorEnd_{side}", 6.4, 2.0, (side * 28.5, 14.0, 17.75),
              I.dark("Chassis_MotorEnd"), rot=(0, 90, 0), verts=24, bevel=0.25)
        # mounting bracket bridging gearbox to plate underside
        K.box(f"Chassis_Bracket_{side}", (24.0, 34.0, 1.4), (side * 55.0, 14.0, plate_bot - 0.55),
              bracket_m, bevel=0.3)
        # output boss + white shaft into the wheel
        K.cyl(f"Chassis_AxleBoss_{side}", 4.4, 2.6, (side * 66.8, wheel_cy, wheel_cz),
              yellow, rot=(0, 90, 0), verts=20, bevel=0.3)
        K.cyl(f"Chassis_Axle_{side}", 2.5, 5.2, (side * 68.6, wheel_cy, wheel_cz),
              I.white("Chassis_Axle"), rot=(0, 90, 0), verts=16, bevel=0.2)
        # wheel at x = +-76.5, thickness 12 -> outer face +-82.5
        _wheel_side(f"Chassis_Wheel_{side}", side * 76.5, wheel_cy, wheel_cz, wheel_r, 12.0)

    # Front caster ball with bracket + collar.
    ball_r = 9.0
    K.box("Chassis_CasterPlate", (20.0, 20.0, 1.5), (0, -42.0, plate_bot - 0.5),
          bracket_m, bevel=0.3)
    K.box("Chassis_CasterBracket", (14.0, 14.0, 10.0), (0, -42.0, 22.5),
          bracket_m, bevel=1.2)
    K.cyl("Chassis_CasterCollar", 6.6, 4.0, (0, -42.0, 15.5),
          I.steel("Chassis_CasterCollar"), verts=24, bevel=0.3)
    K.sphere("Chassis_Caster", ball_r, (0, -42.0, ball_r),
             I.M("Chassis_Ball", "#2A2D33", roughness=0.3, coat=0.4), segments=24, rings=14)


# ───────────────────────────── 4. 65 mm rubber wheel ─────────────────────────────


def _fix_wheel(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 65 x 14 x 65
    cz = h / 2
    rubber = I.M("Wheel_Rubber", "#17191D", roughness=0.72)
    tread_m = I.M("Wheel_Tread", "#22252B", roughness=0.75)
    white = I.white("Wheel_Hub")
    silver = I.metal("Wheel_Cap")

    # All rotating parts share ANIM_Spin_Y_* so they pivot together.
    K.ring("ANIM_Spin_Y_Tyre", 30.4, 23.8, 11.0, (0, 0, cz), rubber,
           rot=(90, 0, 0), verts=48)
    n = 24
    for k in range(n):
        a = 2 * math.pi * k / n
        rr = 31.0
        K.box(f"ANIM_Spin_Y_Tread_{k}", (3.0, 12.0, 5.0),
              (rr * math.cos(a), 0, cz + rr * math.sin(a)),
              tread_m, bevel=0.35, rot=(0, -math.degrees(a), 0))
    # White rim + open 6-spoke hub + centre boss.
    K.ring("ANIM_Spin_Y_Hub", 23.9, 20.2, 8.8, (0, 0, cz), white,
           rot=(90, 0, 0), verts=40)
    for k in range(6):
        a = 2 * math.pi * k / 6
        rr = 13.0
        K.box(f"ANIM_Spin_Y_Spoke_{k}", (15.2, 6.6, 4.2),
              (rr * math.cos(a), 0, cz + rr * math.sin(a)),
              white, bevel=0.4, rot=(0, -math.degrees(a), 0))
    K.cyl("ANIM_Spin_Y_Boss", 6.4, 9.4, (0, 0, cz), white,
          rot=(90, 0, 0), verts=28, bevel=0.4)
    # Silver hub cap with dark axle holes on both faces.
    K.cyl("ANIM_Spin_Y_Cap", 3.6, 13.8, (0, 0, cz), silver,
          rot=(90, 0, 0), verts=24, bevel=0.45)
    for s in (-1, 1):
        K.cyl(f"ANIM_Spin_Y_AxleHole_{s}", 1.5, 0.12, (0, s * 6.95, cz),
              I.dark("Wheel_AxleHole"), rot=(90, 0, 0), verts=18, bevel=0.0)


# ───────────────────────────── 5. ESP-01 Wi-Fi ─────────────────────────────


def _fix_esp01(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 14 x 25 x 8
    t = 1.6
    K.box("PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat("#1553A0"), bevel=0.45)
    I.silk_border(w, d, t)

    # 2 mounting holes at the antenna end (clear of header + antenna).
    for sx in (-1, 1):
        _screw_hole(sx * 5.35, -10.7, t, r=0.85, ring_w=0.4)

    # Meandered gold PCB antenna at -Y.
    gold = I.gold("Antenna")
    ant_ys = [-11.0, -9.9, -8.8, -7.7, -6.6]
    for k, y in enumerate(ant_ys):
        K.box(f"ESP01_Ant_{k}", (7.2, 0.55, 0.12), (0, y, t + 0.06), gold, bevel=0.0)
    for k in range(4):
        side = -1 if k % 2 == 0 else 1
        y = (ant_ys[k] + ant_ys[k + 1]) / 2
        K.box(f"ESP01_AntLink_{k}", (0.55, 1.1, 0.12), (side * 3.325, y, t + 0.06),
              gold, bevel=0.0)

    # ESP8266EX QFN + flash SOIC-8 (clear gap to chip pins and header).
    I.chip("ESP8266", 5.0, 5.0, 1.2, 0, 0.3, t, label_text="ESP8266", pins=16)
    K.box("ESP01_Flash", (4.0, 2.8, 1.0), (0, 5.5, t + 0.5),
          I.M("Chip_Flash", "#1F2228", roughness=0.5), bevel=0.25)
    pm = I.metal("Chip_Pin")
    for side in (-1, 1):
        for i in range(4):
            y = 5.5 - 0.87 + i * 0.58
            K.box(f"ESP01_FlashPin_{side}_{i}", (0.85, 0.32, 0.16),
                  (side * 2.42, y, t + 0.08), pm, bevel=0.02)
    I.label("25Q80", 0.62, 0, 5.5, t + 1.02, "#C9CCD0", extrude=0.02, name="ESP01_FlashMark")

    # 2x4 header (2.54 mm pitch) inside the board edge.
    rows = (8.6, 11.2)
    cols = (-3.81, -1.27, 1.27, 3.81)
    for r, y in enumerate(rows):
        for c, x in enumerate(cols):
            K.box(f"Header_Base_{r}_{c}", (2.25, 2.25, 2.2), (x, y, t + 1.1),
                  I.black("Header_Plastic"), bevel=0.2)
            K.box(f"Header_Pin_{r}_{c}", (0.64, 0.64, 4.2), (x, y, t + 2.2 + 2.1),
                  pm, bevel=0.08)

    # Red power LED + blue TX LED (SMD).
    _smd_led("ANIM_LED_Red", -4.7, 5.4, t, "Red", "#EF4444", size=(1.5, 1.0, 0.75))
    _smd_led("ANIM_LED_Blue", 4.7, 5.4, t, "Blue", "#3B82F6", size=(1.5, 1.0, 0.75))

    # Readable silkscreen marking in the free area between antenna and chip.
    I.label("ESP-01", 1.7, 0, -4.5, t + 0.07, "#F5F5F0", extrude=0.04,
            name="Text_ESP-01", bold=True)


# ───────────────────────────── 6. USB-TTL CH340 ─────────────────────────────


def _fix_usbttl(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 33 x 18 x 8
    t = 1.6
    K.box("PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat("#1553A0"), bevel=0.45)
    I.silk_border(w, d, t)

    # 4 small corner holes clear of the USB shell.
    for sx in (-1, 1):
        for sy in (-1, 1):
            _screw_hole(sx * 14.6, sy * 7.55, t, r=0.85, ring_w=0.4)

    # USB-A male plug at -X: hollow metal shell, white tongue, 4 gold contacts.
    shell = I.metal("USB_Shell")
    x0, x1 = -16.5, -4.5
    cx = (x0 + x1) / 2
    zc = t + 2.5  # 4.1
    top_z, bot_z = t + 5.0 - 0.275, t + 0.275
    K.box("USB_Top", (x1 - x0, 12.0, 0.55), (cx, 0, top_z), shell, bevel=0.18)
    K.box("USB_Bottom", (x1 - x0, 12.0, 0.55), (cx, 0, bot_z), shell, bevel=0.18)
    for sy in (-1, 1):
        K.box(f"USB_Side_{sy}", (x1 - x0, 0.55, 5.0), (cx, sy * 5.725, zc), shell, bevel=0.18)
    K.box("USB_Back", (0.55, 12.0, 5.0), (x1 - 0.275, 0, zc), shell, bevel=0.18)
    # latch windows on top face
    for sy in (-1, 1):
        K.box(f"USB_Latch_{sy}", (1.3, 1.3, 0.10), (-13.0, sy * 3.3, t + 5.03),
              I.dark("USB_LatchDark"), bevel=0.05)
    # dark cavity back + white insulator tongue + contacts
    K.box("USB_CavityBack", (0.12, 10.6, 3.7), (x1 - 0.62, 0, zc),
          I.dark("USB_Cavity"), bevel=0.0)
    K.box("USB_Tongue", (10.6, 9.4, 1.3), (-10.8, 0, 4.4),
          I.white("USB_Tongue"), bevel=0.2)
    for i, y in enumerate((-3.0, -1.0, 1.0, 3.0)):
        K.box(f"USB_Contact_{i}", (4.2, 1.0, 0.12), (-13.8, y, 5.12),
              I.gold("USB_Contact"), bevel=0.02)

    # CH340G chip.
    I.chip("CH340", 5.0, 5.0, 1.2, 0, 0.8, t, label_text="CH340G", pins=16)

    # 12 MHz crystal can.
    K.box("USB_Crystal", (4.6, 2.0, 1.5), (0.5, -4.4, t + 0.75),
          I.metal("USB_Crystal"), bevel=0.45)
    I.label("12.000", 0.62, 0.5, -4.4, t + 1.52, "#C9CCD0", extrude=0.02,
            name="USB_CrystalMark")

    # 5-pin header at +Y, inside the board edge.
    pin_xs = [2.6, 5.0, 7.4, 9.8, 12.2]
    y = 7.0
    pm = I.metal("Chip_Pin")
    for i, x in enumerate(pin_xs):
        K.box(f"Header_Base_{i}", (2.2, 2.2, 2.2), (x, y, t + 1.1),
              I.black("Header_Plastic"), bevel=0.2)
        K.box(f"Header_Pin_{i}", (0.64, 0.64, 4.2), (x, y, t + 2.2 + 2.1),
              pm, bevel=0.08)
    for i, pid in enumerate(["5V", "3V3", "TXD", "RXD", "GND"]):
        I.label(pid, 0.9, pin_xs[i], 4.9, t + 0.07, "#F5F5F0", extrude=0.03,
                name=f"PinLabel_{i}", bold=True)

    # Red power LED + label, away from the corner holes.
    _smd_led("ANIM_LED_Red", 8.0, -5.8, t, "Red", "#EF4444", size=(1.6, 1.0, 0.75))
    I.label("PWR", 0.8, 10.0, -5.8, t + 0.07, "#F5F5F0", extrude=0.03,
            name="Text_PWR")

    I.label("USB-TTL CH340", 1.35, 0, -7.2, t + 0.07, "#F5F5F0", extrude=0.04,
            name="Text_USB-TTL CH340", bold=True)


# ───────────────────────────── dispatch ─────────────────────────────


FIXERS = {
    "jumper-wires-dupont": _fix_jumper,
    "breadboard-830-points": _fix_breadboard,
    "robot-chassis-2wd-kit": _fix_chassis,
    "wheel-65mm-rubber": _fix_wheel,
    "esp-01-wifi": _fix_esp01,
    "usb-ttl-ch340-adapter": _fix_usbttl,
}


def apply(cfg):
    fn = FIXERS.get(cfg.get("id"))
    if fn is not None:
        fn(cfg)
        _recenter()
