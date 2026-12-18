"""Breadbox 3D model — 5 V single-channel relay module with optocoupler.

Classic blue 50 x 26 mm relay board:
  * blue PCB with 4 corner mounting holes
  * Songle SRD-05VDC-SL-C sugar-cube relay (blue, white label + side print)
  * 3-pin blue screw terminal on +X edge (NO / COM / NC at y = +6 / 0 / -6)
  * 3-pin male control header on +Y edge (VCC / GND / IN at x = -18 / -12 / -6)
  * DIP-4 optocoupler, SOT-23 transistor, axial flyback diode, SMD resistors,
    red power LED, green indicator LED, electrolytic cap, 2-pin jumper w/ shunt
  * white silkscreen: 5V RELAY, 1 Channel, High/Low Level Trigger, pin labels

Optimised build (GLB budget <= 900 KB):
  * single-segment bevels, low-poly cylinders / spheres, 16-vert boolean cutters
  * text is converted to FLAT single-sided decal meshes (no extrusion) at low
    curve resolution (hero relay label res 2-3, tiny markings res 1)
  * all objects are merged by material (one mesh per material) and UV layers
    are stripped before export.

Run:  blender -b --python assets/models3d/relay-module-5v/generate.py
"""

import math
import os
import sys

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")

import bpy
import bmesh
import blender_kit as K

OUT = "/home/sumanth/breadbox/assets/models3d/relay-module-5v"

K.reset_scene()

# ────────────────────────────── materials ──────────────────────────────
M_PCB = K.mat("PCB_Blue", "#16469B", roughness=0.42, coat=0.25)
M_RELAY = K.mat("Relay_Blue", "#1E63C8", roughness=0.30, coat=0.35)
M_RELAY_DARK = K.mat("Relay_Blue_Dark", "#154A9E", roughness=0.38, coat=0.2)
M_LABEL = K.mat("Relay_Label_White", "#F1F0E8", roughness=0.55)
M_INK = K.mat("Relay_Label_Ink", "#0B2A66", roughness=0.5)
M_SILK = K.mat("Silkscreen_White", "#F3F3EC", roughness=0.62)
M_TERM = K.mat("Terminal_Blue", "#184FAE", roughness=0.36, coat=0.3)
M_SILVER = K.mat("Metal_Silver", "#C9CDD3", metallic=1.0, roughness=0.26)
M_STEEL = K.mat("Metal_Steel_Dark", "#4A4D53", metallic=0.85, roughness=0.4)
M_COPPER = K.mat("Metal_Pad_Gold", "#C99445", metallic=0.9, roughness=0.32)
M_BLACK = K.mat("Plastic_Black", "#141518", roughness=0.45)
M_IC = K.mat("IC_Black", "#1B1C20", roughness=0.48)
M_RES = K.mat("Resistor_Black", "#131417", roughness=0.38)
M_MARK = K.mat("IC_Marking_Grey", "#C9C9C4", roughness=0.6)
M_DIODE = K.mat("Diode_Black", "#1A1B1F", roughness=0.32)
M_LED_R = K.mat("LED_Red", "#E2261C", roughness=0.18, emission="#FF2D1E", emission_strength=1.4, coat=0.5)
M_LED_G = K.mat("LED_Green", "#1FC45A", roughness=0.18, emission="#22E868", emission_strength=1.2, coat=0.5)
M_CAP = K.mat("Capacitor_Sleeve", "#1A2536", roughness=0.3)
M_JUMPER = K.mat("Jumper_Blue", "#1C5BC2", roughness=0.36, coat=0.3)


# ────────────────────────────── lightweight helpers ──────────────────────────────
def _finish(obj, material, bevel, rot, smooth_angle=35.0, segs=1):
    """Apply transform, single-segment bevel, smooth-by-angle, register."""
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
        mod.width = bevel * K.MM
        mod.segments = segs
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(40)
        K._apply_modifier(obj, mod)
    K._shade_smooth_by_angle(obj, smooth_angle)
    return K._register(obj)


