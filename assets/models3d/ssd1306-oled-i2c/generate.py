#!/usr/bin/env python3
"""Breadbox 3D model — 0.96" OLED I2C display module (SSD1306, 128x64).

Catalog id: ssd1306-oled-i2c
Units: helper dims in mm, +X right, +Y back, -Y front, +Z up, PCB base on Z=0.

Run:  blender -b --python assets/models3d/ssd1306-oled-i2c/generate.py
"""
from __future__ import annotations

import math
import os
import sys

import bpy
import bmesh

sys.path.insert(0, "/home/sumanth/breadbox/assets/models3d/_lib")
import blender_kit as K  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = HERE
MM = K.MM

# ───────────────────────────── materials ─────────────────────────────

M_PCB = M_TRACE = M_SILK = M_BEZEL = M_GLASS = None
M_PIX_CYAN = M_PIX_WHITE = M_PIX_DIM = None
M_FPC = M_GOLD = M_PLASTIC = M_PIN = M_IC = M_CAP = M_TERM = None


def init_materials():
    """Create named materials AFTER K.reset_scene() (which wipes the data-blocks)."""
    global M_PCB, M_TRACE, M_SILK, M_BEZEL, M_GLASS, M_PIX_CYAN, M_PIX_WHITE, M_PIX_DIM
    global M_FPC, M_GOLD, M_PLASTIC, M_PIN, M_IC, M_CAP, M_TERM
    M_PCB = K.mat("PCB_Blue", "#1544B8", roughness=0.45, coat=0.12)
    M_TRACE = K.mat("PCB_Trace", "#2F66DA", roughness=0.34)
    M_SILK = K.mat("Silkscreen_White", "#F2F4EE", roughness=0.62)
    M_BEZEL = K.mat("Bezel_Silver", "#C6CAD0", metallic=0.92, roughness=0.26)
    M_GLASS = K.mat("Glass_Black", "#04060A", roughness=0.07, coat=0.85, ior=1.52)
    M_PIX_CYAN = K.mat("OLED_Pixel_Cyan", "#63F3FF", roughness=0.4, emission="#5CEFFF", emission_strength=3.4)
    M_PIX_WHITE = K.mat("OLED_Pixel_White", "#F2FDFF", roughness=0.4, emission="#EAFBFF", emission_strength=3.8)
    M_PIX_DIM = K.mat("OLED_Pixel_Dim", "#2FB9DA", roughness=0.4, emission="#2FB9DA", emission_strength=0.95)
    M_FPC = K.mat("FPC_Polyimide", "#C46A1C", roughness=0.34, coat=0.2)
    M_GOLD = K.mat("FPC_Gold", "#F0C050", metallic=0.95, roughness=0.24)
    M_PLASTIC = K.mat("Header_Plastic", "#0B0B0D", roughness=0.55)
    M_PIN = K.mat("Pin_Silver", "#D6D9DD", metallic=0.95, roughness=0.22)
    M_IC = K.mat("IC_Epoxy_Black", "#101013", roughness=0.36)
    M_CAP = K.mat("SMD_Cap_Tan", "#C7A26A", roughness=0.45)
    M_TERM = K.mat("SMD_Terminal_Silver", "#D4D6D9", metallic=0.9, roughness=0.25)

# ───────────────────────────── geometry helpers ─────────────────────────────


