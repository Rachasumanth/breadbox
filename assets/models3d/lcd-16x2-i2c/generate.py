"""Breadbox 3D model — 16x2 character LCD with I2C (PCF8574) backpack.

Run with:
    blender -b --python assets/models3d/lcd-16x2-i2c/generate.py

Layout (mm, +X right, +Y back, +Z up, base Z=0, bbox centred on X/Y):
  * green 1602 PCB 80 x 36 x 1.6, rounded corners, 4 corner mounting holes
  * black metal bezel 71 x 22 x 3.8 with recessed 64 x 15.4 window at the front
    (y centre -6.95 so the rear third of the top side carries the backpack)
  * deep-blue backlight + 2 rows x 16 cols of 5x8 dot-matrix emissive pixels
  * 16-pin male header (2.54 mm pitch) with labels 1..16 just behind the bezel
  * blue PCF8574 I2C backpack on the rear of the PCB top face so that it is
    visible in the kit's rear three-quarter ("back") QA camera:
    SOIC-16 PCF8574, blue trim pot with brass screw, 3-pin jumper + shunt,
    SMD resistors / transistor / caps / LED, 4-pin I2C header strip at the
    rear edge with pins at x = -24, -16, -8, 0 (Breadbox pin dots).

Geometry notes:
  * all silkscreen / pin labels use a compact stroke font emitted as top-facing
    quads (keeps the GLB small while staying crisp)
  * LCD dot-matrix pixels are top-facing quads (no hidden sides)
  * small SMD parts / pins are unbevelled boxes joined per material
"""

import math
import os
import sys

import bmesh
import bpy

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")
import blender_kit as K  # noqa: E402

OUT = os.path.dirname(os.path.abspath(__file__))

# ───────────────────────────── layout constants (mm) ─────────────────────────────

PCB_W, PCB_D, PCB_T = 80.0, 36.0, 1.6

# Bezel / window (pushed toward the front so the backpack fits on the rear top)
BEZEL_W, BEZEL_D = 71.0, 22.0
BEZEL_CY = -6.95                  # y centre -> y in [-17.95, +4.05]
BEZEL_Z0, BEZEL_Z1 = PCB_T, 5.40  # 3.8 mm tall
WIN_W, WIN_D = 64.0, 16.2
WIN_CY = BEZEL_CY
WIN_FLOOR = 4.45

# Active LCD area
ACT_W, ACT_D = 56.8, 12.0
ACT_CY = BEZEL_CY

# 16-pin header (between bezel and backpack)
H16_Y = 6.55
H16_Y0, H16_Y1 = 5.35, 7.75
H16_TOP = 4.60
H16_PIN_X0 = -19.05
H16_PITCH = 2.54
H16_PIN_TOP = 12.0
LBL16_Y = 4.72

# Backpack PCB (rear top)
BP_X0, BP_X1 = -27.0, 13.0
BP_Y0, BP_Y1 = 7.95, 17.85
BP_Z0, BP_Z1 = PCB_T, PCB_T + 1.6  # 1.6 .. 3.2

# 4-pin I2C header (Breadbox dots GND(-24,18) VCC(-16,18) SDA(-8,18) SCL(0,18))
I2C_XS = [-24.0, -16.0, -8.0, 0.0]
I2C_Y = 16.55
I2C_STRIP_Y0, I2C_STRIP_Y1 = 15.35, 17.75
I2C_STRIP_TOP = 5.60
I2C_PIN_TOP = 12.0
I2C_LBL_Y = 14.62

# LCD text (16 columns x 2 rows, 5x8 dot matrix)
LCD_ROWS = ["BREADBOX 16x2   ", "TEMP: 24.6C     "]
DOT_PITCH = 0.54
DOT_SIZE = 0.44
DOT_Z = 4.66
ROW_PITCH = 5.25