def box(name, size, loc, material=None, bevel=0.2, rot=None, segs=1):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=tuple(v * K.MM for v in loc))
    obj = bpy.context.object
    obj.name = name
    obj.scale = tuple(v * K.MM for v in size)
    return _finish(obj, material, bevel, rot, 35.0, segs)


def cyl(name, radius, depth, loc, material=None, rot=None, verts=16, bevel=0.0, smooth_angle=40.0, segs=1):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=verts,
        radius=radius * K.MM,
        depth=depth * K.MM,
        location=tuple(v * K.MM for v in loc),
    )
    obj = bpy.context.object
    obj.name = name
    return _finish(obj, material, bevel, rot, smooth_angle, segs)


def sphere(name, radius, loc, material=None, scale=(1, 1, 1), segments=16, rings=8):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=segments,
        ring_count=rings,
        radius=radius * K.MM,
        location=tuple(v * K.MM for v in loc),
    )
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    return _finish(obj, material, 0.0, None, 60.0)


def rounded_prism(name, sx, sy, sz, radius, loc, material, bevel=0.0, corner_segs=5, smooth_angle=35.0):
    """Rounded-rectangle prism (XY profile, extruded along Z)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hx, hy = sx / 2 * K.MM, sy / 2 * K.MM
    r = radius * K.MM
    pts = []
    corners = [
        (hx - r, hy - r, 0),
        (-hx + r, hy - r, 90),
        (-hx + r, -hy + r, 180),
        (hx - r, -hy + r, 270),
    ]
    for cx, cy, a0 in corners:
        for i in range(corner_segs + 1):
            a = math.radians(a0 + 90.0 * i / corner_segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    z0, z1 = -sz / 2 * K.MM, sz / 2 * K.MM
    bot = [bm.verts.new((x, y, z0)) for x, y in pts]
    top = [bm.verts.new((x, y, z1)) for x, y in pts]
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * K.MM for v in loc)
    return _finish(obj, material, bevel, None, smooth_angle)


def cut_cyl(target, radius, depth, loc, rot=None, verts=16):
    c = cyl("cutter", radius, depth, loc, None, rot=rot, verts=verts, bevel=0.0)
    K.cut(target, c)


def cut_box(target, size, loc, rot=None):
    c = box("cutter", size, loc, None, bevel=0.0, rot=rot)
    K.cut(target, c)


_TEXT_LOG = []

# Clean sans fonts (converted to mesh on export, so the GLB stays self-contained).
FONT_REG = bpy.data.fonts.load("/usr/share/fonts/noto/NotoSans-Regular.ttf")
FONT_BOLD = bpy.data.fonts.load("/usr/share/fonts/noto/NotoSans-Bold.ttf")


def add_text(name, body, size, loc, material=M_SILK, rot=None, bold=False, res=2):
    """Flat (zero-extrude) single-sided text decal at low curve resolution."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.font = FONT_BOLD if bold else FONT_REG
    curve.size = size * K.MM
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = 0.0
    curve.resolution_u = res
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * K.MM for v in loc)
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
    K._register(obj)
    w, h = obj.dimensions.x * 10.0, obj.dimensions.y * 10.0
    _TEXT_LOG.append((name, body, round(w, 2), round(h, 2)))
    return obj


def smd_resistor(name, cx, cy, mark, rot_z=0.0, L=2.1, W=1.25, H=0.55):
    a = math.radians(rot_z)
    box(f"{name}_Body", (L, W, H), (cx, cy, 1.6 + H / 2), M_RES, bevel=0.10, rot=(0, 0, rot_z))
    for s in (-1, 1):
        ox = s * (L / 2 - 0.19)
        dx, dy = ox * math.cos(a), ox * math.sin(a)
        box(
            f"{name}_Cap{s}",
            (0.42, W + 0.03, H + 0.05),
            (cx + dx, cy + dy, 1.6 + (H + 0.05) / 2),
            M_SILVER,
            bevel=0.0,
            rot=(0, 0, rot_z),
        )
    add_text(f"{name}_Mark", mark, 0.72, (cx, cy, 1.6 + H + 0.08), M_MARK, rot=(0, 0, rot_z), res=2)


