"""Arduino Uno R3 — Breadbox 3D model generator (sub-agent A01, catalog id arduino-uno-r3).

Builds a high-fidelity Arduino Uno R3 with the shared blender_kit and exports
model.glb + QA renders via K.finalize(). All dimensions are in mm.
Axes: +X right, +Y back, -Y front, +Z up. Base on Z = 0, PCB centred on X/Y.

Pin-dot alignment (from packages/catalog/src/parts.ts):
  Digital D0..D13 : x = -30 + i*4.5, y = +21  (14 positions, 4.5 mm spacing)
  Analog  A0..A5  : x = -30 + i*4.5, y = -21  (6 positions)
  Power GND,GND,VIN,5V,3V3 : x = 17,20,23,26,29, y = -21
"""

import math
import os
import sys

import bpy

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")
import blender_kit as K  # noqa: E402

OUT = os.path.dirname(os.path.abspath(__file__))
MM = K.MM
PCB_T = 1.6            # PCB thickness
PCB_W = 68.6           # X
PCB_D = 53.4           # Y
PIN_TOP = 15.0         # overall height (header pin tips)
HEADER_Z_TOP = 4.3     # top of header plastic strip

# ───────────────────────────── materials ─────────────────────────────

M_PCB = M_TRACE = M_SILVER = M_BRUSHED = M_DARKMETAL = M_BLACK = None
M_IC = M_SOCKET = M_SILK = M_DARK = M_ICMARK = M_CAP = M_RES = None
M_ELEC_BASE = M_ELEC_CAN = M_LED_BODY = M_LED_GREEN = M_LED_ORANGE = M_LED_YELLOW = None
M_USB_TONGUE = None


def init_materials():
    """Create materials AFTER K.reset_scene() (which wipes bpy.data)."""
    global M_PCB, M_TRACE, M_SILVER, M_BRUSHED, M_DARKMETAL, M_BLACK, M_IC, M_SOCKET
    global M_SILK, M_DARK, M_ICMARK, M_CAP, M_RES, M_ELEC_BASE, M_ELEC_CAN
    global M_LED_BODY, M_LED_GREEN, M_LED_ORANGE, M_LED_YELLOW, M_USB_TONGUE
    M_PCB = K.mat("PCB_Teal", "#0B7C85", roughness=0.42, coat=0.25)
    M_TRACE = K.mat("PCB_Trace", "#1F99A2", roughness=0.36, coat=0.2)
    M_SILVER = K.mat("Metal_Silver", "#D2D5D9", metallic=1.0, roughness=0.26)
    M_BRUSHED = K.mat("Metal_Brushed", "#BCC0C6", metallic=1.0, roughness=0.40)
    M_DARKMETAL = K.mat("Metal_Dark", "#5A5F66", metallic=0.9, roughness=0.42)
    M_BLACK = K.mat("Plastic_Black", "#151618", roughness=0.52)
    M_IC = K.mat("IC_Epoxy", "#1B1C20", roughness=0.60)
    M_SOCKET = K.mat("Socket_Black", "#0D0E10", roughness=0.58)
    M_SILK = K.mat("Silkscreen_White", "#F4F3EC", roughness=0.65)
    M_DARK = K.mat("USB_Interior", "#050607", roughness=0.85)
    M_ICMARK = K.mat("IC_Marking", "#C9CAC6", roughness=0.55)
    M_CAP = K.mat("Cap_Tan", "#C7A26A", roughness=0.50)
    M_RES = K.mat("Resistor_Black", "#202226", roughness=0.45)
    M_ELEC_BASE = K.mat("Electrolytic_Base", "#17181A", roughness=0.50)
    M_ELEC_CAN = K.mat("Electrolytic_Can", "#D6D8DB", metallic=1.0, roughness=0.24)
    M_LED_BODY = K.mat("LED_Body", "#F1F0E6", roughness=0.30)
    M_LED_GREEN = K.mat("LED_Green", "#39E06E", roughness=0.25, emission="#2BD862", emission_strength=2.2)
    M_LED_ORANGE = K.mat("LED_Orange", "#FFA51F", roughness=0.25, emission="#FF9A14", emission_strength=2.2)
    M_LED_YELLOW = K.mat("LED_Yellow", "#FFD23A", roughness=0.25, emission="#FFC81E", emission_strength=2.2)
    M_USB_TONGUE = K.mat("USB_Tongue", "#E4E0D6", roughness=0.5)