def new_mesh_obj(name, verts_mm, faces):
    """Create a mesh object (mm coords) linked into the scene, normals recalculated."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(x * MM, y * MM, z * MM) for (x, y, z) in verts_mm], [], faces)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def finish(obj, mat, bevel=0.0, smooth_angle=35.0):
    """Apply material, optional bevel + smooth shading and register for export."""
    return K._finish_primitive(obj, mat, bevel, None, smooth_angle)


def rounded_prism(name, w, d, r, z0, z1, seg=8):
    """Rounded-corner rectangular prism (mm) with corner radius r, z0..z1."""
    hw, hd = w / 2.0, d / 2.0
    pts = []
    corners = (
        (hw - r, hd - r, 0.0),
        (-(hw - r), hd - r, 90.0),
        (-(hw - r), -(hd - r), 180.0),
        (hw - r, -(hd - r), 270.0),
    )
    for cx, cy, a0 in corners:
        for i in range(seg + 1):
            a = math.radians(a0 + 90.0 * i / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    n = len(pts)
    verts = [(x, y, z0) for x, y in pts] + [(x, y, z1) for x, y in pts]
    faces = [tuple(range(n - 1, -1, -1)), tuple(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    return new_mesh_obj(name, verts, faces)


# ───────────────────────────── PCB ─────────────────────────────

PCB_W = 27.0
PCB_D = 27.0
PCB_T = 1.6
HOLE_R = 1.25
HOLE_POS = 11.45
CORNER_R = 1.5


def build_pcb():
    pcb = rounded_prism("PCB", PCB_W, PCB_D, CORNER_R, 0.0, PCB_T, seg=8)
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.hole(pcb, sx * HOLE_POS, sy * HOLE_POS, HOLE_R, z_center=PCB_T / 2.0, depth=6.0, verts=20)
    finish(pcb, M_PCB, bevel=0.12, smooth_angle=35.0)
    # Boolean cutters leave an empty material slot on the PCB mesh (the GLB exported the
    # board with NO material in the interrupted run) — force every face to the blue PCB material.
    pcb.data.materials.clear()
    pcb_mat = M_PCB
    pcb.data.materials.append(pcb_mat)
    for poly in pcb.data.polygons:
        poly.material_index = 0
    # thin HASL rings around the mounting holes (joined into one mesh to keep the GLB light)
    rings = []
    for i, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        rings.append(K.ring(
            f"MH{i+1}_Ring", outer_radius=1.62, inner_radius=HOLE_R + 0.03, depth=0.06,
            loc=(sx * HOLE_POS, sy * HOLE_POS, PCB_T + 0.03), material=M_PIN, verts=24, bevel=0.0,
        ))
    K.join("MH_Rings", rings)


def pcb_trace(name, x0, y0, x1, y1, w=0.26):
    """Flat raised copper trace on the top of the PCB (0.02 mm proud)."""
    if abs(x1 - x0) >= abs(y1 - y0):
        L = abs(x1 - x0) + w
        K.box(name, (L, w, 0.02), ((x0 + x1) / 2.0, (y0 + y1) / 2.0, PCB_T + 0.01), M_TRACE, bevel=0.0)
    else:
        L = abs(y1 - y0) + w
        K.box(name, (w, L, 0.02), ((x0 + x1) / 2.0, (y0 + y1) / 2.0, PCB_T + 0.01), M_TRACE, bevel=0.0)


def pcb_via(name, x, y):
    K.cyl(name, 0.21, 0.06, (x, y, PCB_T + 0.03), M_GOLD, verts=14, bevel=0.0)


# ───────────────────────────── header ─────────────────────────────

PIN_XS = (-9.0, -3.0, 3.0, 9.0)
PIN_Y = 13.6
PIN_TOP = 5.75


def build_header():
    # black plastic strip (overhangs the +Y edge by 1.05 mm, like the real module)
    K.box("J1_Header_Plastic", (20.3, 2.0, 1.8), (0.0, 13.55, PCB_T + 0.9), M_PLASTIC, bevel=0.2)
    # small moulded pin separators / chamfer lines (subtle raised pads between pins)
    for i in range(3):
        xm = (PIN_XS[i] + PIN_XS[i + 1]) / 2.0
        K.box(f"J1_Header_Notch_{i+1}", (0.5, 1.9, 0.12), (xm, 13.55, PCB_T + 1.84), M_PLASTIC, bevel=0.04)
    for i, px in enumerate(PIN_XS):
        z0, z1 = 0.3, PIN_TOP
        K.box(
            f"J1_Pin_{i+1}", (0.64, 0.64, z1 - z0), (px, PIN_Y, (z0 + z1) / 2.0),
            M_PIN, bevel=0.07, smooth_angle=35.0,
        )


# ───────────────────────────── display glass + bezel ─────────────────────────────

GLASS_CX, GLASS_CY = 0.0, -1.0
GLASS_W, GLASS_D, GLASS_T = 26.0, 14.0, 1.4
BEZEL_Z0 = PCB_T
BEZEL_Z1 = PCB_T + 0.55
GLASS_Z0 = BEZEL_Z1 - 0.1
GLASS_Z1 = GLASS_Z0 + GLASS_T
PIXEL_Z = GLASS_Z1 + 0.022


def build_display_hardware():
    # thin silver bezel frame under the glass
    K.box(
        "Bezel_Frame", (GLASS_W + 0.6, GLASS_D + 0.6, BEZEL_Z1 - BEZEL_Z0),
        (GLASS_CX, GLASS_CY, (BEZEL_Z0 + BEZEL_Z1) / 2.0), M_BEZEL, bevel=0.2,
    )
    # dark glossy glass panel
    K.box(
        "Glass_Panel", (GLASS_W, GLASS_D, GLASS_T),
        (GLASS_CX, GLASS_CY, (GLASS_Z0 + GLASS_Z1) / 2.0), M_GLASS, bevel=0.16, smooth_angle=30.0,
    )
    # thin black gasket shadow line just inside the bezel (adds depth around glass)
    K.box(
        "Glass_Seal", (GLASS_W - 0.6, GLASS_D - 0.6, 0.12),
        (GLASS_CX, GLASS_CY, GLASS_Z0 + 0.02), M_IC, bevel=0.02,
    )


# ───────────────────────────── OLED pixel canvas (128 x 64) ─────────────────────────────

FONT = {
    "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
    "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "6": ["01110", "10000", "10000", "11110", "10001", "10001", "01110"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    "D": ["11100", "10010", "10001", "10001", "10001", "10010", "11100"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    ".": ["00", "00", "00", "00", "00", "11", "11"],
    "x": ["00000", "00000", "10001", "01010", "00100", "01010", "10001"],
    " ": ["000", "000", "000", "000", "000", "000", "000"],
}


def text_width(s, scale=1, spacing=1):
    return sum((len(FONT[ch][0]) + spacing) for ch in s) * scale - spacing * scale


def add_text(cv, layer, s, c, r, scale=1, spacing=1):
    """Draw 5x7 bitmap text onto the 128x64 canvas; returns column after last glyph."""
    cx = c
    for ch in s:
        g = FONT[ch]
        w = len(g[0])
        for ry, row in enumerate(g):
            run = None
            for i in range(w + 1):
                bit = i < w and row[i] == "1"
                if bit and run is None:
                    run = i
                elif not bit and run is not None:
                    cv.append((layer, cx + run * scale, r + ry * scale, (i - run) * scale, scale))
                    run = None
        cx += (w + spacing) * scale
    return cx - spacing * scale


def build_screen():
    cv = []
    # ── status bar (1x) ──
    add_text(cv, "dim", "SSD1306", 5, 2, 1)
    w = text_width("I2C 0x3C", 1)
    add_text(cv, "dim", "I2C 0x3C", 123 - w, 2, 1)
    cv.append(("dim", 4, 11, 120, 1))
    # ── hero title (2x) ──
    w = text_width("BREADBOX", 2)
    add_text(cv, "white", "BREADBOX", (128 - w) // 2, 14, 2)
    # ── temperature readout (2x) ──
    add_text(cv, "cyan", "24.6 C", 15, 33, 2)
    # thermometer icon
    cx = 102
    cv.append(("white", cx - 3, 28, 6, 15))
    cv.append(("cyan", cx - 1, 30, 2, 13))
    for roff, wid in ((0, 6), (1, 8), (2, 10), (3, 10), (4, 10), (5, 8), (6, 6)):
        cv.append(("cyan", cx - wid // 2, 42 + roff, wid, 1))
    for rr in (31, 35, 39):
        cv.append(("white", cx + 5, rr, 3, 1))
    # ── separator ──
    cv.append(("dim", 4, 51, 120, 1))
    # ── footer: resolution text + signal bars ──
    add_text(cv, "cyan", "128x64 OLED", 5, 55, 1)
    heights = [4, 8, 6, 10, 7, 12, 9, 6]
    bx = 123 - (8 * 3 + 7 * 2)
    for i, h in enumerate(heights):
        layer = "white" if h == max(heights) else "cyan"
        cv.append((layer, bx + i * 5, 62 - h, 3, h))

    mats = {"cyan": M_PIX_CYAN, "white": M_PIX_WHITE, "dim": M_PIX_DIM}
    pitch = 0.1875  # 24 mm / 128 px
    x_left = -12.0  # active area 24 x 12 mm centred on (0, -1)
    y_top = GLASS_CY + 6.0
    gap = 0.012
    total_quads = 0
    for layer, mat in mats.items():
        verts, faces = [], []
        for (lyr, c, r, wpx, hpx) in cv:
            if lyr != layer:
                continue
            xa = x_left + c * pitch + gap
            xb = x_left + (c + wpx) * pitch - gap
            ya = y_top - r * pitch - gap
            yb = y_top - (r + hpx) * pitch + gap
            i = len(verts)
            verts += [(xa, yb, PIXEL_Z), (xb, yb, PIXEL_Z), (xb, ya, PIXEL_Z), (xa, ya, PIXEL_Z)]
            faces.append((i, i + 1, i + 2, i + 3))
        obj = new_mesh_obj(f"OLED_Pixels_{layer}", verts, faces)
        finish(obj, mat, bevel=0.0)
        total_quads += len(faces)
    print(f"SCREEN_QUADS {total_quads}")


# ───────────────────────────── FPC ribbon ─────────────────────────────


def fpc_path():
    """Centreline of the polyimide ribbon in the (y, z) plane: glass top -> fold -> PCB."""
    t = 0.17
    z_top = GLASS_Z1 + 0.008 + t / 2.0
    z_land = PCB_T + 0.008 + t / 2.0
    y0 = 5.05
    y_a, r = 6.25, 0.72
    z_b = z_top - r
    y_b = y_a + r
    z_c = z_land + r
    y_end = 8.98
    pts = [(y0, z_top), (y_a, z_top)]
    for i in range(1, 7):  # upper bend: +Y -> -Z
        a = math.radians(90.0 * i / 6.0)
        pts.append((y_a + r * math.sin(a), z_b + r * math.cos(a)))
    if z_b - z_c > 1e-4:
        pts.append((y_b, z_c))
    for i in range(1, 7):  # lower bend: -Z -> +Y
        a = math.radians(180.0 + 90.0 * i / 6.0)
        pts.append((y_b + r + r * math.cos(a), z_c + r * math.sin(a)))
    pts.append((y_end, z_land))
    return pts


def path_with_normals(pts):
    out = []
    n = len(pts)
    for i in range(n):
        p0 = pts[max(0, i - 1)]
        p1 = pts[min(n - 1, i + 1)]
        ty, tz = p1[0] - p0[0], p1[1] - p0[1]
        L = math.hypot(ty, tz)
        ty, tz = ty / L, tz / L
        out.append(((pts[i][0], pts[i][1]), (-tz, ty)))  # left normal (outer face of fold)
    return out


def sweep_ribbon(name, pn, xc, width, half_t, mat, bevel=0.0):
    """Sweep a thin strip along the (y,z) path with left normals, extruded along X."""
    n = len(pn)
    xl, xr = xc - width / 2.0, xc + width / 2.0
    verts = []
    # vertex layout: for side in (L, R): for i: inner, outer
    for x in (xl, xr):
        for (p, nrm) in pn:
            verts.append((x, p[0] - nrm[0] * half_t, p[1] - nrm[1] * half_t))
            verts.append((x, p[0] + nrm[0] * half_t, p[1] + nrm[1] * half_t))

    def idx(side, i, outer):
        return side * n * 2 + i * 2 + (1 if outer else 0)

    faces = []
    for i in range(n - 1):
        faces.append((idx(0, i, True), idx(1, i, True), idx(1, i + 1, True), idx(0, i + 1, True)))  # outer
        faces.append((idx(0, i, False), idx(0, i + 1, False), idx(1, i + 1, False), idx(1, i, False)))  # inner
        faces.append((idx(0, i, False), idx(0, i, True), idx(0, i + 1, True), idx(0, i + 1, False)))  # left edge
        faces.append((idx(1, i, True), idx(1, i, False), idx(1, i + 1, False), idx(1, i + 1, True)))  # right edge
    faces.append((idx(0, 0, False), idx(1, 0, False), idx(1, 0, True), idx(0, 0, True)))
    faces.append((idx(0, n - 1, True), idx(1, n - 1, True), idx(1, n - 1, False), idx(0, n - 1, False)))
    obj = new_mesh_obj(name, verts, faces)
    return finish(obj, mat, bevel=bevel, smooth_angle=42.0)


def build_fpc():
    pts = fpc_path()
    pn = path_with_normals(pts)
    sweep_ribbon("FPC_Ribbon", pn, 0.0, 12.0, 0.085, M_FPC)
    # fine gold traces on the outer face of the ribbon (10 lines, 1 mm pitch)
    t_off = 0.085 + 0.03
    trace_pn = []
    for (p, nrm) in pn:
        trace_pn.append(((p[0] + nrm[0] * t_off, p[1] + nrm[1] * t_off), nrm))
    trace_objs = []
    for k in range(10):
        xc = -4.5 + k * 1.0
        o = sweep_ribbon(f"FPC_Trace_{k+1}", trace_pn, xc, 0.2, 0.02, M_GOLD)
        trace_objs.append(o)
    K.join("FPC_Gold_Traces", trace_objs)
    # slightly wider stiffener band at the glass bond end
    pn_band = []
    for i, (p, nrm) in enumerate(pn[:5]):
        pn_band.append(((p[0], p[1] + nrm[1] * 0.002), nrm))
    # (kept simple: a thin darker polyimide stiffener strip across the fold start)
    K.box("FPC_Stiffener", (11.6, 0.55, 0.06), (0.0, 5.65, GLASS_Z1 + 0.115), M_FPC, bevel=0.02)


# ───────────────────────────── components ─────────────────────────────


def smd_chip(name, x, y, rot, body_mat, L=1.6, W=0.8, H=0.5):
    a = math.radians(rot)
    c, s = math.cos(a), math.sin(a)

    def rp(dx, dy):
        return (x + dx * c - dy * s, y + dx * s + dy * c)

    K.box(f"{name}_Body", (L - 0.3, W, H), (x, y, PCB_T + H / 2.0), body_mat, bevel=0.07, rot=(0, 0, rot))
    for sgn in (-1, 1):
        px, py = rp(sgn * (L / 2.0 - 0.2), 0.0)
        K.box(
            f"{name}_Term{sgn}", (0.4, W + 0.05, H + 0.05), (px, py, PCB_T + (H + 0.05) / 2.0),
            M_TERM, bevel=0.06, rot=(0, 0, rot),
        )


def build_components():
    # ── SSD1306 driver IC (QFN/SOIC-style black package) on the right of the ribbon ──
    ic_x, ic_y, ic_w, ic_d, ic_h = 8.2, 8.8, 3.0, 3.6, 0.9
    K.box("U1_SSD1306", (ic_w, ic_d, ic_h), (ic_x, ic_y, PCB_T + ic_h / 2.0), M_IC, bevel=0.13)
    for side in (-1, 1):
        for k in range(6):
            py = ic_y + (k - 2.5) * 0.55
            K.box(
                f"U1_Pin_{'L' if side < 0 else 'R'}{k+1}", (0.46, 0.3, 0.16),
                (ic_x + side * (ic_w / 2.0 + 0.2), py, PCB_T + 0.08), M_TERM, bevel=0.04,
            )
    K.cyl("U1_Pin1_Dot", 0.2, 0.03, (ic_x - ic_w / 2.0 + 0.5, ic_y + ic_d / 2.0 - 0.5, PCB_T + ic_h + 0.006), M_BEZEL, verts=14, bevel=0.0)

    # ── 3.3 V LDO (SOT-23-5) on the left of the ribbon ──
    ldo_x, ldo_y = -8.2, 7.5
    K.box("U2_LDO_3V3", (2.9, 1.6, 1.0), (ldo_x, ldo_y, PCB_T + 0.5), M_IC, bevel=0.11)
    for k, px in enumerate((-1.0, 0.0, 1.0)):
        K.box(f"U2_Pin_B{k+1}", (0.4, 0.5, 0.15), (ldo_x + px, ldo_y - 0.8 - 0.25, PCB_T + 0.075), M_TERM, bevel=0.04)
    for k, px in enumerate((-0.5, 0.5)):
        K.box(f"U2_Pin_T{k+1}", (0.4, 0.5, 0.15), (ldo_x + px, ldo_y + 0.8 + 0.25, PCB_T + 0.075), M_TERM, bevel=0.04)

    # ── SMD passives (0603 caps + resistors) ──
    smd_chip("C1", -8.9, 9.5, 0, M_CAP)
    smd_chip("R1", -7.2, 9.5, 90, M_IC)
    smd_chip("C2", -8.6, 10.7, 0, M_CAP)
    smd_chip("C3", 6.85, 11.1, 0, M_CAP)
    smd_chip("R2", 8.35, 6.55, 0, M_IC)
    smd_chip("C4", 9.95, 6.55, 90, M_CAP)

    # ── PCB traces + vias ──
    pcb_trace("T_VCC", -3.0, 12.55, -3.0, 9.42)
    pcb_trace("T_VCC_R", -6.05, 9.42, -3.0, 9.42)
    pcb_trace("T_SCL", 3.0, 12.55, 3.0, 9.62)
    pcb_trace("T_SCL_R", 3.0, 9.62, 6.05, 9.62)
    pcb_trace("T_SDA", 9.0, 12.55, 9.0, 10.62)
    pcb_trace("T_GND", -9.0, 12.55, -9.0, 11.12)
    pcb_trace("T_LDO", -8.7, 8.85, -8.7, 9.12)
    pcb_trace("T_IC_FPC", 6.06, 8.35, 6.52, 8.35)
    pcb_via("V1", -6.6, 11.35)
    pcb_via("V2", 6.6, 10.95)
    pcb_via("V3", -10.1, 8.6)
    pcb_via("V4", 10.5, 9.2)


# ───────────────────────────── silkscreen ─────────────────────────────


def silk(name, body, size, x, y, bold=True, res=2):
    """Low-poly extruded silkscreen text (curve resolution 2 instead of the default 12
    keeps the glyph meshes ~4x lighter so the GLB stays inside the 700 KB budget)."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = body
    curve.size = size * MM
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = 0.04 * MM
    curve.resolution_u = res
    curve.offset = (0.018 * MM) if bold else 0.0
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = (x * MM, y * MM, (PCB_T + 0.08) * MM)
    obj.data.materials.append(M_SILK)
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return K._register(obj)