# ────────────────────────────── PCB ──────────────────────────────
PCB_T = 1.6
PCB_Z = PCB_T / 2
DECAL = 0.08  # lift of flat text decals above their surface (mm)
pcb = rounded_prism("PCB", 50.0, 26.0, PCB_T, 2.5, (0.0, 0.0, PCB_Z), M_PCB, bevel=0.12, corner_segs=8)

HOLE_XY = [(-22.8, -10.9), (22.8, -10.9), (-22.8, 10.9), (22.8, 10.9)]
for hx, hy in HOLE_XY:
    K.hole(pcb, hx, hy, 1.25, z_center=PCB_Z, depth=20.0, verts=16)
K._shade_smooth_by_angle(pcb, 35.0)

for i, (hx, hy) in enumerate(HOLE_XY):
    K.ring(f"MountRing_{i}", 1.78, 1.25, 0.10, (hx, hy, 1.63), M_COPPER, verts=16, bevel=0.0)

# ────────────────────────────── relay SRD-05VDC-SL-C ──────────────────────────────
RX, RY = -7.6, -0.8

# base flange
rounded_prism("Relay_Flange", 19.2, 15.5, 3.4, 0.9, (RX, RY, 1.6 + 1.7), M_RELAY, bevel=0.28, corner_segs=6)
# main body
box("Relay_Body", (18.5, 14.8, 12.3), (RX, RY, 4.8 + 6.15), M_RELAY, bevel=0.55, segs=2)
# raised top cap
rounded_prism("Relay_Top", 16.8, 13.2, 0.60, 1.4, (RX, RY, 17.35), M_RELAY, bevel=0.16, corner_segs=6)
# side latch tabs
for s in (-1, 1):
    box(f"Relay_Latch_{s}", (0.7, 6.5, 1.5), (RX + s * 9.4, RY, 15.6), M_RELAY_DARK, bevel=0.14)
# white label plate + print
LABEL_TOP = 17.77
rounded_prism("Relay_Label", 15.6, 9.4, 0.14, 0.35, (RX, RY, 17.70), M_LABEL, bevel=0.03, corner_segs=3)
TZ = LABEL_TOP + DECAL
add_text("Lbl_SONGLE", "SONGLE", 2.9, (RX, RY + 2.75, TZ), M_INK, bold=True, res=3)
add_text("Lbl_Model", "SRD-05VDC-SL-C", 1.55, (RX, RY + 0.55, TZ), M_INK, res=3)
add_text("Lbl_Contact", "10A 250VAC", 1.55, (RX, RY - 1.15, TZ), M_INK, res=3)
add_text("Lbl_Coil", "5VDC", 1.9, (RX, RY - 2.95, TZ), M_INK, bold=True, res=3)

# side print on the front face of the relay (flat decal facing -Y)
RELAY_FRONT = RY - 7.4
SIDE_Y = RELAY_FRONT - DECAL
add_text("Side_SONGLE", "SONGLE", 2.6, (RX, SIDE_Y, 13.8), M_LABEL, rot=(90, 0, 0), bold=True, res=3)
add_text("Side_Model", "SRD-05VDC-SL-C", 1.45, (RX, SIDE_Y, 12.0), M_LABEL, rot=(90, 0, 0), res=3)
add_text("Side_Rating", "10A 250VAC  5VDC", 1.25, (RX, SIDE_Y, 10.5), M_LABEL, rot=(90, 0, 0), res=3)

# 5 bottom pins peeking out from under the flange + solder pads
RELAY_PINS = [
    (RX - 9.6 - 0.15, RY - 2.6),
    (RX - 9.6 - 0.15, RY + 2.6),
    (RX + 9.6 + 0.2, RY - 5.2),
    (RX + 9.6 + 0.2, RY),
    (RX + 9.6 + 0.2, RY + 5.2),
]
for i, (px, py) in enumerate(RELAY_PINS):
    box(f"Relay_Pin_{i}", (0.8, 0.42, 0.95), (px, py, 2.1), M_SILVER, bevel=0.06)
    box(f"Relay_Pad_{i}", (1.5, 1.5, 0.10), (px, py, 1.64), M_SILVER, bevel=0.0)