SILK_Z = PCB_T + 0.12   # text centre height (text extrude 0.05 -> 1.67..1.77)


# ───────────────────────────── local mesh helpers (tri-budget aware) ─────────────────────────────


def _finish(obj, mat, bevel=0.0, segs=1, smooth_angle=35.0):
    if mat is not None:
        obj.data.materials.append(mat)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if bevel > 0:
        mod = obj.modifiers.new("bevel", "BEVEL")
        mod.width = bevel * MM
        mod.segments = segs
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(40)
        bpy.ops.object.modifier_apply(modifier=mod.name)
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(smooth_angle))
    except Exception:
        for p in obj.data.polygons:
            p.use_smooth = True
    return K._register(obj)


def box(name, size, loc, mat, bevel=0.2, segs=1, rot=None, smooth_angle=35.0):
    """Axis-aligned box; `size` = full (x, y, z) mm, `loc` = centre mm."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=tuple(v * MM for v in loc))
    obj = bpy.context.object
    obj.name = name
    obj.scale = tuple(v * MM for v in size)
    if rot is not None:
        obj.rotation_euler = tuple(math.radians(a) for a in rot)
    return _finish(obj, mat, bevel, segs, smooth_angle)


def cyl(name, radius, depth, loc, mat, rot=None, verts=24, bevel=0.1, segs=1, smooth_angle=35.0):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=verts,
        radius=radius * MM,
        depth=depth * MM,
        location=tuple(v * MM for v in loc),
    )
    obj = bpy.context.object
    obj.name = name
    if rot is not None:
        obj.rotation_euler = tuple(math.radians(a) for a in rot)
    return _finish(obj, mat, bevel, segs, smooth_angle)


def text(name, body, size, loc, mat, rot=None, extrude=0.05, align="CENTER", bold=False, res=2, fill="FRONT"):
    """Extruded text -> mesh. Low curve resolution (res) keeps the GLB small; FRONT fill
    leaves the hidden underside open (the text sits on PCB / IC tops)."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size * MM
    curve.align_x = align
    curve.align_y = "CENTER"
    curve.extrude = extrude * MM
    curve.resolution_u = res
    curve.fill_mode = fill
    curve.offset = (0.02 * MM) if bold else 0.0
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * MM for v in loc)
    if rot is not None:
        obj.rotation_euler = tuple(math.radians(a) for a in rot)
    if mat is not None:
        obj.data.materials.append(mat)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return K._register(obj)


def bevel_obj(obj, width_mm, segments=2, angle_deg=40.0, smooth_angle=35.0):
    """Apply a bevel modifier (mm) + angle-based smooth shading to an existing (boolean-cut) mesh."""
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    mod = obj.modifiers.new("bevel", "BEVEL")
    mod.width = width_mm * MM
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle_deg)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(smooth_angle))
    except Exception:
        for p in obj.data.polygons:
            p.use_smooth = True
    return obj


def label(body, x, y, size, bold=False, name=None, res=2, rot=None):
    return text(name or f"Silk_{body}", body, size, (x, y, SILK_Z), M_SILK, rot=rot, extrude=0.05, bold=bold, res=res)


# ───────────────────────────── PCB + traces ─────────────────────────────

MOUNT_HOLES = [(-31.5, 24.25), (31.5, 24.25), (-31.5, -24.25), (31.5, -24.25)]


def build_pcb():
    pcb = box("PCB", (PCB_W, PCB_D, PCB_T), (0, 0, PCB_T / 2), M_PCB, bevel=0.0)
    # rounded corners (R = 2.6)
    r = 2.6
    for sx in (-1, 1):
        for sy in (-1, 1):
            cutter = cyl(
                "cutter_corner",
                r,
                6.0,
                (sx * (PCB_W / 2 - r), sy * (PCB_D / 2 - r), PCB_T / 2),
                None,
                verts=40,
                bevel=0.0,
            )
            K.cut(pcb, cutter)
    # 3.2 mm mounting holes
    for hx, hy in MOUNT_HOLES:
        K.hole(pcb, hx, hy, 1.6, z_center=PCB_T / 2, depth=6.0, verts=24)
    bevel_obj(pcb, 0.16, segments=2, angle_deg=40.0, smooth_angle=35.0)
    return pcb