def build_silkscreen():
    parts = []
    # title between FPC landing and header
    parts.append(silk("Silk_Title", "0.96 OLED", 2.0, 0.0, 10.25))
    # pin labels, just under each header pin
    for label, px in (("GND", -8.0), ("VCC", -2.85), ("SCL", 2.85), ("SDA", 8.0)):
        parts.append(silk(f"Silk_Pin_{label}", label, 1.4, px, 11.95))
    # bottom band (clear between the two lower mounting holes)
    parts.append(silk("Silk_Bottom", "I2C 128x64", 2.0, 0.0, -9.6))
    parts.append(silk("Silk_Volt", "3.3V LOGIC", 1.3, 0.0, -11.65))
    # small pin-1 triangle mark next to GND label
    verts = [(-10.15, 12.4, PCB_T + 0.08), (-9.7, 12.4, PCB_T + 0.08), (-9.92, 12.05, PCB_T + 0.08)]
    mark = new_mesh_obj("Silk_Pin1_Mark", verts, [(0, 1, 2)])
    finish(mark, M_SILK, bevel=0.0)
    parts.append(mark)
    K.join("Silkscreen", parts)


# ───────────────────────────── build ─────────────────────────────


def main():
    K.reset_scene()
    init_materials()
    build_pcb()
    build_header()
    build_display_hardware()
    build_screen()
    build_fpc()
    build_components()
    build_silkscreen()
    stats = K.finalize("ssd1306-oled-i2c", OUT, expected_bbox_mm=[27, 27, 4], tolerance_mm=2.0)
    return stats


if __name__ == "__main__":
    main()
