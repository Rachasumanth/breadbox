"""Breadbox 3D model — L298N dual H-bridge motor driver module (classic red board).

Run:  blender -b --python assets/models3d/l298n-module/generate.py

Layout (mm, +X right, +Y back, +Z up, board centred on X/Y, base Z = 0):
  * Red PCB 43 x 43 x 1.6, rounded corners, 4 plated mounting holes.
  * Hero: black anodised 7-fin heatsink 20 x 20 x 21 standing on the L298N
    Multiwatt IC (body + silver tab + 15 staggered legs) in the centre.
  * Right edge: blue 4-pos output terminal (OUT1..OUT4) and blue 3-pos power
    terminal (12V/GND/5V) with silver slotted screws + wire holes on +X face.
  * +Y edge left: 6-pin control header near catalog pin dots
    ENA(-19.8,12) ENB(-19.8,6) IN1(-15,18) IN2(-10,18) IN3(-5,18) IN4(0,18).
  * 5V-enable jumper (3 pins + black shunt), 78M05 TO-220, 4 axial flyback
    diodes, 2 electrolytic caps, SMD resistors/LEDs, red power LED.
  * White silkscreen: L298N / Motor Driver, pin labels, 12V GND 5V OUT1..OUT4.
"""

import math
import os
import sys

import bmesh
import bpy

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")
import blender_kit as K  # noqa: E402

OUT = "/home/sumanth/breadbox/assets/models3d/l298n-module"
MM = K.MM

# ───────────────────────────── palette ─────────────────────────────

K.reset_scene()

PCB_Red = K.mat("PCB_Red", "#b3312b", roughness=0.42, coat=0.18)
Heatsink_Black = K.mat("Heatsink_Black", "#2a2e35", metallic=0.65, roughness=0.40)
Terminal_Blue = K.mat("Terminal_Blue", "#1d5cc2", roughness=0.32, coat=0.25)
Terminal_Blue_Dark = K.mat("Terminal_Blue_Dark", "#123c86", roughness=0.42)
Metal_Silver = K.mat("Metal_Silver", "#d2d6db", metallic=1.0, roughness=0.26)
IC_Black = K.mat("IC_Black", "#15161a", roughness=0.48)
Plastic_Black = K.mat("Plastic_Black", "#121316", roughness=0.55)
Silkscreen = K.mat("Silkscreen_White", "#f4f2ea", roughness=0.62)
Diode_Black = K.mat("Diode_Black", "#0e0f12", roughness=0.38, coat=0.2)
Cap_Sleeve = K.mat("Cap_Sleeve", "#1b2438", roughness=0.34, coat=0.25)
Hole_Dark = K.mat("Hole_Dark", "#07080a", roughness=0.85)
SMD_Body = K.mat("SMD_Body", "#18191c", roughness=0.5)
LED_Red = K.mat("LED_Red", "#e0221c", roughness=0.25, emission="#ff2a18", emission_strength=2.2)
LED_Green = K.mat("LED_Green", "#35d45c", roughness=0.25, emission="#2bff5e", emission_strength=1.1)
LED_Yellow = K.mat("LED_Yellow", "#f4c531", roughness=0.25, emission="#ffd23a", emission_strength=1.1)
IC_Marking = K.mat("IC_Marking", "#b9bec4", metallic=0.15, roughness=0.5)

# Monospace technical font (bundled with Blender) gives a clear "1" with flag + foot
# on pin labels such as IN1 / OUT1; falls back to Blender's built-in font.
FONT_PATH = "/usr/share/blender/5.2/datafiles/fonts/DejaVuSansMono.woff2"
try:
    SILK_FONT = bpy.data.fonts.load(FONT_PATH)
except Exception:
    SILK_FONT = None

# ───────────────────────────── local helpers ─────────────────────────────