# ────────────────────────────── 3-pin screw terminal (+X edge) ──────────────────────────────
TX, TY = 19.5, 0.0
TW, TD, TH = 10.0, 18.0, 10.5
Z_TOP = 1.6 + TH  # 12.1
TERM_PINS = [6.0, 0.0, -6.0]
term = box("Terminal_Body", (TW, TD, TH), (TX, TY, 1.6 + TH / 2), M_TERM, bevel=0.55, segs=2)

# separator grooves on top
for gy in (-3.0, 3.0):
    cut_box(term, (TW + 1.0, 0.55, 0.9), (TX, gy, Z_TOP))
# screw wells
for py in TERM_PINS:
    cut_cyl(term, 2.2, 2.6, (TX, py, Z_TOP), verts=20)
# wire entry holes (+X outer face and -X inner face)
for py in TERM_PINS:
    cut_cyl(term, 1.62, 5.0, (TX + TW / 2 - 1.5, py, 7.0), rot=(0, 90, 0), verts=16)
    cut_cyl(term, 1.62, 4.0, (TX - TW / 2 + 1.6, py, 7.0), rot=(0, 90, 0), verts=16)
# vertical separator grooves on both X faces
for gy in (-3.0, 3.0):
    for s in (-1, 1):
        cut_box(term, (0.9, 0.55, TH + 0.6), (TX + s * TW / 2, gy, 1.6 + TH / 2))
K._shade_smooth_by_angle(term, 35.0)

WELL_FLOOR = Z_TOP - 1.3  # 10.8
for py in TERM_PINS:
    # silver screw head inside the well
    cyl(f"Screw_{py}", 1.72, 1.0, (TX, py, WELL_FLOOR + 0.5), M_SILVER, verts=24, bevel=0.10)
    sz = WELL_FLOOR + 1.0 + 0.03
    box(f"ScrewSlotA_{py}", (2.9, 0.34, 0.10), (TX, py, sz), M_STEEL, bevel=0.0)
    box(f"ScrewSlotB_{py}", (0.34, 2.9, 0.10), (TX, py, sz + 0.012), M_STEEL, bevel=0.0)
    # wire hole interiors + clamp plates
    cyl(f"WireBack_P_{py}", 1.58, 0.3, (TX + TW / 2 - 4.0 + 0.15, py, 7.0), M_STEEL, rot=(0, 90, 0), verts=16, bevel=0.0)
    box(f"WireClamp_P_{py}", (0.5, 1.9, 0.85), (TX + TW / 2 - 3.25, py, 6.55), M_SILVER, bevel=0.0)
    cyl(f"WireBack_N_{py}", 1.58, 0.3, (TX - TW / 2 + 3.6 - 0.15, py, 7.0), M_STEEL, rot=(0, 90, 0), verts=16, bevel=0.0)
    box(f"WireClamp_N_{py}", (0.5, 1.9, 0.85), (TX - TW / 2 + 2.85, py, 6.55), M_SILVER, bevel=0.0)

# ────────────────────────────── 3-pin male control header (+Y edge) ──────────────────────────────
HDR_Y = 11.0
hdr = box("Header_Base", (16.0, 2.6, 2.6), (-12.0, HDR_Y, 1.6 + 1.3), M_BLACK, bevel=0.20)
for gx in (-15.0, -9.0):
    cut_box(hdr, (0.55, 2.9, 0.8), (gx, HDR_Y, 1.6 + 2.6))
K._shade_smooth_by_angle(hdr, 35.0)
for i, px in enumerate((-18.0, -12.0, -6.0)):
    box(f"Header_Pin_{i}", (0.66, 0.66, 6.2), (px, HDR_Y, 4.2 + 3.1), M_SILVER, bevel=0.08)

