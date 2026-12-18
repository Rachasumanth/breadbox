#!/usr/bin/env python3
"""Breadbox 3D model generator — ESP32 DevKit V1 (30-pin, ESP32-WROOM-32).

Reference: DOIT ESP32 DevKit V1 30-pin clone board.
  * 55 x 28 mm black PCB, rounded corners, USB end at -X, antenna end at +X.
  * ESP32-WROOM-32 module (18.2 x 25.5 mm footprint): silver RF shield
    18.2 x 17.4 x 3.0 mm + 6.8 mm dark PCB meander-antenna tail, castellated
    edge pads on three sides, etched "ESP32-WROOM-32" marking.
  * Micro-USB B at the -X short edge (slight overhang), CP2102 QFN-28, two
    SOT-23 auto-reset transistors, AMS1117-3.3 SOT-223, two electrolytic caps,
    EN/BOOT tact switches, red/blue LEDs, SMD passives, white silkscreen.
  * 2 x 15 male headers, 2.54 mm pitch, rows at y = +/-12.7 mm (25.4 mm
    spacing), span x = -17.78 .. +17.78 mm, pin tips at z = 13.0 mm.

Axes: +X right, +Y back, -Y front, +Z up; base Z=0; bbox centred X/Y.
All helper dimensions are millimetres (1 Blender unit = 10 mm via blender_kit).
"""

import math
import os
import sys

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")

import bpy
import bmesh
import blender_kit as K

OUT = os.path.dirname(os.path.abspath(__file__))
PART_ID = "esp32-devkit-v1"

K.reset_scene()

# ───────────────────────────── materials ─────────────────────────────

PCB_BLACK = K.mat("PCB_Black", "#101216", roughness=0.42, coat=0.12)
PCB_MODULE = K.mat("PCB_Module", "#0A0C10", roughness=0.50)
PCB_TRACE = K.mat("PCB_Trace", "#1F2D30", roughness=0.38, metallic=0.35)
SHIELD = K.mat("Metal_Shield", "#C6C8CB", metallic=1.0, roughness=0.30)
SHIELD_INSET = K.mat("Metal_ShieldInset", "#B2B5BA", metallic=1.0, roughness=0.44)
ETCH = K.mat("Shield_Etching", "#474C54", metallic=0.6, roughness=0.55)
USB_METAL = K.mat("Metal_USB", "#BEC1C5", metallic=1.0, roughness=0.24)
USB_DARK = K.mat("USB_Cavity", "#111214", roughness=0.65)
USB_TONGUE = K.mat("USB_Tongue", "#D6D2C6", roughness=0.50)
PIN_GOLD = K.mat("Metal_PinGold", "#D6B15C", metallic=1.0, roughness=0.28)
PIN_SILVER = K.mat("Metal_PinSilver", "#C8CBCF", metallic=1.0, roughness=0.30)
PLASTIC = K.mat("Plastic_Black", "#141518", roughness=0.55)
PLASTIC_HDR = K.mat("Plastic_Header", "#0D0E10", roughness=0.50)
IC = K.mat("Plastic_IC", "#18191C", roughness=0.38)
IC_MARK = K.mat("IC_Marking", "#9B9DA1", roughness=0.50, metallic=0.20)
CAP_CAN = K.mat("Metal_CapCan", "#C3C6CA", metallic=1.0, roughness=0.27)
CAP_BASE = K.mat("Plastic_CapBase", "#1B1B1E", roughness=0.50)
SILK = K.mat("Silkscreen_White", "#F1F0EA", roughness=0.60)
LED_RED = K.mat("LED_Red", "#D9201F", roughness=0.25, emission="#FF2A22", emission_strength=1.0)
LED_BLUE = K.mat("LED_Blue", "#1F55E0", roughness=0.25, emission="#2E6BFF", emission_strength=1.0)
ANT_COPPER = K.mat("Antenna_Copper", "#A07C3E", metallic=0.9, roughness=0.35)
SMD_RES = K.mat("SMD_ResistorBody", "#1E1B19", roughness=0.50)
SMD_CAP = K.mat("SMD_CeramicBody", "#7D6A4E", roughness=0.50)
BUTTON_CAP = K.mat("Metal_ButtonCap", "#B9BCC0", metallic=1.0, roughness=0.30)