def rounded_prism(name, sx, sy, h, r, z0, material, seg=8, bevel=0.2):
    """Rounded-rectangle PCB-like prism centred on X/Y, base at z0 (mm)."""
    pts = []
    corners = [
        (sx / 2 - r, sy / 2 - r, 0),
        (-(sx / 2 - r), sy / 2 - r, 90),
        (-(sx / 2 - r), -(sy / 2 - r), 180),
        (sx / 2 - r, -(sy / 2 - r), 270),
    ]
    for cx, cy, a0 in corners:
        for i in range(seg + 1):
            a = math.radians(a0 + 90.0 * i / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bot = [bm.verts.new((x * MM, y * MM, z0 * MM)) for x, y in pts]
    top = [bm.verts.new((x * MM, y * MM, (z0 + h) * MM)) for x, y in pts]
    n = len(pts)
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return K._finish_primitive(obj, material, bevel, None, 35.0)


def silk(name, body, size, x, y, rot_z=0.0, extrude=0.0, bold=False, res=2, z=1.645, mat=None):
    """Flat marking text (zero-thickness decal, ~0.045 mm above PCB top) for lean GLBs."""
    curve = bpy.data.curves.new(name, "FONT")
    if SILK_FONT is not None:
        curve.font = SILK_FONT
    curve.body = body
    curve.size = size * MM
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = extrude * MM
    curve.resolution_u = res
    curve.offset = (0.02 * MM) if bold else 0.0
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = (x * MM, y * MM, z * MM)
    obj.rotation_euler = (0.0, 0.0, math.radians(rot_z))
    obj.data.materials.append(mat if mat is not None else Silkscreen)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return K._register(obj)


# ───────────────────────────── build ─────────────────────────────

# 1. PCB ───────────────────────────────────────────────────────────
BOARD = 43.0
TH = 1.6
HOLES = [(19.1, 19.1), (-19.1, 19.1), (-19.1, -19.1), (19.1, -19.1)]
HOLE_R = 1.4

pcb = rounded_prism("PCB", BOARD, BOARD, TH, 2.5, 0.0, PCB_Red, seg=8, bevel=0.22)
for hx, hy in HOLES:
    K.hole(pcb, hx, hy, HOLE_R, z_center=0.8, depth=6.0, verts=24)

for i, (hx, hy) in enumerate(HOLES):
    K.ring(f"MountRingTop{i}", 1.95, HOLE_R, 0.12, (hx, hy, 1.63), Metal_Silver, verts=20)

# 2. L298N Multiwatt IC under the heatsink ────────────────────────
HX, HY = -3.0, -2.0

K.box("IC_Body", (20.0, 5.6, 3.8), (HX, HY, TH + 1.9), IC_Black, bevel=0.35)
K.box("IC_Tab", (19.6, 4.2, 0.6), (HX, HY, 5.7), Metal_Silver, bevel=0.15)

legs = []
for i in range(8):  # front (-Y) row
    lx = HX + (i - 3.5) * 2.3
    legs.append(K.box(f"IC_LegF{i}a", (0.8, 2.6, 0.32), (lx, HY - 4.0, 2.72), Metal_Silver, bevel=0.06))
    legs.append(K.box(f"IC_LegF{i}b", (0.8, 0.32, 1.3), (lx, HY - 5.05, 2.12), Metal_Silver, bevel=0.06))
for i in range(7):  # back (+Y) row
    lx = HX + (i - 3.0) * 2.3
    legs.append(K.box(f"IC_LegB{i}a", (0.8, 2.6, 0.32), (lx, HY + 4.0, 2.72), Metal_Silver, bevel=0.06))
    legs.append(K.box(f"IC_LegB{i}b", (0.8, 0.32, 1.3), (lx, HY + 5.05, 2.12), Metal_Silver, bevel=0.06))
K.join("IC_Legs", legs)

# 3. Heatsink (hero): 7 vertical fins + base, 20 x 20 footprint, top at Z=27 ──
hs_parts = [K.box("HS_Base", (20.0, 20.0, 2.0), (HX, HY, 7.0), Heatsink_Black, bevel=0.35)]
N_FINS = 7
FIN_T = 1.8
FIN_GAP = (20.0 - N_FINS * FIN_T) / (N_FINS - 1)  # ~1.233 mm visible air gaps
FIN_PITCH = FIN_T + FIN_GAP
for i in range(N_FINS):
    fx = HX + (i - (N_FINS - 1) / 2.0) * FIN_PITCH
    hs_parts.append(K.box(f"HS_Fin{i}", (FIN_T, 20.0, 19.0), (fx, HY, 8.0 + 9.5), Heatsink_Black, bevel=0.28))
K.join("Heatsink", hs_parts)

# 4. Blue screw terminals on the right edge ───────────────────────
TERM_X = 15.2
TERM_W = 10.0
TERM_H = 10.4
X_FACE = TERM_X + TERM_W / 2.0  # 20.2


def screw_terminal(prefix, cy, n, pitch, end_wall):
    half = (n - 1) * pitch / 2.0 + end_wall
    K.box(f"{prefix}_Body", (TERM_W, 2 * half, TERM_H), (TERM_X, cy, TH + TERM_H / 2), Terminal_Blue, bevel=0.55)
    pin_y = [cy + (i - (n - 1) / 2.0) * pitch for i in range(n)]
    slot_angles = [24, -38, 68, 8, -62, 42, -14]
    for i, py in enumerate(pin_y):
        # top screw recess ring + silver slotted screw head
        K.ring(f"{prefix}_Ring{i}", 1.93, 1.74, 0.26, (TERM_X, py, 12.02), Terminal_Blue_Dark, verts=28)
        K.cyl(f"{prefix}_Screw{i}", 1.72, 0.86, (TERM_X, py, 12.2), Metal_Silver, verts=28, bevel=0.14)
        K.box(
            f"{prefix}_Slot{i}",
            (3.0, 0.5, 0.14),
            (TERM_X, py, 12.63),
            Hole_Dark,
            bevel=0.05,
            rot=(0, 0, slot_angles[i % len(slot_angles)]),
        )
        # wire entry on the outer +X face: raised blue collar + dark hole
        hz = 7.6
        K.ring(f"{prefix}_Collar{i}", 1.95, 1.55, 0.70, (X_FACE + 0.25, py, hz), Terminal_Blue, rot=(0, 90, 0), verts=28)
        K.cyl(f"{prefix}_Hole{i}", 1.57, 0.25, (X_FACE + 0.42, py, hz), Hole_Dark, rot=(0, 90, 0), verts=28, bevel=0.0)
    # pole separation grooves (top + outer face)
    for i in range(n - 1):
        my = (pin_y[i] + pin_y[i + 1]) / 2.0
        K.box(f"{prefix}_TopGroove{i}", (TERM_W - 0.7, 0.34, 0.3), (TERM_X, my, 12.0), Terminal_Blue_Dark, bevel=0.08)
        K.box(f"{prefix}_FaceGroove{i}", (0.25, 0.32, TERM_H - 1.6), (X_FACE + 0.02, my, TH + TERM_H / 2), Terminal_Blue_Dark, bevel=0.05)


# Power terminal (12V / GND / 5V): catalog order top-to-bottom near +Y -> -Y:
# 12V at y = +11.2 (top, nearest +Y), GND at y = +6.2, 5V at y = +1.2 (bottom).
PWR_CY, PWR_PITCH = 6.2, 5.0
screw_terminal("TermPower", PWR_CY, 3, PWR_PITCH, 1.5)
PWR_PIN_Y = [PWR_CY + (1 - i) * PWR_PITCH for i in range(3)]  # 11.2, 6.2, 1.2 (top -> bottom)

# Output terminal (OUT1..OUT4): catalog order top-to-bottom near +Y -> -Y:
# OUT1 at y = -3.8 (top), OUT2 at -7.8, OUT3 at -11.8, OUT4 at -15.8 (bottom).
OUT_CY, OUT_PITCH = -9.8, 4.0
screw_terminal("TermOut", OUT_CY, 4, OUT_PITCH, 1.15)
OUT_PIN_Y = [OUT_CY + (1.5 - i) * OUT_PITCH for i in range(4)]  # -3.8, -7.8, -11.8, -15.8 (top -> bottom)

# 5. Control header (6 pins, near catalog pin dots) ───────────────
HDR_Z0 = TH
HDR_BASE_H = 2.5
PIN_H = 6.6
PIN_TOP = HDR_Z0 + HDR_BASE_H + PIN_H  # 10.7


def header_pin(name, x, y, base=True, base_size=(2.6, 2.6)):
    if base:
        K.box(f"{name}_Base", (base_size[0], base_size[1], HDR_BASE_H), (x, y, HDR_Z0 + HDR_BASE_H / 2), Plastic_Black, bevel=0.18)
    K.box(f"{name}_Pin", (0.64, 0.64, PIN_H), (x, y, HDR_Z0 + HDR_BASE_H + PIN_H / 2), Metal_Silver, bevel=0.07)


# 4-pin strip IN1..IN4 at x = -15, -10, -5, 0 on y = 18
IN_X = [-15.0, -10.0, -5.0, 0.0]
IN_Y = 18.0
K.box("HdrIN_Base", (17.6, 2.6, HDR_BASE_H), (-7.5, IN_Y, HDR_Z0 + HDR_BASE_H / 2), Plastic_Black, bevel=0.2)
for i, x in enumerate(IN_X):
    header_pin(f"HdrIN{i}", x, IN_Y, base=False)

# ENA / ENB single-pin bases on the left edge
ENA_XY = (-19.8, 12.0)
ENB_XY = (-19.8, 6.0)
header_pin("HdrENA", *ENA_XY)
header_pin("HdrENB", *ENB_XY)

# 6. 5V-enable jumper (3 pins + black shunt on 2) ─────────────────
JMP_Y = 10.8
JMP_X = [1.6, 4.14, 6.68]
K.box("Jumper_Base", (8.0, 2.6, HDR_BASE_H), (JMP_X[1], JMP_Y, HDR_Z0 + HDR_BASE_H / 2), Plastic_Black, bevel=0.2)
for i, x in enumerate(JMP_X):
    header_pin(f"JumperPin{i}", x, JMP_Y, base=False)
K.box("Jumper_Shunt", (5.3, 2.75, 4.7), ((JMP_X[0] + JMP_X[1]) / 2, JMP_Y, HDR_Z0 + HDR_BASE_H + 0.05 + 2.35), Plastic_Black, bevel=0.3)
K.box("Jumper_ShuntGrip", (3.6, 0.9, 0.25), ((JMP_X[0] + JMP_X[1]) / 2, JMP_Y, HDR_Z0 + HDR_BASE_H + 4.72), Hole_Dark, bevel=0.08)

# 7. 78M05 TO-220 regulator (left side, flat with silver tab + hole) ──
REG_X, REG_Y = -17.3, -2.2
K.box("Reg_Body", (7.6, 5.6, 4.0), (REG_X, REG_Y, TH + 2.0), IC_Black, bevel=0.35)
tab = K.box("Reg_Tab", (7.6, 3.6, 1.0), (REG_X, 2.4, 5.1), Metal_Silver, bevel=0.16)
cutter = K.cyl("cutter", 1.05, 4.0, (REG_X, 2.4, 5.1), Metal_Silver, verts=24, bevel=0.0)
K.cut(tab, cutter)
for i, lx in enumerate((-19.8, -17.3, -14.8)):
    K.box(f"Reg_Leg{i}", (0.75, 1.5, 0.3), (lx, -5.65, 2.05), Metal_Silver, bevel=0.06)

# 8. Two electrolytic capacitors (left side) ──────────────────────
for i, (cx, cy) in enumerate(((-17.3, -9.0), (-17.3, -14.6))):
    K.cyl(f"Cap{i}_Sleeve", 2.35, 4.8, (cx, cy, TH + 2.4), Cap_Sleeve, verts=32, bevel=0.3)
    K.cyl(f"Cap{i}_Top", 2.12, 0.34, (cx, cy, TH + 4.8), Metal_Silver, verts=32, bevel=0.1)
    K.box(f"Cap{i}_Mark", (0.5, 1.5, 0.08), (cx - 1.3, cy, TH + 4.99), Hole_Dark, bevel=0.03)
    K.box(f"Cap{i}_Stripe", (0.4, 1.0, 4.0), (cx - 2.2, cy, TH + 2.3), Silkscreen, bevel=0.08)

# 9. Four axial flyback diodes below the heatsink ─────────────────
DIODE_Y = -17.2
DIODE_Z = TH + 1.42
for i, dx in enumerate((-11.0, -5.4, 0.2, 5.8)):
    K.cyl(f"Diode{i}_Body", 1.42, 4.8, (dx, DIODE_Y, DIODE_Z), Diode_Black, rot=(0, 90, 0), verts=24, bevel=0.25)
    K.cyl(f"Diode{i}_Band", 1.46, 0.68, (dx + 1.65, DIODE_Y, DIODE_Z), Metal_Silver, rot=(0, 90, 0), verts=24, bevel=0.05)
    K.cyl(f"Diode{i}_LeadL", 0.3, 0.7, (dx - 2.72, DIODE_Y, DIODE_Z), Metal_Silver, rot=(0, 90, 0), verts=12, bevel=0.04)
    K.cyl(f"Diode{i}_LeadR", 0.3, 0.7, (dx + 2.72, DIODE_Y, DIODE_Z), Metal_Silver, rot=(0, 90, 0), verts=12, bevel=0.04)

# 10. SMD resistors / LEDs ────────────────────────────────────────


def smd_resistor(name, x, y, rot=0.0, length=2.0, width=1.25):
    c, s = math.cos(math.radians(rot)), math.sin(math.radians(rot))

    def place(dx, sz, mat, bev):
        px = x + dx * c
        py = y + dx * s
        return K.box(f"{name}_{len(parts)}", sz, (px, py, TH + sz[2] / 2), mat, bevel=bev, rot=(0, 0, rot))

    parts = []
    body_len = length - 0.9
    parts.append(place(0.0, (body_len, width, 0.55), SMD_Body, 0.1))
    parts.append(place(-(body_len / 2 + 0.2), (0.42, width + 0.05, 0.62), Metal_Silver, 0.08))
    parts.append(place(+(body_len / 2 + 0.2), (0.42, width + 0.05, 0.62), Metal_Silver, 0.08))
    return K.join(name, parts)


def smd_led(name, x, y, mat):
    parts = [
        K.box(f"{name}_c1", (0.45, 1.3, 0.6), (x - 0.8, y, TH + 0.3), Metal_Silver, bevel=0.08),
        K.box(f"{name}_c2", (0.45, 1.3, 0.6), (x + 0.8, y, TH + 0.3), Metal_Silver, bevel=0.08),
        K.box(f"{name}_Lens", (1.3, 1.25, 0.9), (x, y, TH + 0.45), mat, bevel=0.22),
    ]
    return K.join(name, parts)


for i, x in enumerate((-6.0, -2.0, 2.0, 6.0)):
    smd_resistor(f"SMD_ResBottom{i}", x, -19.9)
smd_led("SMD_LED_Green", 2.6, 15.0, LED_Green)
smd_led("SMD_LED_Yellow", 4.9, 15.0, LED_Yellow)
smd_resistor("SMD_ResTop", 7.2, 15.0, length=1.8, width=1.1)
smd_resistor("SMD_ResPwr", 15.5, 13.65, length=1.8, width=1.1)

# 11. Red power LED (top-right, above power terminal) ─────────────
PLED_X, PLED_Y = 15.5, 15.8
K.cyl("PowerLED_Base", 1.4, 0.62, (PLED_X, PLED_Y, TH + 0.31), Metal_Silver, verts=28, bevel=0.12)
K.cyl("PowerLED_Body", 1.15, 1.25, (PLED_X, PLED_Y, TH + 0.62 + 0.625), LED_Red, verts=28, bevel=0.15)
K.sphere("PowerLED_Dome", 1.15, (PLED_X, PLED_Y, TH + 1.87), LED_Red, scale=(1.0, 1.0, 0.62), segments=24, rings=12)

# 12. White silkscreen ────────────────────────────────────────────
silk("Txt_Title", "L298N", 2.7, -8.6, 11.45, bold=True, res=3)
silk("Txt_Sub", "Motor Driver", 1.3, -8.6, 9.2, res=2)
silk("Txt_ENA", "ENA", 1.5, -16.25, 12.0, bold=True)
silk("Txt_ENB", "ENB", 1.5, -16.25, 6.0, bold=True)
for i, x in enumerate(IN_X):
    silk(f"Txt_IN{i + 1}", f"IN{i + 1}", 1.5, x, 15.2, bold=True)
silk("Txt_5VEN", "5V EN", 1.2, 4.14, 13.1)
silk("Txt_PWR", "PWR", 1.15, 12.6, 15.8, bold=True)
for label, y in zip(("12V", "GND", "5V"), PWR_PIN_Y):
    silk(f"Txt_{label}", label, 1.45, 8.6, y, rot_z=90, bold=True)
for i, y in enumerate(OUT_PIN_Y):
    silk(f"Txt_OUT{i + 1}", f"OUT{i + 1}", 1.3, 8.6, y, rot_z=90, bold=True)
silk("Txt_78M05", "78M05", 1.05, REG_X, REG_Y, res=2, z=5.615, mat=IC_Marking)

# 13. Join parts into logical assemblies (keeps GLB JSON small) ────


def join_group(out_name, prefixes):
    col = bpy.data.collections["Model"]
    objs = [o for o in list(col.objects) if o.type == "MESH" and any(o.name.startswith(p) for p in prefixes)]
    if len(objs) > 1:
        return K.join(out_name, objs)
    return objs[0] if objs else None


join_group("Silkscreen", ["Txt_"])
join_group("MountRings", ["MountRing"])
join_group("Terminal_Power", ["TermPower_"])
join_group("Terminal_Output", ["TermOut_"])
join_group("Diodes", ["Diode"])
join_group("Capacitors", ["Cap"])
join_group("Regulator_78M05", ["Reg_"])
join_group("Control_Header", ["Hdr"])
join_group("Jumper_5V_EN", ["Jumper"])
join_group("SMD_Parts", ["SMD_"])
join_group("Power_LED", ["PowerLED"])
join_group("L298N_IC", ["IC_"])

# ───────────────────────────── export + QA ─────────────────────────────

if __name__ == "__main__":
    # No textures are used: drop generated UV layers so the GLB stays lean.
    for o in bpy.data.objects:
        if o.type == "MESH":
            while o.data.uv_layers:
                o.data.uv_layers.remove(o.data.uv_layers[0])
    stats = K.finalize("l298n-module", OUT, expected_bbox_mm=[43, 43, 27], tolerance_mm=2.0)