def trace(name, pts, width=0.36):
    segs = []
    for i in range(len(pts) - 1):
        (x1, y1), (x2, y2) = pts[i], pts[i + 1]
        if abs(x2 - x1) >= abs(y2 - y1):
            L = abs(x2 - x1) + width
            segs.append(box(f"{name}_s{i}", (L, width, 0.05), ((x1 + x2) / 2, (y1 + y2) / 2, 1.625), M_TRACE, bevel=0.0))
        else:
            L = abs(y2 - y1) + width
            segs.append(box(f"{name}_s{i}", (width, L, 0.05), ((x1 + x2) / 2, (y1 + y2) / 2, 1.625), M_TRACE, bevel=0.0))
    return K.join(name, segs)


def build_traces():
    # Routes start/end underneath components (DIP socket, ICSP base) or on a via pad,
    # so no trace dangles in open solder mask.
    routes = [
        [(0.0, 2.0), (0.0, 8.2), (25.4, 8.2)],
        [(3.5, 2.0), (3.5, 6.2), (25.4, 6.2)],
        [(7.0, 2.0), (7.0, 4.2), (25.4, 4.2)],
        [(-9.3, 2.0), (-9.3, 16.4), (1.2, 16.4)],
        [(-5.0, -10.2), (13.8, -10.2), (13.8, -7.9)],
        [(-5.0, -9.3), (15.8, -9.3), (15.8, -7.9)],
        [(29.4, 3.8), (29.4, -1.0), (26.2, -1.0)],
    ]
    objs = [trace(f"trace_{i}", pts) for i, pts in enumerate(routes)]
    # exposed via pads at the open ends
    for i, (vx, vy) in enumerate([(-5.0, -10.2), (-5.0, -9.3), (1.2, 16.4), (26.2, -1.0)]):
        objs.append(cyl(f"via_{i}", 0.36, 0.12, (vx, vy, 1.66), M_SILVER, verts=16, bevel=0.03, segs=1))
    return K.join("PCB_Traces", objs)


# ───────────────────────────── connectors ─────────────────────────────


def build_usb_b():
    # Front (taller, wider) shell block + rear (lower) shell block, 16 x 11 x 11 mm overall
    front = box("usb_front", (5.0, 11.4, 10.8), (-35.55 + 2.5, 9.5, PCB_T + 5.4), M_BRUSHED, bevel=0.5, segs=2)
    # rectangular receptacle opening cut into the -X face
    cutter = box("cutter_usb", (2.0, 8.8, 4.6), (-35.55, 9.5, 7.7), None, bevel=0.0)
    K.cut(front, cutter)
    interior = box("usb_interior", (0.3, 8.72, 4.52), (-34.63, 9.5, 7.7), M_DARK, bevel=0.0)
    tongue = box("usb_tongue", (0.9, 7.0, 1.9), (-34.95, 9.5, 7.1), M_USB_TONGUE, bevel=0.12, segs=1)

    rear = box("usb_rear", (11.1, 10.2, 8.4), (-25.05, 9.5, PCB_T + 4.2), M_BRUSHED, bevel=0.45, segs=2)
    latch_a = box("usb_latch_a", (1.2, 1.2, 0.14), (-25.2, 7.5, PCB_T + 8.4), M_DARK, bevel=0.0)
    latch_b = box("usb_latch_b", (1.2, 1.2, 0.14), (-25.2, 11.5, PCB_T + 8.4), M_DARK, bevel=0.0)
    return K.join("USB_B_Connector", [front, interior, tongue, rear, latch_a, latch_b])


def build_barrel_jack():
    body = box("jack_body", (11.0, 9.0, 11.0), (-35.55 + 5.5, -4.5, PCB_T + 5.5), M_BLACK, bevel=0.55, segs=2)
    cutter = cyl("cutter_jack", 3.3, 3.0, (-35.55, -4.5, 6.3), None, rot=(0, 90, 0), verts=32, bevel=0.0)
    K.cut(body, cutter)
    sleeve = K.ring("jack_sleeve", 3.24, 2.9, 1.3, (-34.85, -4.5, 6.3), M_DARKMETAL, rot=(0, 90, 0), verts=32)
    back = cyl("jack_back", 3.28, 0.16, (-34.14, -4.5, 6.3), M_DARK, rot=(0, 90, 0), verts=32, bevel=0.0)
    pin = cyl("jack_pin", 1.1, 1.45, (-34.825, -4.5, 6.3), M_SILVER, rot=(0, 90, 0), verts=20, bevel=0.12, segs=1)
    slot = box("jack_slot", (2.4, 0.6, 0.14), (-31.6, -4.5, PCB_T + 11.0), M_DARK, bevel=0.0)
    tab = box("jack_tab", (1.8, 1.2, 0.5), (-24.5, -4.5, PCB_T + 0.25), M_SILVER, bevel=0.08, segs=1)
    return K.join("DC_Barrel_Jack", [body, sleeve, back, pin, slot, tab])