# ───────────────────────────── local helpers ─────────────────────────────


def rounded_prism(name, sx, sy, sz, loc, radius, material, corner_segments=6, bevel=0.0):
    """Extruded rounded rectangle (XY) with full size sx x sy x sz, centred at loc."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hx, hy, r = sx / 2 * K.MM, sy / 2 * K.MM, radius * K.MM
    pts = []
    for cx, cy, a0 in (
        (hx - r, hy - r, 0),
        (-hx + r, hy - r, 90),
        (-hx + r, -hy + r, 180),
        (hx - r, -hy + r, 270),
    ):
        for i in range(corner_segments + 1):
            a = math.radians(a0 + 90.0 * i / corner_segments)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    hz = sz / 2 * K.MM
    bottom = [bm.verts.new((x, y, -hz)) for x, y in pts]
    top = [bm.verts.new((x, y, hz)) for x, y in pts]
    n = len(pts)
    bm.faces.new(list(reversed(bottom)))
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bottom[i], bottom[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * K.MM for v in loc)
    return K._finish_primitive(obj, material, bevel, None, 35.0)


def tri_prism(name, pts, z0, z1, material):
    """Extruded triangle / polygon in XY between z0 and z1 (mm)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bot = [bm.verts.new((x * K.MM, y * K.MM, z0 * K.MM)) for x, y in pts]
    top = [bm.verts.new((x * K.MM, y * K.MM, z1 * K.MM)) for x, y in pts]
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return K._finish_primitive(obj, material, 0.0, None, 35.0)