DOT_FONT = {
    "A": ".###./#...#/#...#/#####/#...#/#...#/#...#/#...#",
    "B": "####./#...#/#...#/####./#...#/#...#/#...#/####.",
    "C": ".###./#...#/#..../#..../#..../#..../#...#/.###.",
    "D": "####./#...#/#...#/#...#/#...#/#...#/#...#/####.",
    "E": "#####/#..../#..../####./#..../#..../#..../#####",
    "F": "#####/#..../#..../####./#..../#..../#..../#....",
    "G": ".###./#...#/#..../#..../#..##/#...#/#...#/.###.",
    "H": "#...#/#...#/#...#/#####/#...#/#...#/#...#/#...#",
    "I": ".###./..#../..#../..#../..#../..#../..#../.###.",
    "J": "..###/...#./...#./...#./...#./...#./#..#./.##..",
    "K": "#...#/#..#./#.#../##.../#.#../#..#./#...#/#...#",
    "L": "#..../#..../#..../#..../#..../#..../#..../#####",
    "M": "#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#/#...#",
    "N": "#...#/##..#/#.#.#/#..##/#...#/#...#/#...#/#...#",
    "O": ".###./#...#/#...#/#...#/#...#/#...#/#...#/.###.",
    "P": "####./#...#/#...#/####./#..../#..../#..../#....",
    "Q": ".###./#...#/#...#/#...#/#.#.#/#..#./.###./....#",
    "R": "####./#...#/#...#/####./#.#../#..#./#...#/#...#",
    "S": ".####/#..../#..../.###./....#/....#/....#/####.",
    "T": "#####/..#../..#../..#../..#../..#../..#../..#..",
    "U": "#...#/#...#/#...#/#...#/#...#/#...#/#...#/.###.",
    "V": "#...#/#...#/#...#/#...#/#...#/.#.#./.#.#./..#..",
    "W": "#...#/#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#",
    "X": "#...#/#...#/.#.#./..#../.#.#./#...#/#...#/#...#",
    "Y": "#...#/#...#/.#.#./..#../..#../..#../..#../..#..",
    "Z": "#####/....#/...#./..#../.#.../#..../#..../#####",
    "0": ".###./#...#/#..##/#.#.#/##..#/#...#/#...#/.###.",
    "1": "..#../.##../..#../..#../..#../..#../..#../.###.",
    "2": ".###./#...#/....#/...#./..#../.#.../#..../#####",
    "3": ".###./#...#/....#/..##./....#/....#/#...#/.###.",
    "4": "...#./..##./.#.#./#..#./#####/...#./...#./...#.",
    "5": "#####/#..../#..../####./....#/....#/#...#/.###.",
    "6": ".###./#...#/#..../####./#...#/#...#/#...#/.###.",
    "7": "#####/....#/...#./..#../.#.../.#.../.#.../.#...",
    "8": ".###./#...#/#...#/.###./#...#/#...#/#...#/.###.",
    "9": ".###./#...#/#...#/#...#/.####/....#/#...#/.###.",
    "x": "...../...../#...#/.#.#./..#../.#.#./#...#/.....",
    ":": "...../..#../..#../...../..#../..#../...../.....",
    ".": "...../...../...../...../...../..#../..#../.....",
    " ": "...../...../...../...../...../...../...../.....",
    "-": "...../...../...../.###./...../...../...../.....",
}
for _k, _v in DOT_FONT.items():
    _rows = _v.split("/")
    assert len(_rows) == 8 and all(len(r) == 5 for r in _rows), _k
assert all(len(r) == 16 for r in LCD_ROWS)