# ───────────────────────────── headers ─────────────────────────────

DIG_XS = [-30 + i * 4.5 for i in range(14)]
ANA_XS = [-30 + i * 4.5 for i in range(6)]
PWR_XS = [17, 20, 23, 26, 29]


def build_header(name, xs, y):
    margin = 1.15
    x0, x1 = min(xs) - margin, max(xs) + margin
    housing = box(
        f"{name}_Housing",
        (x1 - x0, 2.54, HEADER_Z_TOP - PCB_T),
        ((x0 + x1) / 2, y, (PCB_T + HEADER_Z_TOP) / 2),
        M_BLACK,
        bevel=0.28,
        segs=2,
    )
    pins = []
    for i, px in enumerate(xs):
        pins.append(box(f"{name}_collar{i}", (1.05, 1.05, 0.35), (px, y, HEADER_Z_TOP + 0.175), M_SILVER, bevel=0.0))
        pin_h = PIN_TOP - HEADER_Z_TOP
        pins.append(
            box(f"{name}_pin{i}", (0.68, 0.68, pin_h), (px, y, HEADER_Z_TOP + pin_h / 2), M_SILVER, bevel=0.06, segs=1)
        )
    pins_obj = K.join(f"{name}_Pins", pins)
    return housing, pins_obj


# ───────────────────────────── top-side components ─────────────────────────────


def build_reset_button(x=-15.0, y=12.4):
    base = box("rst_base", (6.2, 6.2, 2.2), (x, y, PCB_T + 1.1), M_BLACK, bevel=0.25, segs=1)
    cover = box("rst_cover", (5.2, 5.2, 1.3), (x, y, PCB_T + 2.2 + 0.65), M_SILVER, bevel=0.3, segs=2)
    plunger = cyl("rst_plunger", 1.9, 1.7, (x, y, PCB_T + 3.5 + 0.85), M_BLACK, verts=24, bevel=0.25, segs=1)
    parts = [base, cover, plunger]
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(box("rst_tab", (0.7, 0.9, 1.6), (x + sx * 2.75, y + sy * 1.9, PCB_T + 2.7), M_SILVER, bevel=0.0))
    return K.join("Reset_Button", parts)


def build_crystal(x=-13.5, y=5.0):
    base = box("xtal_base", (11.2, 4.8, 0.35), (x, y, PCB_T + 0.175), M_BLACK, bevel=0.1, segs=1)
    can = box("xtal_can", (10.8, 4.5, 3.3), (x, y, PCB_T + 0.35 + 1.65), M_BRUSHED, bevel=0.85, segs=2)
    txt = text("xtal_text", "16.000", 1.55, (x, y, PCB_T + 0.35 + 3.3 + 0.02), M_ICMARK, extrude=0.04, res=2)
    return K.join("Crystal_16MHz", [base, can, txt])


def build_ch340(x=-15.5, y=-5.5):
    body = box("ch340_body", (6.0, 6.0, 1.3), (x, y, PCB_T + 0.65), M_IC, bevel=0.25, segs=2)
    parts = [body]
    for s in (-1, 1):
        for i in range(7):
            lx = x + (i - 3) * 0.8
            parts.append(box("ch340_leg", (0.42, 0.95, 0.34), (lx, y + s * 3.44, PCB_T + 0.18), M_SILVER, bevel=0.0))
    dot = cyl("ch340_dot", 0.28, 0.08, (x - 2.45, y - 2.5, PCB_T + 1.3 + 0.025), M_ICMARK, verts=12, bevel=0.0)
    txt = text("ch340_text", "CH340", 1.55, (x, y + 0.25, PCB_T + 1.3 + 0.025), M_ICMARK, extrude=0.04, res=2)
    parts += [dot, txt]
    return K.join("CH340_USB_UART", parts)