def make_text(name, body, size, loc, material, rot=(0, 0, 0), res=3, bold=False):
    """Flat (zero-extrude) filled text decal, converted to mesh; front faces +Z."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size * K.MM
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = 0.0
    curve.offset = (0.02 * K.MM) if bold else 0.0
    curve.resolution_u = res
    curve.fill_mode = "FRONT"
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = tuple(v * K.MM for v in loc)
    obj.rotation_euler = tuple(math.radians(a) for a in rot)
    obj.data.materials.append(material)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return K._register(obj)


def trace(name, x0, y0, x1, y1, width=0.26, z=1.606, thick=0.014):
    """Axis-aligned PCB trace strip lying on the PCB top surface."""
    if abs(x1 - x0) >= abs(y1 - y0):
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        sx, sy = abs(x1 - x0) + width, width
    else:
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        sx, sy = width, abs(y1 - y0) + width
    return K.box(name, (sx, sy, thick), (cx, cy, z), PCB_TRACE, bevel=0.0)


def via(name, x, y):
    K.cyl(name + "_ring", 0.32, 0.03, (x, y, 1.615), PIN_GOLD, verts=12, bevel=0.0)
    K.cyl(name + "_hole", 0.14, 0.035, (x, y, 1.620), USB_DARK, verts=10, bevel=0.0)


def smd(name, x, y, rot=0, kind="res", l=1.6, w=0.8, h=0.45):
    """0603-style chip passive: dark/ceramic body with two tinned end caps."""
    body_mat = SMD_RES if kind == "res" else SMD_CAP
    zc = 1.60 + h / 2
    if rot == 0:
        K.box(name + "_body", (l * 0.54, w, h), (x, y, zc), body_mat, bevel=0.0)
        for s in (-1, 1):
            K.box(f"{name}_cap{s}", (l * 0.26, w, h * 1.02), (x + s * l * 0.37, y, zc), PIN_SILVER, bevel=0.0)
    else:
        K.box(name + "_body", (w, l * 0.54, h), (x, y, zc), body_mat, bevel=0.0)
        for s in (-1, 1):
            K.box(f"{name}_cap{s}", (w, l * 0.26, h * 1.02), (x, y + s * l * 0.37, zc), PIN_SILVER, bevel=0.0)


def led(name, x, y, material):
    K.box(name + "_base", (1.5, 0.75, 0.32), (x, y, 1.76), PLASTIC, bevel=0.05)
    K.box(name + "_lens", (1.05, 0.68, 0.38), (x, y, 2.11), material, bevel=0.12)


def electro_cap(name, x, y, r=2.0, h=4.7):
    """SMD aluminium electrolytic capacitor: plastic base, metal can, top band, side stripe."""
    zbase = 1.60
    K.cyl(name + "_base", r, 0.35, (x, y, zbase + 0.175), CAP_BASE, verts=28, bevel=0.06)
    z0 = zbase + 0.35
    can_h = h - 0.35
    K.cyl(name + "_can", r * 0.96, can_h, (x, y, z0 + can_h / 2), CAP_CAN, verts=28, bevel=0.14)
    ztop = zbase + h
    # dark polarity band across the top (from the -Y edge toward the centre)
    K.box(name + "_topband", (0.55, r * 1.25, 0.05), (x, y - r * 0.25, ztop + 0.005), CAP_BASE, bevel=0.0)
    # black polarity stripe on the -Y (front) side of the can, visible in iso/front views
    K.box(name + "_stripe", (0.70, 0.14, can_h - 0.55), (x, y - r * 0.96 - 0.02, z0 + can_h / 2), CAP_BASE, bevel=0.0)


def tact_button(name, x, y):
    """6x6-ish SMD tact switch: black body, dark cover, round silver actuator cap."""
    K.box(name + "_base", (4.0, 3.4, 1.0), (x, y, 2.10), PLASTIC, bevel=0.18)
    K.box(name + "_cover", (3.25, 2.65, 0.5), (x, y, 2.85), IC, bevel=0.12)
    K.cyl(name + "_cap", 1.05, 0.75, (x, y, 3.475), BUTTON_CAP, verts=24, bevel=0.15)
    for sx in (-2.05, 2.05):
        for sy in (-1.80, 1.80):
            K.box(f"{name}_leg{sx}_{sy}", (0.5, 0.45, 0.5), (x + sx, y + sy, 1.85), PIN_SILVER, bevel=0.0)


def sot23(name, x, y):
    K.box(name + "_body", (2.9, 1.3, 0.95), (x, y, 2.075), IC, bevel=0.10)
    for sx in (-0.95, 0.95):
        K.box(f"{name}_lead{sx}", (0.42, 0.62, 0.16), (x + sx, y - 0.82, 1.70), PIN_SILVER, bevel=0.0)
    K.box(name + "_lead_mid", (0.42, 0.62, 0.16), (x, y + 0.82, 1.70), PIN_SILVER, bevel=0.0)


# ───────────────────────────── 1. PCB ─────────────────────────────

PCB_T = 1.6
PCB_TOP = PCB_T
rounded_prism("PCB", 55.0, 28.0, PCB_T, (0.0, 0.0, PCB_T / 2), 1.8, PCB_BLACK, corner_segments=6, bevel=0.12)

# ───────────────────────────── 2. ESP32-WROOM-32 module ─────────────────────────────

MOD_X0, MOD_X1 = 1.5, 27.0          # 25.5 mm module length
MOD_HALF_W = 9.1                    # 18.2 mm module width
SH_X0, SH_X1 = 2.0, 20.2            # 18.2 mm shield length
SH_HALF_W = 8.7                     # 17.4 mm shield width
SH_Z0, SH_Z1 = 1.86, 4.86           # 3.0 mm shield height

# module substrate (dark PCB, visible in the 6.8 mm antenna tail and as a thin rim)
K.box("Module_Substrate", (MOD_X1 - MOD_X0, 2 * MOD_HALF_W, 0.30),
      ((MOD_X0 + MOD_X1) / 2, 0.0, 1.75), PCB_MODULE, bevel=0.06)

# RF shield can
K.box("WROOM_Shield", (SH_X1 - SH_X0, 2 * SH_HALF_W, SH_Z1 - SH_Z0),
      ((SH_X0 + SH_X1) / 2, 0.0, (SH_Z0 + SH_Z1) / 2), SHIELD, bevel=0.30)
# slightly darker raised top plate (stamped lid)
K.box("WROOM_ShieldPlate", (16.4, 15.6, 0.08), ((SH_X0 + SH_X1) / 2, 0.0, 4.87), SHIELD_INSET, bevel=0.03)
# shield frame edge highlight: thin dark gasket line under the shield
K.box("WROOM_ShieldGasket", (SH_X1 - SH_X0 + 0.10, 2 * SH_HALF_W + 0.10, 0.10),
      ((SH_X0 + SH_X1) / 2, 0.0, SH_Z0 + 0.05), USB_DARK, bevel=0.0)

# etched markings on the shield lid
SH_CX = (SH_X0 + SH_X1) / 2
make_text("Shield_Mark_Main", "ESP32-WROOM-32", 1.50, (SH_CX, 1.55, 4.918), ETCH, res=3, bold=True)
make_text("Shield_Mark_Sub", "Wi-Fi + BLE", 1.05, (SH_CX, -0.75, 4.918), ETCH, res=3)
make_text("Shield_Mark_Row3", "2.4GHz  3.3V", 0.82, (SH_CX, -2.45, 4.918), ETCH, res=2)
# thin etched border frame on the lid
for nm, sx, sy, cx, cy in (
    ("Frame_T", 14.6, 0.10, SH_CX, 4.05),
    ("Frame_B", 14.6, 0.10, SH_CX, -4.05),
    ("Frame_L", 0.10, 8.10, SH_CX - 7.25, 0.0),
    ("Frame_R", 0.10, 8.10, SH_CX + 7.25, 0.0),
):
    K.box("Shield_" + nm, (sx, sy, 0.02), (cx, cy, 4.915), ETCH, bevel=0.0)

# PCB meander antenna in the tail (x 20.2 .. 27.0)
ANT_Z = 1.925
ANT_W = 0.50
fingers_x = [21.05, 22.10, 23.15, 24.20, 25.25, 26.30]
for i, fx in enumerate(fingers_x):
    K.box(f"Ant_Finger{i}", (ANT_W, 16.4, 0.04), (fx, 0.0, ANT_Z), ANT_COPPER, bevel=0.0)
for i in range(len(fingers_x) - 1):
    cx = (fingers_x[i] + fingers_x[i + 1]) / 2
    cy = 8.2 if i % 2 == 0 else -8.2
    K.box(f"Ant_Link{i}", (fingers_x[i + 1] - fingers_x[i] + ANT_W, ANT_W, 0.04), (cx, cy, ANT_Z), ANT_COPPER, bevel=0.0)
# inverted-F feed line from the shield edge into the first finger + ground stub
K.box("Ant_Feed", (1.25, ANT_W, 0.04), (20.675, 0.0, ANT_Z), ANT_COPPER, bevel=0.0)
K.box("Ant_GndStub", (1.05, 0.42, 0.04), (20.675, -3.30, ANT_Z), ANT_COPPER, bevel=0.0)

# castellated edge pads on the module's left / top / bottom edges (2.54 mm pitch)
PAD_Z = 1.90 + 0.25
for i in range(7):
    px = 3.30 + 2.54 * i
    for s in (-1, 1):
        K.box(f"Castellation_TB_{i}_{s}", (0.85, 0.80, 0.50), (px, s * 9.05, PAD_Z), PIN_GOLD, bevel=0.0)
for i in range(7):
    py = -7.62 + 2.54 * i
    K.box(f"Castellation_L_{i}", (0.90, 0.85, 0.50), (1.55, py, PAD_Z), PIN_GOLD, bevel=0.0)

# ───────────────────────────── 3. Micro-USB connector (-X edge) ─────────────────────────────

USB_CX, USB_LEN = -25.50, 5.60
USB_Y_HALF = 4.00
USB_Z0, USB_Z1 = 1.61, 4.61
USB_FRONT = USB_CX - USB_LEN / 2          # -28.30
USB_REAR = USB_CX + USB_LEN / 2           # -22.70

K.box("USB_Shell", (USB_LEN, 2 * USB_Y_HALF, USB_Z1 - USB_Z0),
      (USB_CX, 0.0, (USB_Z0 + USB_Z1) / 2), USB_METAL, bevel=0.30)
# rear collar/flange at the PCB edge
K.box("USB_Collar", (0.85, 8.45, 3.02), (USB_REAR - 0.35, 0.0, (USB_Z0 + USB_Z1) / 2), USB_METAL, bevel=0.18)
# front cavity + tongue + 5 contacts
K.box("USB_Cavity", (0.08, 6.70, 2.00), (USB_FRONT - 0.02, 0.0, 3.02), USB_DARK, bevel=0.0)
K.box("USB_Tongue", (0.12, 5.30, 0.55), (USB_FRONT - 0.09, 0.0, 3.02), USB_TONGUE, bevel=0.0)
for i in range(5):
    K.box(f"USB_Contact{i}", (0.04, 0.36, 0.30), (USB_FRONT - 0.16, -1.80 + 0.90 * i, 3.02), PIN_GOLD, bevel=0.0)
# top retention-clip windows
for s in (-1, 1):
    K.box(f"USB_Clip{s}", (0.95, 0.70, 0.04), (USB_CX - 0.6, s * 2.35, USB_Z1 + 0.005), USB_DARK, bevel=0.0)
# solder legs onto PCB (front pair + rear pair)
for lx in (-26.55, -24.55, -23.10):
    for s in (-1, 1):
        K.box(f"USB_Leg_{lx}_{s}", (1.20, 0.95, 0.34), (lx, s * 4.25, 1.77), USB_METAL, bevel=0.06)

# ───────────────────────────── 4. CP2102 USB-UART bridge QFN-28 ─────────────────────────────

QFN_X, QFN_Y = -16.6, 6.2
K.box("CP2102_Body", (5.0, 5.0, 0.90), (QFN_X, QFN_Y, 2.05), IC, bevel=0.12)
for i in range(7):
    off = -1.95 + 0.65 * i
    for s in (-1, 1):
        K.box(f"CP2102_PinX{i}_{s}", (0.46, 0.22, 0.18), (QFN_X + s * 2.69, QFN_Y + off, 1.70), PIN_SILVER, bevel=0.0)
        K.box(f"CP2102_PinY{i}_{s}", (0.22, 0.46, 0.18), (QFN_X + off, QFN_Y + s * 2.69, 1.70), PIN_SILVER, bevel=0.0)
K.cyl("CP2102_Pin1Dot", 0.20, 0.04, (QFN_X - 1.85, QFN_Y - 1.85, 2.515), IC_MARK, verts=12, bevel=0.0)
make_text("CP2102_Mark", "CP2102", 0.92, (QFN_X, QFN_Y + 0.25, 2.512), IC_MARK, res=3)

# ───────────────────────────── 5. EN / BOOT tact switches ─────────────────────────────

BTN_X = -20.2
tact_button("Button_EN", BTN_X, -8.3)
tact_button("Button_BOOT", BTN_X, -3.9)
make_text("Silk_EN", "EN", 0.92, (BTN_X, -10.86, 1.622), SILK, res=2, bold=True)
make_text("Silk_BOOT", "BOOT", 0.92, (BTN_X, -1.05, 1.622), SILK, res=2, bold=True)

# ───────────────────────────── 6. AMS1117-3.3 (SOT-223) ─────────────────────────────

AMS_X, AMS_Y = -10.4, -6.6
K.box("AMS1117_Body", (6.5, 3.5, 1.55), (AMS_X, AMS_Y, 2.375), IC, bevel=0.12)
K.box("AMS1117_Tab", (1.45, 3.0, 1.25), (AMS_X - 3.25 - 0.725, AMS_Y, 2.225), PIN_SILVER, bevel=0.08)
for i, off in enumerate((-1.15, 0.0, 1.15)):
    K.box(f"AMS1117_Lead{i}", (1.15, 0.45, 0.22), (AMS_X + 3.25 + 0.55, AMS_Y + off, 1.71), PIN_SILVER, bevel=0.0)
make_text("AMS_Mark_1117", "1117", 1.00, (AMS_X, AMS_Y + 0.65, 3.158), IC_MARK, res=3)
make_text("AMS_Mark_33", "3.3", 1.00, (AMS_X, AMS_Y - 0.55, 3.158), IC_MARK, res=3)

# ───────────────────────────── 7. auto-reset transistors (2x SOT-23) ─────────────────────────────

sot23("Q1", -15.6, -0.4)
sot23("Q2", -15.6, -2.6)

# ───────────────────────────── 8. electrolytic capacitors, LEDs, diode, passives ─────────────────────────────

electro_cap("Cap_C1", -9.6, 6.4)
electro_cap("Cap_C2", -3.4, -6.0)

led("LED_Power", -13.1, 8.95, LED_RED)
smd("R_LED_PWR", -11.4, 8.95, rot=0, kind="res")
led("LED_Blue", -0.5, 8.95, LED_BLUE)
smd("R_LED_BLUE", 0.35, 6.5, rot=90, kind="res")

# small Schottky diode near USB (SOD-123-ish)
K.box("Diode_D1_Body", (0.85, 1.45, 0.50), (-21.9, 5.5, 1.85), IC, bevel=0.0)
K.box("Diode_D1_Band", (0.88, 0.22, 0.52), (-21.9, 5.0, 1.85), IC_MARK, bevel=0.0)
for s in (-1, 1):
    K.box(f"Diode_D1_Cap{s}", (0.85, 0.28, 0.48), (-21.9, 5.5 + s * 0.85, 1.84), PIN_SILVER, bevel=0.0)

passives = [
    ("C_USB1", -20.2, 6.2, 90, "cap"),
    ("R_USB1", -20.2, 7.9, 90, "res"),
    ("C_USB2", -20.2, 8.95, 0, "cap"),
    ("C_USB3", -21.7, 2.4, 0, "cap"),
    ("R_CP1", -13.0, 4.4, 90, "res"),
    ("C_CP1", -13.0, 6.2, 90, "cap"),
    ("R_Q1", -12.4, 0.9, 0, "res"),
    ("R_Q2", -12.4, -1.0, 0, "res"),
    ("C_Q2", -12.4, -2.9, 0, "cap"),
    ("C_AMS", -6.3, -8.0, 90, "cap"),
    ("R_AMS", -16.2, -8.6, 90, "res"),
    ("R_M1", -0.2, 2.2, 90, "res"),
    ("C_M1", -0.2, -2.2, 90, "cap"),
    ("C_M2", -0.3, -6.4, 90, "cap"),
]
for nm, px, py, prot, kind in passives:
    smd(nm, px, py, rot=prot, kind=kind)

# ───────────────────────────── 9. copper traces + vias ─────────────────────────────

for i, ty in enumerate((5.55, 6.35, 7.15)):
    trace(f"Trace_USB_CP{i}", -22.65, ty, -19.15, ty)
for i, ty in enumerate((4.35, 4.95)):
    trace(f"Trace_CP_MOD{i}", -14.10, ty, 1.10, ty)
for i, ty in enumerate((-3.20, -3.60)):
    trace(f"Trace_Q_MOD{i}", -13.60, ty, 1.10, ty)
trace("Trace_AMS_MOD", -5.90, -5.00, 1.10, -5.00)
trace("Trace_V1", 0.95, -8.60, 0.95, 8.60, width=0.22)
trace("Trace_V2", 0.65, -8.60, 0.65, 8.60, width=0.22)

for i, (vx, vy) in enumerate(((-13.75, 7.9), (-6.4, 3.95), (0.65, 4.35), (-8.0, -3.2), (0.65, -7.6))):
    via(f"Via_{i}", vx, vy)

# ───────────────────────────── 10. silkscreen (brand, labels, pin-1 mark) ─────────────────────────────

make_text("Silk_Brand_ESP32", "ESP32", 2.70, (-6.6, 2.00, 1.622), SILK, res=3, bold=True)
make_text("Silk_Brand_DevKit", "DEVKIT V1", 1.55, (-6.6, 0.05, 1.622), SILK, res=3, bold=True)
make_text("Silk_Brand_WiFi", "WiFi + BLE", 0.98, (-6.6, -1.65, 1.622), SILK, res=2)
make_text("Silk_USB", "USB", 1.10, (-25.3, 6.4, 1.622), SILK, res=2, bold=True)
make_text("Silk_CP2102", "CP2102", 0.92, (-16.6, 2.45, 1.622), SILK, res=2, bold=True)
make_text("Silk_AMS", "AMS1117-3.3", 0.88, (-10.4, -4.28, 1.622), SILK, res=2, bold=True)

# pin-1 triangle beside header pin 1 (3V3, x=-17.78, y=+12.7)
tri_prism("Silk_Pin1_Triangle", [(-20.45, 12.05), (-20.45, 13.35), (-19.25, 12.70)], 1.602, 1.640, SILK)

# 2 x 15 headers (2.54 mm pitch, rows at y = +/-12.7) + pin labels
X0 = -17.78
PITCH = 2.54
ROW_Y = 12.7
LBL_Y = 10.48
LBL_SIZE = 0.90
xs = [X0 + PITCH * i for i in range(15)]
top_labels = ["3V3", "GND", "D15", "D2", "D4", "D16", "D17", "D5", "D18", "D19", "D21", "RX0", "TX0", "D22", "D23"]
bot_labels = ["EN", "VP", "VN", "D34", "D35", "D32", "D33", "D25", "D26", "D27", "D14", "D12", "D13", "GND", "VIN"]

for i, x in enumerate(xs):
    for row, y in (("T", ROW_Y), ("B", -ROW_Y)):
        K.box(f"HeaderBase_{row}{i}", (2.5, 2.5, 2.55), (x, y, 2.875), PLASTIC_HDR, bevel=0.20)
        K.box(f"HeaderPin_{row}{i}", (0.64, 0.64, 11.40), (x, y, 7.30), PIN_GOLD, bevel=0.05)
    make_text(f"Lbl_T{i}", top_labels[i], LBL_SIZE, (x, LBL_Y, 1.622), SILK, rot=(0, 0, 90), res=2, bold=True)
    make_text(f"Lbl_B{i}", bot_labels[i], LBL_SIZE, (x, -LBL_Y, 1.622), SILK, rot=(0, 0, -90), res=2, bold=True)

# ───────────────────────────── 11. merge by material + strip UVs ─────────────────────────────
# One mesh object per named material keeps the GLB compact (fewer nodes, shared
# vertex buffers) and avoids shipping unused TEXCOORD_0 data (the model is
# geometry + flat colours only, no textures).


def merge_by_material():
    col = K._model_collection()
    groups = {}
    for obj in list(col.objects):
        if obj.type != "MESH":
            continue
        key = obj.data.materials[0].name if obj.data.materials else "Unassigned"
        groups.setdefault(key, []).append(obj)
    for key, objs in groups.items():
        target_name = f"ESP32_{key}"
        if len(objs) == 1:
            objs[0].name = target_name
            objs[0].data.name = target_name
        else:
            joined = K.join(target_name, objs)
            joined.data.name = target_name
    for me in bpy.data.meshes:
        while me.uv_layers:
            me.uv_layers.remove(me.uv_layers[0])


merge_by_material()

# ───────────────────────────── finalize ─────────────────────────────

stats = K.finalize(PART_ID, OUT, expected_bbox_mm=[55, 28, 13], tolerance_mm=2.0)