# ───────────────────────────── stroke font (silkscreen) ─────────────────────────────
# Glyphs on a 3 x 5 grid (x right, y up); each entry is a list of segments.
GLYPHS = {
    "0": [((0, 0), (3, 0)), ((3, 0), (3, 5)), ((3, 5), (0, 5)), ((0, 5), (0, 0)), ((0.8, 1.1), (2.2, 3.9))],
    "1": [((1.5, 0), (1.5, 5)), ((0.5, 3.9), (1.5, 5)), ((0.4, 0), (2.6, 0))],
    "2": [((0, 5), (3, 5)), ((3, 5), (3, 2.8)), ((3, 2.8), (0, 2.8)), ((0, 2.8), (0, 0)), ((0, 0), (3, 0))],
    "3": [((0, 5), (3, 5)), ((3, 5), (3, 0)), ((3, 0), (0, 0)), ((0, 2.6), (3, 2.6))],
    "4": [((0, 5), (0, 2.2)), ((0, 2.2), (3, 2.2)), ((3, 5), (3, 0))],
    "5": [((3, 5), (0, 5)), ((0, 5), (0, 2.9)), ((0, 2.9), (3, 2.9)), ((3, 2.9), (3, 0)), ((3, 0), (0, 0))],
    "6": [((3, 5), (0, 5)), ((0, 5), (0, 0)), ((0, 0), (3, 0)), ((3, 0), (3, 2.6)), ((3, 2.6), (0, 2.6))],
    "7": [((0, 5), (3, 5)), ((3, 5), (1.1, 0))],
    "8": [((0, 0), (3, 0)), ((3, 0), (3, 5)), ((3, 5), (0, 5)), ((0, 5), (0, 0)), ((0, 2.5), (3, 2.5))],
    "9": [((0, 0), (3, 0)), ((3, 0), (3, 5)), ((3, 5), (0, 5)), ((0, 5), (0, 2.4)), ((0, 2.4), (3, 2.4))],
    "A": [((0, 0), (0, 3.0)), ((0, 3.0), (1.5, 5)), ((1.5, 5), (3, 3.0)), ((3, 3.0), (3, 0)), ((0, 2.1), (3, 2.1))],
    "B": [((0, 0), (0, 5)), ((0, 5), (3, 5)), ((3, 5), (3, 2.6)), ((3, 2.6), (0, 2.6)), ((3, 2.6), (3, 0)), ((3, 0), (0, 0))],
    "C": [((3, 5), (0, 5)), ((0, 5), (0, 0)), ((0, 0), (3, 0))],
    "D": [((0, 0), (0, 5)), ((0, 5), (2.1, 5)), ((2.1, 5), (3, 4.0)), ((3, 4.0), (3, 1.0)), ((3, 1.0), (2.1, 0)), ((2.1, 0), (0, 0))],
    "E": [((3, 5), (0, 5)), ((0, 5), (0, 0)), ((0, 0), (3, 0)), ((0, 2.5), (2.3, 2.5))],
    "F": [((3, 5), (0, 5)), ((0, 5), (0, 0)), ((0, 2.5), (2.3, 2.5))],
    "G": [((3, 5), (0, 5)), ((0, 5), (0, 0)), ((0, 0), (3, 0)), ((3, 0), (3, 2.4)), ((3, 2.4), (1.4, 2.4))],
    "H": [((0, 0), (0, 5)), ((3, 0), (3, 5)), ((0, 2.5), (3, 2.5))],
    "I": [((1.5, 0), (1.5, 5)), ((0.4, 5), (2.6, 5)), ((0.4, 0), (2.6, 0))],
    "L": [((0, 5), (0, 0)), ((0, 0), (3, 0))],
    "M": [((0, 0), (0, 5)), ((0, 5), (1.5, 2.2)), ((1.5, 2.2), (3, 5)), ((3, 5), (3, 0))],
    "N": [((0, 0), (0, 5)), ((0, 5), (3, 0)), ((3, 0), (3, 5))],
    "O": [((0, 0), (3, 0)), ((3, 0), (3, 5)), ((3, 5), (0, 5)), ((0, 5), (0, 0))],
    "P": [((0, 0), (0, 5)), ((0, 5), (3, 5)), ((3, 5), (3, 2.4)), ((3, 2.4), (0, 2.4))],
    "R": [((0, 0), (0, 5)), ((0, 5), (3, 5)), ((3, 5), (3, 2.4)), ((3, 2.4), (0, 2.4)), ((1.3, 2.4), (3, 0))],
    "S": [((3, 5), (0, 5)), ((0, 5), (0, 2.6)), ((0, 2.6), (3, 2.6)), ((3, 2.6), (3, 0)), ((3, 0), (0, 0))],
    "T": [((0, 5), (3, 5)), ((1.5, 5), (1.5, 0))],
    "V": [((0, 5), (1.5, 0)), ((1.5, 0), (3, 5))],
    "X": [((0, 0), (3, 5)), ((0, 5), (3, 0))],
    "x": [((0.2, 3.5), (2.8, 0.5)), ((0.2, 0.5), (2.8, 3.5))],
    "-": [((0.4, 2.5), (2.6, 2.5))],
}
DOT_GLYPHS = {":": [(1.5, 1.0), (1.5, 3.7)], ".": [(1.5, 0.35)]}


# ───────────────────────────── geometry helpers ─────────────────────────────