def build_atmega(cx=7.5, cy=-3.0):
    # ── 28-pin narrow DIP socket ──
    socket = box("dip_socket", (36.0, 10.2, 4.4), (cx, cy, PCB_T + 2.2), M_SOCKET, bevel=0.35, segs=2)
    cutter = cyl("cutter_sock", 1.55, 6.0, (cx - 18.0, cy, PCB_T + 2.2), None, verts=24, bevel=0.0)
    K.cut(socket, cutter)
    parts = [socket]
    xs = [cx + (i - 6.5) * 2.54 for i in range(14)]
    for s in (-1, 1):
        for xi in xs:
            parts.append(box("sock_contact", (1.0, 0.42, 0.12), (xi, cy + s * 4.8, PCB_T + 4.4 + 0.05), M_SILVER, bevel=0.0))
    sock_obj = K.join("DIP28_Socket", parts)

    # ── ATmega328P IC body (with end notch) ──
    body = box("atmega_body", (34.8, 7.2, 3.4), (cx, cy, PCB_T + 4.75 + 1.7), M_IC, bevel=0.3, segs=2)
    notch = cyl("cutter_notch", 1.55, 4.0, (cx - 17.55, cy, PCB_T + 7.3), None, verts=24, bevel=0.0)
    K.cut(body, notch)
    top_z = PCB_T + 4.75 + 3.4
    dot = cyl("atmega_dot", 0.45, 0.1, (cx - 15.1, cy - 2.2, top_z + 0.02), M_ICMARK, verts=16, bevel=0.0)
    t1 = text("atmega_mark1", "ATMEGA328P", 2.25, (cx, cy + 1.25, top_z + 0.025), M_ICMARK, extrude=0.05, res=3)
    t2 = text("atmega_mark2", "AU 2345", 1.55, (cx, cy - 1.6, top_z + 0.025), M_ICMARK, extrude=0.05, res=2)
    ic_obj = K.join("ATmega328P", [body, dot, t1, t2])

    # ── 28 silver gull-wing legs seated into the socket ──
    legs = []
    for s in (-1, 1):
        for xi in xs:
            legs.append(box("leg_shoulder", (0.95, 1.15, 0.42), (xi, cy + s * 4.08, PCB_T + 5.45), M_SILVER, bevel=0.0))
            legs.append(box("leg_down", (0.95, 0.42, 1.15), (xi, cy + s * 4.35, PCB_T + 4.9), M_SILVER, bevel=0.0))
    legs_obj = K.join("ATmega_Legs", legs)
    return sock_obj, ic_obj, legs_obj


def build_icsp(cx=29.3, cy=6.5):
    base = box("icsp_base", (8.1, 5.7, 2.5), (cx, cy, PCB_T + 1.25), M_BLACK, bevel=0.25, segs=2)
    pins = []
    for dx in (-2.54, 0.0, 2.54):
        for dy in (-1.27, 1.27):
            pins.append(box("icsp_pin", (0.68, 0.68, 5.6), (cx + dx, cy + dy, PCB_T + 2.5 + 2.8), M_SILVER, bevel=0.06, segs=1))
    pins_obj = K.join("ICSP_Pins", pins)
    return base, pins_obj


def build_soic8(name, x, y, txt):
    body = box(f"{name}_body", (4.9, 3.9, 1.5), (x, y, PCB_T + 0.75), M_IC, bevel=0.22, segs=2)
    parts = [body]
    for s in (-1, 1):
        for i in range(4):
            lx = x + (i - 1.5) * 1.27
            parts.append(box(f"{name}_leg", (0.45, 0.95, 0.34), (lx, y + s * 2.37, PCB_T + 0.19), M_SILVER, bevel=0.0))
    top = PCB_T + 1.5
    parts.append(cyl(f"{name}_dot", 0.28, 0.08, (x - 1.8, y - 1.2, top + 0.02), M_ICMARK, verts=12, bevel=0.0))
    parts.append(text(f"{name}_text", txt, 1.45, (x + 0.15, y + 0.15, top + 0.025), M_ICMARK, extrude=0.04, res=2))
    return K.join(name, parts)