# ────────────────────────────── support components (x 2.3 .. 14.4) ──────────────────────────────
# electrolytic capacitor
CX, CY = 4.7, 3.2
cyl("Cap_Base", 2.25, 0.30, (CX, CY, 1.75), M_BLACK, verts=24, bevel=0.06)
cyl("Cap_Sleeve", 2.15, 4.4, (CX, CY, 1.9 + 2.2), M_CAP, verts=24, bevel=0.10)
cyl("Cap_Top", 1.95, 0.22, (CX, CY, 6.30), M_SILVER, verts=24, bevel=0.06)
box("Cap_Vent1", (3.0, 0.26, 0.06), (CX, CY, 6.43), M_STEEL, bevel=0.0, rot=(0, 0, 45))
box("Cap_Vent2", (3.0, 0.26, 0.06), (CX, CY, 6.43), M_STEEL, bevel=0.0, rot=(0, 0, -45))
box("Cap_Stripe", (0.14, 1.3, 2.8), (CX - 1.96, CY - 0.95, 4.2), M_MARK, bevel=0.0)

# axial flyback diode D1 (along X)
DX, DY, DZ = 5.6, -1.0, 2.95
cyl("Diode_Body", 1.0, 4.0, (DX, DY, DZ), M_DIODE, rot=(0, 90, 0), verts=14, bevel=0.12)
cyl("Diode_Band", 1.035, 0.55, (DX + 1.55, DY, DZ), M_SILVER, rot=(0, 90, 0), verts=14, bevel=0.0)
for s in (-1, 1):
    x_lead_end = DX + s * 2.7
    cyl(f"Diode_LeadH_{s}", 0.26, 0.75, (DX + s * 2.35, DY, DZ), M_SILVER, rot=(0, 90, 0), verts=8, bevel=0.0)
    cyl(f"Diode_LeadV_{s}", 0.26, DZ - 1.6 + 0.1, (x_lead_end, DY, (DZ + 1.6) / 2), M_SILVER, verts=8, bevel=0.0)
    box(f"Diode_Pad_{s}", (1.3, 1.3, 0.10), (x_lead_end, DY, 1.64), M_SILVER, bevel=0.0)

# DIP-4 optocoupler U1
OX, OY = 6.6, -6.5
OPTO_TOP = 1.9 + 3.3
box("Opto_Body", (4.4, 6.2, 3.3), (OX, OY, 1.9 + 1.65), M_IC, bevel=0.25)
for sx in (-1, 1):
    for sy in (-1, 1):
        box(
            f"Opto_Leg_{sx}_{sy}",
            (1.1, 0.5, 1.0),
            (OX + sx * 2.5, OY + sy * 1.27, 2.1),
            M_SILVER,
            bevel=0.0,
        )
cyl("Opto_Dot", 0.34, 0.08, (OX - 1.45, OY - 2.25, OPTO_TOP + 0.04), M_MARK, verts=10, bevel=0.0)
add_text("Opto_Mark", "817", 0.85, (OX + 0.55, OY + 0.1, OPTO_TOP + DECAL), M_MARK, res=2)

# SOT-23 transistor Q1
QX, QY = 11.3, 3.2
TR_TOP = 2.0 + 1.0
box("Transistor_Body", (2.9, 1.3, 1.0), (QX, QY, 2.0 + 0.5), M_IC, bevel=0.16)
for lx in (QX - 0.95, QX + 0.95):
    box(f"Transistor_LegL_{lx}", (0.45, 0.85, 0.45), (lx, QY - 0.65 - 0.4, 2.05), M_SILVER, bevel=0.0)
box("Transistor_LegR", (0.45, 0.85, 0.45), (QX, QY + 0.65 + 0.4, 2.05), M_SILVER, bevel=0.0)
add_text("Transistor_Mark", "J3Y", 0.72, (QX, QY, TR_TOP + DECAL), M_MARK, res=2)

# SMD resistors
smd_resistor("R1", 11.2, -1.2, "102")
smd_resistor("R2", 11.2, -3.1, "472")
smd_resistor("R3", 11.2, -5.0, "103")
smd_resistor("R4", 11.2, -6.9, "221")
smd_resistor("R5", 11.3, 6.0, "331")


# LEDs (red power, green indicator)
def led(name, cx, cy, material):
    cyl(f"{name}_Flange", 2.30, 0.55, (cx, cy, 1.6 + 0.275), material, verts=24, bevel=0.10)
    cyl(f"{name}_Body", 2.05, 3.0, (cx, cy, 2.15 + 1.5), material, verts=24, bevel=0.0)
    sphere(f"{name}_Dome", 2.05, (cx, cy, 5.15), material, scale=(1, 1, 0.62), segments=24, rings=10)