def rounded_rect_pts(sx, sy, r, segs):
    hx, hy = sx / 2.0, sy / 2.0
    pts = []
    corners = [
        (hx - r, hy - r, 0.0),
        (-(hx - r), hy - r, 90.0),
        (-(hx - r), -(hy - r), 180.0),
        (hx - r, -(hy - r), 270.0),
    ]
    for cx, cy, a0 in corners:
        for i in range(segs + 1):
            a = math.radians(a0 + 90.0 * i / segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def rounded_board(name, sx, sy, sz, radius, cx, cy, z0, material, bevel=0.14, segs=6):
    """Rounded-rectangle PCB slab, base at z0, bevelled top/bottom edges."""
    pts = rounded_rect_pts(sx, sy, radius, segs)
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bot = [bm.verts.new((x * K.MM, y * K.MM, z0 * K.MM)) for x, y in pts]
    top = [bm.verts.new((x * K.MM, y * K.MM, (z0 + sz) * K.MM)) for x, y in pts]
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
    obj.location = (cx * K.MM, cy * K.MM, 0.0)
    return K._finish_primitive(obj, material, bevel, None, 35.0)


def sbox(name, size, loc, material):
    """Unbevelled box for tiny parts (24 verts / 12 tris)."""
    return K.box(name, size, loc, material, bevel=0.0)


def add_quad(verts, faces, cx, cy, sx, sy, z):
    hx, hy = sx / 2.0, sy / 2.0
    base = len(verts)
    for px, py in ((cx - hx, cy - hy), (cx + hx, cy - hy), (cx + hx, cy + hy), (cx - hx, cy + hy)):
        verts.append((px * K.MM, py * K.MM, z * K.MM))
    faces.append((base, base + 1, base + 2, base + 3))


def add_seg(verts, faces, x1, y1, x2, y2, hw, z):
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    if length < 1e-9:
        return
    ux, uy = dx / length, dy / length
    nx, ny = -uy, ux
    e = hw * 0.85
    ax, ay = x1 - ux * e, y1 - uy * e
    bx, by = x2 + ux * e, y2 + uy * e
    pts = (
        (ax + nx * hw, ay + ny * hw),
        (ax - nx * hw, ay - ny * hw),
        (bx - nx * hw, by - ny * hw),
        (bx + nx * hw, by + ny * hw),
    )
    base = len(verts)
    for px, py in pts:
        verts.append((px * K.MM, py * K.MM, z * K.MM))
    faces.append((base, base + 1, base + 2, base + 3))


def add_stroke_text(verts, faces, body, size, cx, cy, z, align="CENTER", stroke=0.21, spacing=1.25):
    """Append top-facing stroke-font quads for `body`; `size` = cap height in mm."""
    u = size / 5.0
    adv = (3.0 + spacing) * u
    n = len(body)
    total_w = (n - 1) * adv + 3.0 * u
    if align == "CENTER":
        x0 = cx - total_w / 2.0
    elif align == "RIGHT":
        x0 = cx - total_w
    else:
        x0 = cx
    y_base = cy - size / 2.0
    hw = stroke * size / 2.0
    for i, ch in enumerate(body):
        gx0 = x0 + i * adv
        for (dx, dy) in DOT_GLYPHS.get(ch, []):
            s = hw * 1.9
            add_quad(verts, faces, gx0 + dx * u, y_base + dy * u, s, s, z)
        for (a, b) in GLYPHS.get(ch, []):
            add_seg(
                verts, faces,
                gx0 + a[0] * u, y_base + a[1] * u,
                gx0 + b[0] * u, y_base + b[1] * u,
                hw, z,
            )


def make_quad_mesh(name, verts, faces, material):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(material)
    return K._register(obj)


def flat_ring(name, r_out, r_in, cx, cy, z, material, segs=24):
    verts, faces = [], []
    for i in range(segs):
        a0 = 2 * math.pi * i / segs
        a1 = 2 * math.pi * (i + 1) / segs
        base = len(verts)
        for r, a in ((r_in, a0), (r_out, a0), (r_out, a1), (r_in, a1)):
            verts.append(((cx + r * math.cos(a)) * K.MM, (cy + r * math.sin(a)) * K.MM, z * K.MM))
        faces.append((base, base + 1, base + 2, base + 3))
    return make_quad_mesh(name, verts, faces, material)


def flat_disc(name, radius, cx, cy, z, material, segs=16):
    verts = [(cx * K.MM, cy * K.MM, z * K.MM)]
    for i in range(segs):
        a = 2 * math.pi * i / segs
        verts.append(((cx + radius * math.cos(a)) * K.MM, (cy + radius * math.sin(a)) * K.MM, z * K.MM))
    faces = [(0, 1 + i, 1 + (i + 1) % segs) for i in range(segs)]
    return make_quad_mesh(name, verts, faces, material)


# ───────────────────────────── materials ─────────────────────────────

K.reset_scene()

M_PCB = K.mat("PCB_Green", "#0e7a3a", roughness=0.42, coat=0.25)
M_PCB_TRACE = K.mat("PCB_Trace", "#1a8f4b", roughness=0.38, coat=0.2)
M_BEZEL = K.mat("Bezel_BlackMetal", "#17191d", metallic=0.80, roughness=0.34)
M_SILVER = K.mat("Metal_Silver", "#c9ced6", metallic=0.95, roughness=0.24)
M_GOLD = K.mat("Gold_Pad", "#d6ad4c", metallic=0.92, roughness=0.28)
M_BACKLIGHT = K.mat("LCD_BacklightBlue", "#030f38", roughness=0.55, emission="#04186a", emission_strength=0.42)
M_ACTIVE = K.mat("LCD_ActiveBlue", "#04195c", roughness=0.5, emission="#06228f", emission_strength=0.58)
M_MASK = K.mat("LCD_DarkMask", "#010614", roughness=0.6, emission="#01040f", emission_strength=0.10)
M_DOT_OFF = K.mat("LCD_DotOff", "#020c30", roughness=0.55, emission="#031250", emission_strength=0.32)
M_PIXEL = K.mat("LCD_PixelGlow", "#f2ffff", roughness=0.4, emission="#9fe8ff", emission_strength=3.2)
M_GLASS = K.mat("LCD_Glass", "#cfe4ff", roughness=0.04, alpha=0.05, coat=0.6)
M_BP = K.mat("Backpack_BluePCB", "#1a3fa0", roughness=0.42, coat=0.25)
M_CHIP = K.mat("Chip_Black", "#141519", roughness=0.42)
M_PLASTIC = K.mat("Plastic_Black", "#1b1c20", roughness=0.48)
M_POT = K.mat("Pot_Blue", "#1d5fd8", roughness=0.38, coat=0.2)
M_BRASS = K.mat("Brass_Screw", "#c9a13e", metallic=0.9, roughness=0.28)
M_SILK = K.mat("Silkscreen_White", "#f5f7f2", roughness=0.55)
M_SILK_DIM = K.mat("Silkscreen_Grey", "#cfd2cc", roughness=0.55)
M_CAP = K.mat("SMD_Cap_Tan", "#c7a065", roughness=0.5)
M_LED = K.mat("LED_Red", "#d6302a", roughness=0.35, emission="#ff3b2e", emission_strength=0.8)
M_HOLE = K.mat("Hole_Dark", "#07130b", roughness=0.8)

# ───────────────────────────── 1. green PCB ─────────────────────────────

pcb = rounded_board("PCB_1602_Green", PCB_W, PCB_D, PCB_T, 2.2, 0.0, 0.0, 0.0, M_PCB, bevel=0.16, segs=7)

HOLES = [(-37.3, 14.5), (37.3, 14.5), (-37.3, -14.5), (37.3, -14.5)]
for hx, hy in HOLES:
    K.hole(pcb, hx, hy, 1.60, z_center=PCB_T / 2.0, depth=6.0, verts=28)
K._shade_smooth_by_angle(pcb, 35.0)

# mounting-hole silver annular rings + dark liner discs (joined); the hole wall
# itself is the boolean-cut PCB edge, so the hole reads as open from every angle
ring_objs = [flat_ring(f"Hole_Ring_{i}", 2.05, 1.60, hx, hy, PCB_T + 0.03, M_SILVER, segs=24) for i, (hx, hy) in enumerate(HOLES)]
K.join("MountHole_Rings", ring_objs)
liner_objs = [flat_disc(f"Hole_Liner_{i}", 1.57, hx, hy, 0.03, M_HOLE, segs=20) for i, (hx, hy) in enumerate(HOLES)]
K.join("MountHole_Liners", liner_objs)

# subtle copper traces on the exposed left / top-right strips
trace_objs = []
for i, tx in enumerate((-39.1, -38.55, -38.0)):
    trace_objs.append(sbox(f"Trace_L{i}", (0.26, 23.0, 0.04), (tx, 0.0, PCB_T + 0.01), M_PCB_TRACE))
trace_objs.append(sbox("Trace_T1", (9.5, 0.26, 0.04), (24.25, 8.6, PCB_T + 0.01), M_PCB_TRACE))
trace_objs.append(sbox("Trace_T2", (0.26, 2.2, 0.04), (29.0, 9.8, PCB_T + 0.01), M_PCB_TRACE))
K.join("PCB_Traces", trace_objs)

# 4 gold vias in the top-right area
via_objs = []
for i, vx in enumerate((19.5, 22.0, 24.5, 27.0)):
    via_objs.append(flat_ring(f"Via_Ring_{i}", 0.55, 0.24, vx, 8.6, PCB_T + 0.04, M_GOLD, segs=14))
K.join("PCB_Vias_Gold", via_objs)
via_hole = [flat_disc(f"Via_Hole_{i}", 0.25, vx, 8.6, PCB_T + 0.05, M_HOLE, segs=10) for i, vx in enumerate((19.5, 22.0, 24.5, 27.0))]
K.join("PCB_Vias_Holes", via_hole)

# ───────────────────────────── 2. silkscreen text (stroke font) ─────────────────────────────

silk_v, silk_f = [], []
ZS = PCB_T + 0.04
# left strip (kept clear of the top-left mounting hole at y=12.3..16.7)
add_stroke_text(silk_v, silk_f, "1602 LCD", 1.66, -33.50, 10.30, ZS, stroke=0.22)
add_stroke_text(silk_v, silk_f, "16x2 I2C", 1.25, -33.50, 8.10, ZS, stroke=0.22)
add_stroke_text(silk_v, silk_f, "5V", 1.15, -33.50, 6.30, ZS, stroke=0.22)
# top-right area
add_stroke_text(silk_v, silk_f, "1602A", 2.00, 24.0, 13.70, ZS, stroke=0.21)
add_stroke_text(silk_v, silk_f, "I2C 0x27", 1.30, 24.0, 10.85, ZS, stroke=0.22)
# 16-pin labels 1..16 in the slot between bezel and header
for i in range(16):
    add_stroke_text(silk_v, silk_f, str(i + 1), 0.98, H16_PIN_X0 + H16_PITCH * i, LBL16_Y, ZS, stroke=0.25, spacing=1.0)
# 4-pin I2C labels
for x, label in zip(I2C_XS, ("GND", "VCC", "SDA", "SCL")):
    add_stroke_text(silk_v, silk_f, label, 1.38, x, I2C_LBL_Y, BP_Z1 + 0.035, stroke=0.23)
# backpack corner markings
add_stroke_text(silk_v, silk_f, "I2C", 1.28, 8.4, 16.85, BP_Z1 + 0.035, stroke=0.23)
add_stroke_text(silk_v, silk_f, "0x27", 0.95, 8.4, 15.35, BP_Z1 + 0.035, stroke=0.25)

silk = make_quad_mesh("Silkscreen_Text", silk_v, silk_f, M_SILK)

# ───────────────────────────── 3. bezel + LCD window ─────────────────────────────

bezel = K.box(
    "Bezel_Frame",
    (BEZEL_W, BEZEL_D, BEZEL_Z1 - BEZEL_Z0),
    (0.0, BEZEL_CY, (BEZEL_Z0 + BEZEL_Z1) / 2.0),
    M_BEZEL,
    bevel=0.30,
)
cutter = K.box("cutter", (WIN_W, WIN_D, 2.4), (0.0, WIN_CY, WIN_FLOOR + 1.2), None, bevel=0.0)
K.cut(bezel, cutter)
mod = bezel.modifiers.new("bevel_win", "BEVEL")
mod.width = 0.10 * K.MM
mod.segments = 2
mod.limit_method = "ANGLE"
mod.angle_limit = math.radians(40)
K._apply_modifier(bezel, mod)
K._shade_smooth_by_angle(bezel, 35.0)

# side retention tabs on the bezel
clip_objs = []
for sx in (-1, 1):
    for cy in (-12.6, -1.3):
        clip_objs.append(K.box(f"Bezel_Clip_{sx}_{cy}", (0.50, 3.0, 2.0), (sx * (BEZEL_W / 2.0 + 0.14), cy, 3.3), M_BEZEL, bevel=0.10))
K.join("Bezel_Frame", [bezel] + clip_objs)

# thin silver trim around the window opening on the bezel face
RIM_W, RIM_T = 0.52, 0.10
RIM_Z = BEZEL_Z1 + 0.03
rim_objs = [
    sbox("Rim_Top", (WIN_W + 2 * RIM_W, RIM_W, RIM_T), (0.0, WIN_CY + WIN_D / 2.0 + RIM_W / 2.0, RIM_Z), M_SILVER),
    sbox("Rim_Bot", (WIN_W + 2 * RIM_W, RIM_W, RIM_T), (0.0, WIN_CY - WIN_D / 2.0 - RIM_W / 2.0, RIM_Z), M_SILVER),
    sbox("Rim_L", (RIM_W, WIN_D, RIM_T), (-(WIN_W / 2.0 + RIM_W / 2.0), WIN_CY, RIM_Z), M_SILVER),
    sbox("Rim_R", (RIM_W, WIN_D, RIM_T), (WIN_W / 2.0 + RIM_W / 2.0, WIN_CY, RIM_Z), M_SILVER),
]
K.join("Bezel_SilverRim", rim_objs)

# backlight diffuser (whole window), dark mask frame, brighter active panel
sbox("LCD_Backlight", (WIN_W - 0.10, WIN_D - 0.10, 0.06), (0.0, WIN_CY, WIN_FLOOR + 0.03), M_BACKLIGHT)
sbox("LCD_ActiveMask", (ACT_W + 1.2, ACT_D + 1.2, 0.06), (0.0, ACT_CY, WIN_FLOOR + 0.09), M_MASK)
sbox("LCD_ActiveArea", (ACT_W, ACT_D, 0.06), (0.0, ACT_CY, WIN_FLOOR + 0.145), M_ACTIVE)

# ───────────────────────────── 4. dot-matrix characters (top quads) ─────────────────────────────

col_pitch = ACT_W / 16.0
col_centres = [-(ACT_W / 2.0) + col_pitch * (c + 0.5) for c in range(16)]
row_centres = [ACT_CY + ROW_PITCH / 2.0, ACT_CY - ROW_PITCH / 2.0]  # row 0 = top (+Y)

# unlit 16 x 2 character dot grid (all 5 x 8 dot sites, subtly darker blue)
off_v, off_f = [], []
for r in range(2):
    for c in range(16):
        for gy in range(8):
            for gx in range(5):
                add_quad(off_v, off_f, col_centres[c] + (gx - 2.0) * DOT_PITCH, row_centres[r] + (3.5 - gy) * DOT_PITCH, DOT_SIZE, DOT_SIZE, DOT_Z - 0.025)
make_quad_mesh("LCD_DotGrid", off_v, off_f, M_DOT_OFF)

# lit pixels
px_v, px_f = [], []
dot_count = 0
for r, line in enumerate(LCD_ROWS):
    cy = row_centres[r]
    for c, ch in enumerate(line):
        glyph = DOT_FONT[ch].split("/")
        cx = col_centres[c]
        for gy in range(8):
            for gx in range(5):
                if glyph[gy][gx] == "#":
                    add_quad(px_v, px_f, cx + (gx - 2.0) * DOT_PITCH, cy + (3.5 - gy) * DOT_PITCH, DOT_SIZE, DOT_SIZE, DOT_Z)
                    dot_count += 1
make_quad_mesh("LCD_Pixels", px_v, px_f, M_PIXEL)
print(f"LCD dot count: {dot_count}")

# glass gloss plane over the window
K.plane("LCD_Glass", (WIN_W - 0.10, WIN_D - 0.10), (0.0, WIN_CY, BEZEL_Z1 - 0.08), M_GLASS)

# ───────────────────────────── 5. 16-pin header ─────────────────────────────

K.box(
    "Header16_Base",
    (38.8, H16_Y1 - H16_Y0, H16_TOP - PCB_T),
    (0.0, H16_Y, (PCB_T + H16_TOP) / 2.0),
    M_PLASTIC,
    bevel=0.16,
)

pin_objs = []
for i in range(16):
    x = H16_PIN_X0 + H16_PITCH * i
    pin_objs.append(K.box(f"Header16_Pin_{i + 1:02d}", (0.64, 0.64, H16_PIN_TOP - PCB_T), (x, H16_Y, (PCB_T + H16_PIN_TOP) / 2.0), M_SILVER, bevel=0.07))

# ───────────────────────────── 6. blue I2C backpack (rear top) ─────────────────────────────

BP_CX = (BP_X0 + BP_X1) / 2.0
BP_CY = (BP_Y0 + BP_Y1) / 2.0
bp = rounded_board("Backpack_BluePCB", BP_X1 - BP_X0, BP_Y1 - BP_Y0, BP_Z1 - BP_Z0, 1.2, BP_CX, BP_CY, BP_Z0, M_BP, bevel=0.12, segs=4)

# corner solder pads
pad_objs = []
for px, py in ((BP_X0 + 1.0, BP_Y0 + 0.95), (BP_X1 - 0.7, BP_Y0 + 0.85), (BP_X0 + 1.0, BP_Y1 - 0.85), (BP_X1 - 0.7, BP_Y1 - 0.85)):
    pad_objs.append(flat_disc(f"BP_Pad_{px:.1f}_{py:.1f}", 0.50, px, py, BP_Z1 + 0.03, M_GOLD, segs=14))
K.join("Backpack_Pads", pad_objs)

# --- 4-pin I2C header strip on the rear edge of the backpack ---
K.box(
    "I2C_Header_Base",
    (10.4, I2C_STRIP_Y1 - I2C_STRIP_Y0, I2C_STRIP_TOP - BP_Z1),
    (-12.0, (I2C_STRIP_Y0 + I2C_STRIP_Y1) / 2.0, (BP_Z1 + I2C_STRIP_TOP) / 2.0),
    M_PLASTIC,
    bevel=0.16,
)
for x, label in zip(I2C_XS, ("GND", "VCC", "SDA", "SCL")):
    pin_objs.append(K.box(f"I2C_Pin_{label}", (0.64, 0.64, I2C_PIN_TOP - BP_Z1), (x, I2C_Y, (BP_Z1 + I2C_PIN_TOP) / 2.0), M_SILVER, bevel=0.07))

# --- PCF8574 SOIC-16 chip (gull-wing legs: shoulder + foot) ---
CHIP_X, CHIP_Y = -19.0, 10.90
CHIP_W, CHIP_D, CHIP_H = 10.0, 3.9, 1.45
K.box("PCF8574_Body", (CHIP_W, CHIP_D, CHIP_H), (CHIP_X, CHIP_Y, BP_Z1 + CHIP_H / 2.0), M_CHIP, bevel=0.14)
for side in (-1, 1):
    for i in range(8):
        px = CHIP_X - 4.445 + 1.27 * i
        pin_objs.append(sbox(f"Chip_Shoulder_{side}_{i}", (0.44, 0.62, 0.30), (px, CHIP_Y + side * 2.20, BP_Z1 + 0.36), M_SILVER))
        pin_objs.append(sbox(f"Chip_Foot_{side}_{i}", (0.44, 0.62, 0.20), (px, CHIP_Y + side * 2.62, BP_Z1 + 0.10), M_SILVER))
# pin-1 dot
flat_disc("Chip_Pin1Dot", 0.26, CHIP_X - 3.85, CHIP_Y + 1.20, BP_Z1 + CHIP_H + 0.025, M_SILK_DIM, segs=14)

# chip marking (dim silkscreen)
dim_v, dim_f = [], []
add_stroke_text(dim_v, dim_f, "PCF8574", 1.32, CHIP_X, CHIP_Y - 0.10, BP_Z1 + CHIP_H + 0.025, stroke=0.22, spacing=1.2)
make_quad_mesh("Chip_Marking", dim_v, dim_f, M_SILK_DIM)

# --- blue trim potentiometer with brass screw ---
POT_X, POT_Y = 8.35, 11.35
K.box("TrimPot_Body", (6.6, 6.6, 3.4), (POT_X, POT_Y, BP_Z1 + 1.7), M_POT, bevel=0.28)
K.cyl("TrimPot_Screw", 1.80, 1.0, (POT_X, POT_Y, BP_Z1 + 3.4 + 0.5), M_BRASS, verts=24, bevel=0.10)
slot_objs = [
    sbox("TrimPot_SlotA", (0.42, 3.1, 0.20), (POT_X, POT_Y, BP_Z1 + 4.4 + 0.02), M_HOLE),
    sbox("TrimPot_SlotB", (3.1, 0.42, 0.20), (POT_X, POT_Y, BP_Z1 + 4.4 + 0.02), M_HOLE),
]
K.join("TrimPot_Slots", slot_objs)

# --- 3-pin address jumper with black shunt ---
JMP_X, JMP_Y = -8.4, 10.0
K.box("Jumper_Base", (7.6, 2.5, 1.8), (JMP_X, JMP_Y, BP_Z1 + 0.9), M_PLASTIC, bevel=0.16)
for i, dx in enumerate((-2.54, 0.0, 2.54)):
    pin_objs.append(K.box(f"Jumper_Pin_{i}", (0.64, 0.64, 4.3), (JMP_X + dx, JMP_Y, BP_Z1 + 2.15), M_SILVER, bevel=0.07))
K.box("Jumper_Shunt", (5.1, 2.55, 2.2), (JMP_X - 1.27, JMP_Y, BP_Z1 + 1.8 + 1.1), M_PLASTIC, bevel=0.22)

# --- SMD resistors (black body + silver end caps) ---
chip_objs = []
silver_objs = []
RESISTORS = [(-11.5, 12.70, 3.2), (-7.7, 12.70, 3.2), (-3.9, 12.70, 3.2), (3.25, 16.68, 2.9), (3.25, 14.88, 2.9)]
for i, (rx, ry, rlen) in enumerate(RESISTORS):
    chip_objs.append(K.box(f"R{i + 1}_Body", (rlen - 1.2, 1.5, 0.55), (rx, ry, BP_Z1 + 0.275), M_CHIP, bevel=0.08))
    for s in (-1, 1):
        silver_objs.append(sbox(f"R{i + 1}_Cap{s}", (0.66, 1.54, 0.61), (rx + s * (rlen / 2.0 - 0.33), ry, BP_Z1 + 0.305), M_SILVER))

# --- SOT-23 transistor ---
Q1_X, Q1_Y = 0.2, 12.55
chip_objs.append(K.box("Q1_Body", (2.9, 1.3, 1.05), (Q1_X, Q1_Y, BP_Z1 + 0.525), M_CHIP, bevel=0.10))
for lx, ly in ((Q1_X - 0.95, Q1_Y - 0.85), (Q1_X + 0.95, Q1_Y - 0.85), (Q1_X, Q1_Y + 0.85)):
    silver_objs.append(sbox(f"Q1_Leg_{lx:.2f}_{ly:.2f}", (0.42, 0.80, 0.16), (lx, ly, BP_Z1 + 0.08), M_SILVER))

# --- two tan SMD capacitors + red LED ---
cap_objs = []
for i, cy in enumerate((11.05, 12.85)):
    cap_objs.append(K.box(f"C{i + 1}_Body", (1.30, 1.60, 0.60), (2.9, cy, BP_Z1 + 0.30), M_CAP, bevel=0.08))
    for s in (-1, 1):
        silver_objs.append(sbox(f"C{i + 1}_Cap{s}", (1.34, 0.60, 0.66), (2.9, cy + s * 0.52, BP_Z1 + 0.33), M_SILVER))
K.join("Backpack_SMD_Caps", cap_objs)
K.box("LED_Backpack", (1.6, 0.9, 0.55), (2.9, 9.25, BP_Z1 + 0.275), M_LED, bevel=0.10)

# join small metal / black parts by material
K.join("Metal_Pins_Legs_Caps", pin_objs + silver_objs)
K.join("SMD_Black_Bodies", chip_objs)

# ───────────────────────────── 7. finalize ─────────────────────────────

stats = K.finalize("lcd-16x2-i2c", OUT, expected_bbox_mm=[80, 36, 12], tolerance_mm=2.0)