def build_electrolytic(name, x, y, r=2.6, h=6.0):
    z0 = PCB_T
    parts = [cyl(f"{name}_base", r + 0.06, 0.75, (x, y, z0 + 0.375), M_ELEC_BASE, verts=28, bevel=0.15, segs=1)]
    can_h = h - 0.75
    parts.append(cyl(f"{name}_can", r, can_h, (x, y, z0 + 0.75 + can_h / 2), M_ELEC_CAN, verts=28, bevel=0.3, segs=2))
    top = z0 + h
    parts.append(
        box(f"{name}_stripe", (0.22, 1.5, can_h - 0.9), (x - r - 0.01, y, z0 + 0.75 + can_h / 2), M_ELEC_BASE, bevel=0.0)
    )
    parts.append(box(f"{name}_mark", (0.95, 0.45, 0.06), (x - r * 0.52, y, top + 0.01), M_ELEC_BASE, bevel=0.0))
    return K.join(name, parts)


def build_regulator(x=-28.0, y=-14.0):
    body = box("reg_body", (6.5, 3.5, 1.65), (x, y, PCB_T + 0.825), M_IC, bevel=0.25, segs=2)
    tab = box("reg_tab", (3.0, 1.7, 0.45), (x, y + 2.55, PCB_T + 0.225), M_SILVER, bevel=0.08, segs=1)
    parts = [body, tab]
    for dx in (-2.2, 0.0, 2.2):
        parts.append(box("reg_leg", (0.85, 1.2, 0.45), (x + dx, y - 2.3, PCB_T + 0.225), M_SILVER, bevel=0.0))
    parts.append(text("reg_text", "1117", 1.5, (x, y, PCB_T + 1.65 + 0.025), M_ICMARK, extrude=0.04, res=2))
    return K.join("Voltage_Regulator_1117", parts)


def build_led(name, x, y, lens_mat):
    body = box(f"{name}_body", (2.2, 1.4, 0.7), (x, y, PCB_T + 0.35), M_LED_BODY, bevel=0.15, segs=1)
    parts = [body]
    for s in (-1, 1):
        parts.append(box(f"{name}_pad", (0.45, 1.48, 0.76), (x + s * 1.05, y, PCB_T + 0.35), M_SILVER, bevel=0.0))
    body_obj = K.join(f"{name}_Body", parts)
    lens = box(f"{name}_Lens", (1.35, 1.0, 0.62), (x, y, PCB_T + 0.68), lens_mat, bevel=0.2, segs=1)
    return body_obj, lens


def build_smd(name, x, y, kind="cap", vertical=False):
    mat = M_CAP if kind == "cap" else M_RES
    zc = PCB_T + 0.275
    if vertical:
        body = box(f"{name}_b", (1.25, 1.55, 0.55), (x, y, zc), mat, bevel=0.1, segs=1)
        caps = [box(f"{name}_c", (1.3, 0.5, 0.62), (x, y + s * 0.8, zc), M_SILVER, bevel=0.0) for s in (-1, 1)]
    else:
        body = box(f"{name}_b", (1.55, 1.25, 0.55), (x, y, zc), mat, bevel=0.1, segs=1)
        caps = [box(f"{name}_c", (0.5, 1.3, 0.62), (x + s * 0.8, y, zc), M_SILVER, bevel=0.0) for s in (-1, 1)]
    return K.join(name, [body] + caps)


# ───────────────────────────── silkscreen ─────────────────────────────

DIG_LABELS = ["0", "1", "2", "~3", "4", "~5", "~6", "7", "8", "~9", "~10", "~11", "12", "13"]
PWR_LABELS = ["GND", "GND", "VIN", "5V", "3V3"]   # 3.0 mm pitch -> printed vertically (rot 90 deg)