led("LED_Red", 4.1, 10.5, M_LED_R)
led("LED_Green", 9.0, 10.5, M_LED_G)

# 2-pin jumper with black shunt
JX, JY = 12.8, 9.95
box("Jumper_Base", (2.7, 5.4, 2.2), (JX, JY, 1.6 + 1.1), M_JUMPER, bevel=0.20)
for i, py in enumerate((JY - 1.25, JY + 1.25)):
    # pins end inside the shunt so they do not poke through its top
    box(f"Jumper_Pin_{i}", (0.66, 0.66, 3.1), (JX, py, 3.8 + 1.55), M_SILVER, bevel=0.0)
box("Jumper_Shunt", (2.5, 4.6, 3.6), (JX, JY, 3.8 + 1.8), M_BLACK, bevel=0.22, segs=2)

# ────────────────────────────── silkscreen (flat decals on PCB top) ──────────────────────────────
SZ = PCB_T + DECAL
add_text("Silk_5V_RELAY", "5V RELAY", 2.6, (-13.2, -9.55, SZ), M_SILK, bold=True, res=2)
add_text("Silk_1Channel", "1 Channel", 1.85, (-1.9, -9.55, SZ), M_SILK, res=2)
add_text("Silk_Trigger", "High/Low Level Trigger", 1.25, (-12.6, -11.9, SZ), M_SILK, res=2)

add_text("Silk_VCC", "VCC", 1.7, (-18.0, 8.45, SZ), M_SILK, bold=True, res=2)
add_text("Silk_GND", "GND", 1.7, (-12.0, 8.45, SZ), M_SILK, bold=True, res=2)
add_text("Silk_IN", "IN", 1.7, (-6.0, 8.45, SZ), M_SILK, bold=True, res=2)

add_text("Silk_NO", "NO", 1.5, (13.35, 5.85, SZ), M_SILK, rot=(0, 0, 90), bold=True, res=2)
add_text("Silk_COM", "COM", 1.5, (13.35, 0.0, SZ), M_SILK, rot=(0, 0, 90), bold=True, res=2)
add_text("Silk_NC", "NC", 1.5, (13.35, -5.85, SZ), M_SILK, rot=(0, 0, 90), bold=True, res=2)

add_text("Silk_PWR", "PWR", 1.1, (4.1, 7.55, SZ), M_SILK, res=2)
add_text("Silk_LED", "LED", 1.1, (9.0, 7.55, SZ), M_SILK, res=2)


# ────────────────────────────── merge by material + strip UVs ──────────────────────────────
def merge_by_material():
    col = K._model_collection()
    groups = {}
    for o in list(col.objects):
        if o.type != "MESH":
            continue
        mname = o.data.materials[0].name if o.data.materials else "Unassigned"
        groups.setdefault(mname, []).append(o)
    merged = []
    for mname, objs in sorted(groups.items()):
        if len(objs) == 1:
            obj = objs[0]
        else:
            obj = K.join(f"{mname}_mesh", objs)
        merged.append(obj)
    return merged


merged_objs = merge_by_material()
for o in merged_objs:
    me = o.data
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    for ca in list(me.color_attributes):
        me.color_attributes.remove(ca)

# ────────────────────────────── diagnostics + finalize ──────────────────────────────
for name, body, w, h in _TEXT_LOG:
    print(f"TEXTWIDTH {name} '{body}' w={w}mm h={h}mm")

total_tris = 0
for o in merged_objs:
    o.data.calc_loop_triangles()
    tris = len(o.data.loop_triangles)
    total_tris += tris
    print(f"MERGED {o.name}: tris={tris} verts={len(o.data.vertices)}")
print(f"MERGED_TOTAL objects={len(merged_objs)} tris={total_tris}")

stats = K.finalize("relay-module-5v", OUT, expected_bbox_mm=[50, 26, 19], tolerance_mm=2.0)