def build_silkscreen():
    objs = []
    for i, lab in enumerate(DIG_LABELS):
        objs.append(label(lab, DIG_XS[i], 18.15, 2.0, res=2))
    for i in range(6):
        objs.append(label(f"A{i}", ANA_XS[i], -18.15, 2.0, res=2))
    for i, lab in enumerate(PWR_LABELS):
        objs.append(label(lab, PWR_XS[i], -17.7, 1.5, res=2, rot=(0, 0, 90)))
    objs.append(label("DIGITAL (PWM~)", 12.0, 14.95, 2.2, name="silk_digital_group", res=2))
    objs.append(label("ANALOG IN", -0.3, -21.0, 2.0, name="silk_analog_group", res=2))
    objs.append(label("POWER", 11.2, -21.0, 2.0, name="silk_power_group", res=2))
    objs.append(label("UNO R3", 11.5, 11.0, 5.6, bold=True, name="silk_uno_r3", res=3))
    objs.append(label("ICSP", 29.3, 11.0, 1.9, res=2))
    objs.append(label("RESET", -15.0, 8.2, 1.65, res=2))
    objs.append(label("ON", -7.2, 13.0, 1.5, res=2))
    objs.append(label("L", -3.6, 13.0, 1.5, res=2))
    objs.append(label("TX", -21.6, -0.6, 1.3, res=2))
    objs.append(label("RX", -18.2, -0.6, 1.3, res=2))
    objs.append(label("7-12V", -30.0, -10.7, 1.6, res=2))
    return K.join("Silkscreen_Labels", objs)


def strip_uvs():
    """No textures are used; dropping primitive UV layers keeps the GLB compact."""
    for o in K._model_collection().objects:
        if o.type == "MESH":
            while o.data.uv_layers:
                o.data.uv_layers.remove(o.data.uv_layers[0])


# ───────────────────────────── main ─────────────────────────────


def main():
    K.reset_scene()
    init_materials()

    build_pcb()
    build_traces()

    # headers (aligned to catalog pin dots)
    build_header("Header_Digital", DIG_XS, 21.0)
    build_header("Header_Analog", ANA_XS, -21.0)
    build_header("Header_Power", PWR_XS, -21.0)

    # left-edge connectors
    build_usb_b()
    build_barrel_jack()

    # core ICs
    build_reset_button()
    build_crystal()
    build_ch340()
    build_atmega()
    build_icsp()
    build_soic8("OpAmp_LM358", 2.5, -13.3, "LM358")
    build_regulator()
    build_electrolytic("Cap_C1", -20.3, -14.3)
    build_electrolytic("Cap_C2", -13.6, -14.5)

    # LEDs
    build_led("LED_ON", -7.2, 14.9, M_LED_GREEN)
    build_led("LED_L", -3.6, 14.9, M_LED_ORANGE)
    build_led("LED_TX", -21.6, 1.2, M_LED_YELLOW)
    build_led("LED_RX", -18.2, 1.2, M_LED_YELLOW)

    # SMD passives
    smd_specs = [
        ("SMD_C_Load1", -5.9, 4.3, "cap", True),
        ("SMD_C_Load2", -5.9, 7.5, "cap", True),
        ("SMD_C_1", -2.6, -13.0, "cap", False),
        ("SMD_C_2", 7.2, -11.4, "cap", False),
        ("SMD_C_3", 10.2, -11.4, "cap", False),
        ("SMD_C_4", 13.2, -14.8, "cap", False),
        ("SMD_C_5", 28.2, -3.2, "cap", False),
        ("SMD_C_6", 30.9, -10.4, "cap", False),
        ("SMD_C_7", 27.6, 0.9, "cap", False),
        ("SMD_R_1", 7.2, -14.8, "res", False),
        ("SMD_R_2", 10.2, -14.8, "res", False),
        ("SMD_R_3", 30.9, -3.2, "res", False),
        ("SMD_R_4", 28.2, -10.4, "res", False),
        ("SMD_R_5", 31.2, 0.9, "res", False),
        ("SMD_R_6", -22.0, -5.0, "res", True),
        ("SMD_C_8", -22.0, -10.4, "cap", True),
    ]
    for name, x, y, kind, vert in smd_specs:
        build_smd(name, x, y, kind, vert)

    build_silkscreen()
    strip_uvs()

    # debug: pre-export bounds
    objs = [o for o in K._model_collection().objects if o.type == "MESH"]
    bmin, bmax = K._scene_bbox(objs)
    print("PRE_BBOX_MM", [round((bmax[i] - bmin[i]) * 10, 2) for i in range(3)],
          "min", [round(v * 10, 2) for v in bmin], "max", [round(v * 10, 2) for v in bmax], flush=True)

    K.finalize("arduino-uno-r3", OUT, expected_bbox_mm=[68.6, 53.4, 15], tolerance_mm=2.0)


if __name__ == "__main__":
    main()
