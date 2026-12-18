"""Parametric, simulation-aware 3D model kit for Breadbox's 100-part IoT catalog.

Every model built here is exported as a GLB and then re-imported/rendered by
`blender_kit.finalize()`.  Models include named animation nodes so the web
workbench can drive them from live simulator state:

    ANIM_Spin_<X|Y|Z>_*   rotating parts (wheels, motors, fans, pump impellers, shafts)
    ANIM_Horn_*           servo horns / rotating knobs
    ANIM_LED_<Color>*     LED lenses / indicators (emissive in Scene3D)
    ANIM_Vibrate_*        buzzer diaphragms/bodies
    ANIM_Armature_*       relay / solenoid / latch moving parts
    ANIM_Screen*          display surfaces (live canvas texture overlay)
    ANIM_Wave_*           ultrasonic pulse rings
    ANIM_Button*          push-button caps
    ANIM_Sense*           sensor bodies that pulse when the simulation runs

Coordinates follow `blender_kit`: mm inputs, +X right, +Y back, -Y front, +Z up,
base on Z=0, bbox centred X/Y.
"""

from __future__ import annotations

import math
import os
import sys
from typing import Any

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
import blender_kit as K  # noqa: E402

# ───────────────────────────── materials ─────────────────────────────

SILVER = "#C9CCD0"
STEEL = "#8E949C"
GOLD = "#D4A437"
BLACK = "#1A1B1F"
DARK = "#0E1014"
WHITE = "#F1F1EC"
CREAM = "#E7E1D2"
BLUE_TERM = "#1E5BC6"
RED = "#D22B2B"
GREEN = "#22A65A"
YELLOW = "#F2C230"
ORANGE = "#F47A20"
PCB_BLUE = "#1553A0"
PCB_PURPLE = "#5B2A86"
PCB_RED = "#B3232B"
PCB_GREEN = "#1E7A3C"
PCB_BLACK = "#17191D"
PCB_TEAL = "#0B7C85"
PCB_YELLOW = "#D9A514"


def _mat(name, color, metallic=0.0, roughness=0.5, emission=None, emission_strength=0.0, alpha=1.0, coat=0.0):
    return K.mat(name, color, metallic=metallic, roughness=roughness, emission=emission, emission_strength=emission_strength, alpha=alpha, coat=coat)


def M(name, color, **kw):
    return _mat(name, color, **kw)


def metal(name="Metal_Silver"):
    return M(name, SILVER, metallic=0.9, roughness=0.28)


def steel(name="Metal_Steel"):
    return M(name, STEEL, metallic=0.85, roughness=0.35)


def gold(name="Metal_Gold"):
    return M(name, GOLD, metallic=0.9, roughness=0.25)


def black(name="Plastic_Black"):
    return M(name, BLACK, roughness=0.55)


def dark(name="Plastic_Dark"):
    return M(name, DARK, roughness=0.45)


def white(name="Plastic_White"):
    return M(name, WHITE, roughness=0.5)


def silk():
    return M("Silkscreen_White", "#F5F5F0", roughness=0.65)


def pcb_mat(color):
    return M("PCB_Main", color, roughness=0.42, coat=0.18)


def _t(cfg, key, default):
    return cfg.get(key, default)


# ───────────────────────────── generic geometry helpers ─────────────────────────────


def pcb(cfg, w=None, d=None, t=1.6, color=None, name="PCB", holes=True, holes_inset=None, hole_r=1.4):
    w = float(w if w is not None else cfg["bbox"][0])
    d = float(d if d is not None else cfg["bbox"][1])
    color = color or cfg.get("color", PCB_PURPLE)
    board = K.box(name, (w, d, t), (0, 0, t / 2), pcb_mat(color), bevel=min(0.45, t * 0.3))
    if holes:
        inset = holes_inset if holes_inset is not None else max(2.0, min(w, d) * 0.12)
        for sx in (-1, 1):
            for sy in (-1, 1):
                hx, hy = sx * (w / 2 - inset), sy * (d / 2 - inset)
                K.cyl(f"{name}_Hole_{sx}_{sy}", hole_r, 0.06, (hx, hy, t + 0.02), dark("Hole_Dark"), verts=16, bevel=0.0)
                K.ring(f"{name}_Ring_{sx}_{sy}", hole_r + 0.55, hole_r, 0.10, (hx, hy, t + 0.04), gold("Hole_Gold"), verts=18)
    return board


def silk_border(w, d, z, color="#F5F5F0", t=1.6, width=0.22):
    m = M(f"Silk_{color}", color, roughness=0.65)
    K.box("Silk_Top", (w - 1.2, width, 0.06), (0, d / 2 - 0.9, z + 0.03), m, bevel=0.0)
    K.box("Silk_Bottom", (w - 1.2, width, 0.06), (0, -d / 2 + 0.9, z + 0.03), m, bevel=0.0)
    K.box("Silk_Left", (width, d - 1.2, 0.06), (-w / 2 + 0.9, 0, z + 0.03), m, bevel=0.0)
    K.box("Silk_Right", (width, d - 1.2, 0.06), (w / 2 - 0.9, 0, z + 0.03), m, bevel=0.0)


def label(text, size, x, y, z, color="#F5F5F0", rot=(0, 0, 0), extrude=0.04, name=None, bold=False):
    return K.text(name or f"Text_{text[:10]}", text, size, (x, y, z), M(f"Ink_{color}", color, roughness=0.6), rot=rot, extrude=extrude, bold=bold)


def header(prefix, xs, y, z, pin_h=6.0, base_h=2.2, base_size=2.5, pin_r=0.32, vertical=True):
    plastic, pm = black(), metal()
    for i, x in enumerate(xs):
        if vertical:
            K.box(f"{prefix}_Base_{i}", (base_size, base_size, base_h), (x, y, z + base_h / 2), plastic, bevel=0.18)
            K.cyl(f"{prefix}_Pin_{i}", pin_r, pin_h, (x, y, z + base_h + pin_h / 2), pm, verts=8, bevel=0.03)
        else:
            K.box(f"{prefix}_Base_{i}", (base_size, base_size, base_h), (x, y, z + base_h / 2), plastic, bevel=0.18)


def header_xs(n, w, margin=3.0, spacing=None):
    if n <= 1:
        return [0.0]
    span = w - 2 * margin
    if spacing is None:
        spacing = min(2.54, span / (n - 1))
    total = spacing * (n - 1)
    return [-total / 2 + i * spacing for i in range(n)]


def screw_terminal(name, x, y, z, poles=2, color=BLUE_TERM, pitch=5.0, height=10.0, depth=8.0, width=None, entry_side="+x"):
    """Blue screw terminal block with silver slotted screws and wire entries."""
    width = width or (poles * pitch + 2.0)
    m = M(f"Terminal_{color}", color, roughness=0.45, coat=0.2)
    K.box(name, (width, depth, height), (x, y, z + height / 2), m, bevel=0.5)
    for i in range(poles):
        px = x - width / 2 + 1.0 + pitch / 2 + i * pitch
        K.cyl(f"{name}_Screw_{i}", 1.55, 0.5, (px, y, z + height + 0.18), metal("Screw_Silver"), verts=20, bevel=0.1)
        K.box(f"{name}_Slot_{i}", (2.0, 0.35, 0.12), (px, y, z + height + 0.48), dark("Screw_Slot"), bevel=0.0, rot=(0, 0, 25 + i * 35))
        side_x = x + (width / 2 + 0.02 if entry_side == "+x" else -width / 2 - 0.02)
        K.cyl(f"{name}_Entry_{i}", 1.35, 0.3, (side_x, y, z + height * 0.5), dark("Entry_Dark"), rot=(0, 90, 0), verts=16, bevel=0.0)


def chip(name, w, d, h, x, y, z, label_text=None, pins=0, color=BLACK, pin_side="both"):
    m = M(f"Chip_{color}", color, roughness=0.5)
    K.box(name, (w, d, h), (x, y, z + h / 2), m, bevel=min(0.3, h * 0.2))
    if label_text:
        label(label_text, min(1.25, w * 0.22), x, y, z + h + 0.04, "#C9CCD0", extrude=0.03, name=f"{name}_Mark")
    if pins > 0:
        pm = metal("Chip_Pin")
        n = max(2, pins // 2 if pin_side == "both" else pins)
        for side in (-1, 1) if pin_side == "both" else (pin_side,):
            for i in range(n):
                px = x - w * 0.36 + (i / max(1, n - 1)) * w * 0.72
                py = y + side * (d / 2 + 0.45)
                K.box(f"{name}_Pin_{side}_{i}", (0.32, 0.9, 0.18), (px, py, z + 0.09), pm, bevel=0.02)


def trim_pot(name, x, y, z, color=BLUE_TERM, size=5.0):
    m = M(f"Trimpot_{color}", color, roughness=0.45)
    K.box(name, (size, size, size * 0.8), (x, y, z + size * 0.4), m, bevel=0.35)
    K.cyl(f"{name}_Screw", size * 0.28, 0.3, (x, y, z + size * 0.8 + 0.12), gold("Brass_Screw"), verts=18, bevel=0.05)
    K.box(f"{name}_Slot", (size * 0.42, 0.4, 0.1), (x, y, z + size * 0.8 + 0.3), dark("Screw_Slot"), bevel=0.0, rot=(0, 0, 35))


def led_node(name, x, y, z, color_name="Green", color="#22C55E", r=0.9, h=0.9):
    m = M(f"ANIM_LED_{color_name}", color, roughness=0.25, emission=color, emission_strength=0.25, coat=0.4)
    return K.cyl(name, r, h, (x, y, z + h / 2), m, verts=16, bevel=0.25)


def sense_node(name, x, y, z, size=(4, 4, 2), color="#3B82F6"):
    m = M("ANIM_Sense_Mat", color, roughness=0.45)
    return K.box(name, size, (x, y, z + size[2] / 2), m, bevel=0.4)


def screen_plane(name, w, h, x, y, z, rot=(0, 0, 0), color="#0A0F18"):
    m = M("ANIM_Screen_Mat", color, roughness=0.18, coat=0.6)
    return K.plane(name, (w, h), (x, y, z), m, rot=rot)


def button_node(name, x, y, z, r=2.2, h=2.2):
    base = M("Button_Base", "#222428", roughness=0.55)
    K.box(f"{name}_Base", (r * 2.6, r * 2.6, 1.6), (x, y, z + 0.8), base, bevel=0.25)
    capm = M("ANIM_Button_Mat", "#D7D9DD", metallic=0.6, roughness=0.3)
    return K.cyl(name, r, h, (x, y, z + 1.6 + h / 2), capm, verts=24, bevel=0.3)


def wire(name, pts, radius=0.55, color="#D22B2B"):
    """Polyline wire made from short cylinders (pts in mm)."""
    m = M(f"Wire_{color}", color, roughness=0.55)
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        dx, dy, dz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        length = math.sqrt(dx * dx + dy * dy + dz * dz)
        if length < 0.01:
            continue
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
        # Blender cylinder default axis Z; rotate Z to segment direction.
        rx = math.degrees(math.acos(max(-1, min(1, dz / length))))
        rz = math.degrees(math.atan2(dy, dx))
        K.cyl(f"{name}_{i}", radius, length, mid, m, rot=(0, rx, rz), verts=10, bevel=0.05)


def dupont(name, x, y, z, n=3, color=BLACK, rot_z=0):
    m = M(f"Dupont_{color}", color, roughness=0.5)
    K.box(name, (n * 2.54 + 1.0, 2.6, 5.2), (x, y, z + 2.6), m, bevel=0.3, rot=(0, 0, rot_z))
    for i in range(n):
        off = (-n + 1) * 1.27 + i * 2.54
        K.box(f"{name}_Pin_{i}", (0.65, 0.65, 5.5), (x + off * math.cos(math.radians(rot_z)), y + off * math.sin(math.radians(rot_z)), z + 5.2), metal(), bevel=0.05, rot=(0, 0, rot_z))


# ───────────────────────────── sensor builders ─────────────────────────────


def build_sensor_board(cfg):
    w, d, h = cfg["bbox"]
    variant = cfg.get("variant", "generic")
    color = cfg.get("color", PCB_BLUE)
    t = 1.6
    pcb(cfg, w, d, t, color)
    silk_border(w, d, t)
    n = cfg.get("pins", 4)
    xs = header_xs(n, w, margin=3.2)
    y = d / 2 - 2.1
    header("Header", xs, y, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(cfg.get("pin_labels", ["VCC", "GND", "OUT", "AO"][:n])):
        label(pid, min(1.15, 9.0 / max(3, len(pid))), xs[i], y - 2.4, t + 0.08, name=f"PinLabel_{i}")
    label(cfg.get("marking", cfg["name"][:14]), min(2.0, w * 0.09), -w * 0.12, -d * 0.12, t + 0.08, bold=True)
    if variant == "ldr":
        K.cyl("LDR_Disc", 2.3, 1.2, (0, -0.8, t + 0.9), M("LDR_Ceramic", "#E9E2CF", roughness=0.7), verts=24, bevel=0.2)
        for k in range(4):
            K.ring(f"LDR_Trace_{k}", 2.0 - k * 0.4, 1.75 - k * 0.4, 0.08, (0, -0.8, t + 1.55), M("LDR_Trace", "#A33A2A", roughness=0.5), verts=20)
        trim_pot("Trimpot", w / 2 - 4.6, -d / 2 + 3.0, t)
    elif variant == "flame":
        K.cyl("Flame_LED", 2.4, 5.5, (-w * 0.18, -1.0, t + 2.75), M("Flame_LED", "#161616", roughness=0.25, coat=0.5), verts=24, bevel=0.3)
        K.cyl("Flame_LED_Tip", 1.4, 0.4, (-w * 0.18, -1.0, t + 5.6), M("Flame_LED_Tip", "#2A2A2A", roughness=0.2), verts=18, bevel=0.1)
        trim_pot("Trimpot", w / 2 - 4.2, -d / 2 + 3.2, t)
        chip("LM393", 4.2, 3.0, 1.3, 1.0, 1.0, t, pins=8)
    elif variant == "sound":
        K.cyl("Mic_Capsule", 3.3, 4.2, (-w * 0.12, -1.2, t + 2.1), metal("Mic_Metal"), verts=28, bevel=0.25)
        K.cyl("Mic_Top", 2.5, 0.3, (-w * 0.12, -1.2, t + 4.3), dark("Mic_Dark"), verts=24, bevel=0.05)
        trim_pot("Trimpot", w / 2 - 4.2, -d / 2 + 3.2, t)
        chip("LM393", 4.0, 3.0, 1.2, 1.4, 0.8, t, pins=8)
    elif variant == "hall":
        K.box("Hall_TO92", (4.2, 3.2, 4.8), (0, -0.8, t + 2.4), black("Hall_Black"), bevel=0.9)
        label("3144", 1.2, 0, -0.8, t + 4.86, "#D0D0D0")
        for k in (-1.2, 0, 1.2):
            K.cyl(f"Hall_Leg_{k}", 0.25, 2.5, (k, -3.2, t + 1.25), metal(), verts=8, bevel=0.02)
    elif variant == "touch":
        K.box("Touch_Pad", (9.5, 9.5, 0.35), (0, -0.8, t + 0.2), gold("Touch_Copper"), bevel=0.3)
        K.box("Touch_Pad_Inner", (6.8, 6.8, 0.12), (0, -0.8, t + 0.42), M("Touch_Ink", "#B8862B", metallic=0.7, roughness=0.4), bevel=0.2)
        chip("TTP223", 3.6, 2.8, 1.2, 0, 4.0, t, pins=6)
    elif variant == "generic":
        chip("Sensor_IC", 4.2, 4.2, 1.4, 0, -0.6, t, label_text=cfg.get("ic", ""), pins=8)
        trim_pot("Trimpot", w / 2 - 4.4, -d / 2 + 3.2, t)
    led_node("ANIM_LED_Green", w / 2 - 4.0, d / 2 - 5.2, t, "Green", "#22C55E", r=0.8, h=0.8)
    sense_node("ANIM_Sense", -w / 2 + 5.0, -d / 2 + 4.0, t, (4.0, 4.0, 1.2), cfg.get("sense_color", "#3B82F6"))


def build_ir_sensor(cfg):
    w, d, h = cfg["bbox"]
    color = cfg.get("color", PCB_GREEN if cfg.get("variant") == "line" else PCB_BLUE)
    t = 1.6
    pcb(cfg, w, d, t, color)
    silk_border(w, d, t)
    # IR emitter + photodiode pair
    for i, (dx, matc) in enumerate([(-w * 0.22, "#1B1B22"), (w * 0.22, "#24242C")]):
        K.cyl(f"IR_Eye_{i}", 2.4, 5.2, (dx, -d * 0.12, t + 2.6), M(f"IR_{i}", matc, roughness=0.25, coat=0.4), verts=24, bevel=0.35)
        K.cyl(f"IR_Lens_{i}", 1.6, 0.5, (dx, -d * 0.12, t + 5.35), M(f"IR_Lens_{i}", "#3A1A4A", roughness=0.15), verts=20, bevel=0.1)
    trim_pot("Trimpot", w / 2 - 4.4, d / 2 - 4.0, t, size=4.4)
    chip("LM393", 4.2, 3.0, 1.3, 0, d / 2 - 4.8, t, pins=8)
    n = cfg.get("pins", 3)
    xs = header_xs(n, w, margin=4.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(cfg.get("pin_labels", ["VCC", "GND", "OUT"][:n])):
        label(pid, 1.05, xs[i], d / 2 - 3.8, t + 0.08, name=f"PinLabel_{i}")
    label(cfg.get("marking", "IR"), min(1.8, w * 0.08), 0, -d / 2 + 1.8, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.2, -d / 2 + 2.2, t, "Green", "#22C55E", r=0.7, h=0.7)
    sense_node("ANIM_Sense", 0, -d * 0.25, t, (3.6, 2.2, 0.8), "#22D3EE")


def build_pir(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_GREEN)
    silk_border(w, d, t)
    # Fresnel dome
    K.cyl("PIR_Dome_Base", 8.2, 1.2, (0, 1.2, t + 0.6), white("PIR_White"), verts=36, bevel=0.2)
    K.sphere("PIR_Dome", 7.6, (0, 1.2, t + 1.2 + 5.1), M("ANIM_Sense_Dome", "#F2F2EA", roughness=0.35, alpha=0.92), scale=(1, 1, 0.82), segments=32, rings=16)
    for k in range(5):
        K.ring(f"PIR_Rib_{k}", 7.3 - k * 0.15, 7.0 - k * 0.15, 0.16, (0, 1.2, t + 3.2 + k * 0.95), white("PIR_Rib"), verts=32)
    chip("BISS0001", 6.0, 4.0, 1.4, -6.5, -7.0, t, pins=16)
    trim_pot("Trimpot_A", w / 2 - 4.6, -d / 2 + 4.0, t, size=4.6)
    trim_pot("Trimpot_B", w / 2 - 4.6, -d / 2 + 9.4, t, size=4.6)
    xs = header_xs(3, w, margin=4.5)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "OUT", "GND"]):
        label(pid, 1.1, xs[i], d / 2 - 3.7, t + 0.08, name=f"PinLabel_{i}")
    label("HC-SR501", 1.7, -5.5, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Green", -w / 2 + 4.2, -d / 2 + 3.0, t, "Green", "#22C55E", r=0.75, h=0.75)


def build_mq_gas(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    cx, cy = -w * 0.12, 0.2
    # MQ sensor can: metal mesh cylinder + rings + top
    K.cyl("MQ_Can", 7.6, 10.0, (cx, cy, t + 5.2), steel("MQ_Mesh"), verts=36, bevel=0.3)
    for k in range(5):
        K.ring(f"MQ_Band_{k}", 7.85, 7.5, 0.35, (cx, cy, t + 1.6 + k * 2.0), metal("MQ_Band"), verts=36)
    K.cyl("MQ_Top", 7.2, 0.6, (cx, cy, t + 10.4), dark("MQ_Dark"), verts=32, bevel=0.2)
    K.ring("MQ_TopRim", 7.7, 6.6, 0.4, (cx, cy, t + 10.3), metal("MQ_Rim"), verts=36)
    for k in range(6):
        K.box(f"MQ_Pin_{k}", (0.5, 0.5, 2.2), (cx - 3.0 + k * 1.2, cy - 7.6, t + 1.1), metal(), bevel=0.05)
    chip("LM393", 4.2, 3.0, 1.3, w / 2 - 7.0, -d / 2 + 5.5, t, pins=8)
    trim_pot("Trimpot", w / 2 - 4.4, d / 2 - 4.6, t, size=4.6)
    xs = header_xs(4, w, margin=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "DO", "AO"]):
        label(pid, 1.05, xs[i], d / 2 - 3.7, t + 0.08, name=f"PinLabel_{i}")
    label(cfg.get("marking", "MQ-2"), 1.7, -w * 0.08, -d / 2 + 2.2, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", w / 2 - 3.0, -d / 2 + 2.4, t, "Green", "#22C55E", r=0.7, h=0.7)


def build_gy521(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_PURPLE)
    silk_border(w, d, t)
    chip("MPU6050", 4.4, 4.4, 1.2, 0, 0.4, t, label_text="MPU6050", pins=24)
    K.box("GY521_Axis", (3.2, 0.25, 0.08), (0, 0.4, t + 1.28), silk(), bevel=0.0)
    K.box("GY521_Axis2", (0.25, 3.2, 0.08), (0, 0.4, t + 1.28), silk(), bevel=0.0)
    xs = header_xs(8, w, margin=2.2, spacing=2.3)
    header("Header", xs, d / 2 - 1.6, t, pin_h=max(4.5, h - t - 2.0))
    label("GY-521", 1.5, -w * 0.22, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 2.8, -d / 2 + 2.4, t, "Green", "#22C55E", r=0.65, h=0.65)


def build_i2c_sensor(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_PURPLE)
    silk_border(w, d, t)
    variant = cfg.get("variant", "bmp280")
    if variant in ("bmp280", "bme280"):
        K.box("Sensor_Can", (5.2, 4.6, 2.6), (0, 0.0, t + 1.3), metal("Sensor_Lid"), bevel=0.4)
        K.cyl("Sensor_Vent", 0.9, 0.15, (0, 0, t + 2.65), dark("Vent_Dark"), verts=16, bevel=0.0)
    else:
        chip("BH1750", 4.0, 3.6, 1.2, 0, 0, t, label_text="BH1750", pins=6)
        K.box("BH1750_Window", (2.4, 2.4, 0.2), (0, 0, t + 1.3), M("Sensor_Glass", "#203A5A", roughness=0.15, coat=0.7), bevel=0.1)
    xs = header_xs(4, w, margin=3.2)
    header("Header", xs, d / 2 - 1.7, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "SCL", "SDA"]):
        label(pid, 1.0, xs[i], d / 2 - 3.4, t + 0.08, name=f"PinLabel_{i}")
    label(cfg.get("marking", variant.upper()), 1.6, 0, -d / 2 + 2.2, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", w / 2 - 3.0, -d / 2 + 2.6, t, "Green", "#22C55E", r=0.6, h=0.6)
    sense_node("ANIM_Sense", 0, 0, t, (5.0, 4.4, 2.7), "#60A5FA")


def build_tof(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_PURPLE)
    silk_border(w, d, t)
    for i, (dx, col) in enumerate([(-2.6, "#14161B"), (2.6, "#1B2440")]):
        K.box(f"ToF_Window_{i}", (4.2, 5.0, 3.2), (dx, 0.4, t + 1.6), M(f"ToF_Housing_{i}", "#22242A", roughness=0.35), bevel=0.5)
        K.cyl(f"ToF_Lens_{i}", 1.35, 0.25, (dx, 0.4, t + 3.32), M(f"ToF_Lens_{i}", col, roughness=0.12, coat=0.8), verts=20, bevel=0.05)
    xs = header_xs(4, w, margin=3.2)
    header("Header", xs, d / 2 - 1.6, t, pin_h=max(4.5, h - t - 2.0))
    label("VL53L0X", 1.6, 0, -d / 2 + 2.0, t + 0.08, bold=True)
    for i, pid in enumerate(["VCC", "GND", "SCL", "SDA"]):
        label(pid, 0.95, xs[i], d / 2 - 3.2, t + 0.08, name=f"PinLabel_{i}")
    led_node("ANIM_LED_Green", w / 2 - 2.8, -d / 2 + 2.4, t, "Green", "#22C55E", r=0.55, h=0.55)
    sense_node("ANIM_Sense", 0, 0.4, t + 3.25, (7.0, 4.0, 0.6), "#22D3EE")


def build_rfid(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    # square antenna coil traces
    for k in range(3):
        off = 2.4 + k * 1.2
        m = gold("RFID_Antenna")
        K.box(f"Ant_Top_{k}", (w - 2 * off, 0.35, 0.08), (0, d / 2 - off, t + 0.05), m, bevel=0.0)
        K.box(f"Ant_Bot_{k}", (w - 2 * off, 0.35, 0.08), (0, -d / 2 + off, t + 0.05), m, bevel=0.0)
        K.box(f"Ant_L_{k}", (0.35, d - 2 * off, 0.08), (-w / 2 + off, 0, t + 0.05), m, bevel=0.0)
        K.box(f"Ant_R_{k}", (0.35, d - 2 * off, 0.08), (w / 2 - off, 0, t + 0.05), m, bevel=0.0)
    K.cyl("Crystal", 2.0, 1.2, (-7, 6, t + 0.6), metal("Crystal_Metal"), verts=20, bevel=0.2)
    chip("MFRC522", 5.2, 5.2, 1.2, 0, 1.5, t, label_text="MFRC522", pins=32)
    xs = header_xs(8, w, margin=4.0, spacing=2.4)
    header("Header", xs, d / 2 - 2.0, t, pin_h=max(4.5, h - t - 2.0))
    label("RC522", 1.8, 0, -d / 2 + 4.0, t + 0.08, bold=True)
    led_node("ANIM_LED_Red", w / 2 - 4.0, -d / 2 + 3.0, t, "Red", "#EF4444", r=0.7, h=0.7)
    sense_node("ANIM_Sense", 0, 1.5, t, (8.0, 8.0, 1.3), "#F59E0B")


def build_gps(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_GREEN)
    silk_border(w, d, t)
    K.box("GPS_Antenna", (13.5, 13.5, 4.2), (0, 1.0, t + 2.1), M("GPS_Ceramic", "#D7D2C2", roughness=0.55), bevel=0.6)
    K.box("GPS_Antenna_Top", (11.5, 11.5, 0.25), (0, 1.0, t + 4.32), gold("GPS_Patch"), bevel=0.3)
    K.box("GPS_Antenna_Pin", (1.2, 1.2, 0.5), (-4.8, -3.6, t + 4.4), gold("GPS_Pin"), bevel=0.1)
    chip("NEO6M", 5.0, 5.0, 1.2, w / 2 - 7.0, -d / 2 + 6.2, t, label_text="NEO-6M", pins=24)
    xs = header_xs(4, w, margin=3.0)
    header("Header", xs, d / 2 - 1.6, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "TX", "RX"]):
        label(pid, 1.0, xs[i], d / 2 - 3.4, t + 0.08, name=f"PinLabel_{i}")
    label("GY-NEO6MV2", 1.4, 0, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Red", w / 2 - 3.0, -d / 2 + 2.6, t, "Red", "#EF4444", r=0.65, h=0.65)
    sense_node("ANIM_Sense", 0, 1.0, t, (14.0, 14.0, 4.0), "#34D399")


def build_sensor_probe(cfg):
    w, d, h = cfg["bbox"]
    # Stainless probe lying along X with 3-wire cable + Dupont connector
    K.cyl("DS18B20_Probe", 3.0, w * 0.62, (-w * 0.15, 0, h * 0.5), steel("Probe_Steel"), rot=(0, 90, 0), verts=28, bevel=0.35)
    K.cyl("DS18B20_Tip", 2.6, 1.2, (-w * 0.15 - w * 0.31 - 0.3, 0, h * 0.5), steel("Probe_Tip"), rot=(0, 90, 0), verts=28, bevel=0.3)
    K.cyl("DS18B20_Collar", 3.4, 2.2, (-w * 0.15 + w * 0.31 + 1.0, 0, h * 0.5), black("Probe_Collar"), rot=(0, 90, 0), verts=24, bevel=0.3)
    wire("Probe_Wire_R", [(-w * 0.15 + w * 0.31 + 2.0, 0, h * 0.5), (w * 0.34, 0, h * 0.5), (w * 0.40, 0, 2.0)], 0.45, "#D22B2B")
    wire("Probe_Wire_B", [(-w * 0.15 + w * 0.31 + 2.0, 0.8, h * 0.5), (w * 0.35, 0.8, h * 0.5), (w * 0.41, 0.8, 2.0)], 0.45, "#1B1B1F")
    wire("Probe_Wire_Y", [(-w * 0.15 + w * 0.31 + 2.0, -0.8, h * 0.5), (w * 0.36, -0.8, h * 0.5), (w * 0.42, -0.8, 2.0)], 0.45, "#F2C230")
    dupont("Probe_Connector", w * 0.43, 0, 0, n=3, color=BLACK, rot_z=90)
    K.box("ANIM_Sense", (w * 0.25, 3.2, 0.5), (-w * 0.18, 0, h * 0.5 + 2.8), M("ANIM_Sense_Mat", "#3B82F6"), bevel=0.2)


def build_pulse_sensor(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_RED)
    silk_border(w, d, t)
    K.box("MAX30102_Window", (6.2, 4.6, 2.0), (0, 2.0, t + 1.0), M("Pulse_Glass", "#141821", roughness=0.12, coat=0.8), bevel=0.5)
    K.cyl("Pulse_LED1", 0.8, 0.2, (-1.4, 2.0, t + 2.08), M("Pulse_LED_R", "#E11D48", roughness=0.2, emission="#E11D48", emission_strength=0.6), verts=16, bevel=0.0)
    K.cyl("Pulse_LED2", 0.8, 0.2, (1.4, 2.0, t + 2.08), M("Pulse_LED_IR", "#7C3AED", roughness=0.2, emission="#7C3AED", emission_strength=0.6), verts=16, bevel=0.0)
    chip("MAX30102_IC", 4.6, 4.6, 1.2, 0, -4.0, t, pins=14)
    xs = header_xs(6, w, margin=2.2, spacing=2.2)
    header("Header", xs, -d / 2 + 1.8, t, pin_h=max(4.5, h - t - 2.0))
    label("MAX30102", 1.25, 0, -1.2, t + 0.08)
    sense_node("ANIM_Sense", 0, 2.0, t + 2.0, (6.2, 4.6, 0.4), "#FB7185")


def build_fingerprint(cfg):
    w, d, h = cfg["bbox"]
    # black rounded module with circular sensor window
    K.box("FP_Body", (w, d, h * 0.62), (0, 0, h * 0.31), black("FP_Black"), bevel=2.2)
    K.cyl("FP_Bezel", 8.0, 1.6, (0, 0, h * 0.62 + 0.8), metal("FP_Bezel"), verts=36, bevel=0.5)
    K.cyl("FP_Glass", 6.4, 0.5, (0, 0, h * 0.62 + 1.75), M("FP_Glass", "#10131B", roughness=0.12, coat=0.9), verts=36, bevel=0.2)
    K.ring("FP_Ring", 6.9, 6.2, 0.25, (0, 0, h * 0.62 + 2.05), gold("FP_Gold"), verts=36)
    xs = header_xs(4, w, margin=4.0)
    header("Header", xs, d / 2 - 2.4, h * 0.62, pin_h=max(4.0, h - h * 0.62 - 1.8))
    label("R503", 2.0, 0, -d / 2 + 3.0, h * 0.62 + 0.08)
    led_node("ANIM_LED_Blue", w / 2 - 4.0, -d / 2 + 4.0, h * 0.62, "Blue", "#3B82F6", r=0.75, h=0.75)
    sense_node("ANIM_Sense", 0, 0, h * 0.62 + 1.6, (10.0, 10.0, 0.8), "#60A5FA")


def build_hx711(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # load cell bar on front half, HX711 board behind
    K.box("LoadCell_Bar", (w, 11.0, 7.0), (0, -d * 0.26, h * 0.5), metal("LoadCell_Alu"), bevel=0.8)
    K.box("LoadCell_Strain", (8.0, 6.0, 0.3), (-w * 0.18, -d * 0.26, h * 0.5 + 3.65), M("Strain_Gauge", "#C9A227", roughness=0.5), bevel=0.2)
    K.box("LoadCell_Hole1", (3.2, 3.2, 7.2), (-w / 2 + 5.0, -d * 0.26, h * 0.5), dark("Hole_Dark"), bevel=0.6)
    K.box("LoadCell_Hole2", (3.2, 3.2, 7.2), (w / 2 - 5.0, -d * 0.26, h * 0.5), dark("Hole_Dark"), bevel=0.6)
    board = K.box("HX711_PCB", (w * 0.62, d * 0.44, t), (0, d * 0.22, t / 2), pcb_mat(PCB_RED), bevel=0.4)
    chip("HX711", 7.0, 5.0, 1.4, -w * 0.10, d * 0.20, t, label_text="HX711", pins=16)
    xs = header_xs(4, w * 0.5, margin=3.0)
    header("Header", xs, d * 0.22 + 2.0, t, pin_h=5.0)
    for i, pid in enumerate(["VCC", "GND", "DT", "SCK"]):
        label(pid, 1.0, xs[i], d * 0.22, t + 0.08, name=f"PinLabel_{i}")
    label("HX711 + 5kg", 1.5, 0, d * 0.42, t + 0.08)
    sense_node("ANIM_Sense", 0, -d * 0.26, h * 0.5 + 3.65, (9.0, 7.0, 0.4), "#F59E0B")


def build_acs712(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    chip("ACS712", 6.0, 5.0, 1.4, 0, 1.0, t, label_text="ACS712", pins=8)
    screw_terminal("Term_L", -w / 2 + 5.0, 0, t, poles=1, color=BLUE_TERM, height=9.0, depth=8.0, width=8.0, entry_side="-x")
    screw_terminal("Term_R", w / 2 - 5.0, 0, t, poles=1, color=BLUE_TERM, height=9.0, depth=8.0, width=8.0, entry_side="+x")
    xs = header_xs(3, w * 0.5, margin=2.0, spacing=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "OUT"]):
        label(pid, 1.0, xs[i], d / 2 - 3.6, t + 0.08, name=f"PinLabel_{i}")
    label("ACS712 20A", 1.4, 0, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.0, -d / 2 + 3.0, t, "Green", "#22C55E", r=0.65, h=0.65)
    sense_node("ANIM_Sense", 0, 1.0, t, (6.0, 5.0, 1.5), "#F97316")


def build_water_level(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    for i in range(8):
        x = -w * 0.34 + i * (w * 0.68 / 7)
        K.box(f"WL_Trace_{i}", (1.1, d * 0.62, 0.14), (x, -1.0, t + 0.07), gold("WL_Gold"), bevel=0.08)
    xs = header_xs(3, w * 0.3, margin=2.0, spacing=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "S"]):
        label(pid, 1.0, xs[i], d / 2 - 3.6, t + 0.08, name=f"PinLabel_{i}")
    label("WATER LEVEL", 1.5, 0, -d / 2 + 1.8, t + 0.08)
    led_node("ANIM_LED_Blue", w / 2 - 4.0, -d / 2 + 3.6, t, "Blue", "#3B82F6", r=0.65, h=0.65)
    sense_node("ANIM_Sense", 0, -1.0, t + 0.08, (w * 0.7, d * 0.5, 0.2), "#38BDF8")


def build_lm35(cfg):
    w, d, h = cfg["bbox"]
    K.box("LM35_Body", (5.0, 3.6, 5.2), (0, 0, h - 3.0), black("LM35_Black"), bevel=1.4)
    label("LM35", 1.35, 0, 0, h - 0.36, "#D0D0D0")
    for i, dx in enumerate((-1.6, 0, 1.6)):
        K.cyl(f"LM35_Leg_{i}", 0.28, 4.2, (dx, 0, 2.1), metal(), verts=8, bevel=0.04)
    sense_node("ANIM_Sense", 0, 0, h - 0.2, (3.6, 2.4, 0.4), "#F97316")


def build_dht(cfg):
    w, d, h = cfg["bbox"]
    variant = cfg.get("variant", "dht22")
    color = "#1E5FC4" if variant == "dht11" else "#E8EEF2"
    darkc = "#15479A" if variant == "dht11" else "#CBD5DD"
    body = K.box("DHT_Body", (w - 1.0, d - 2.2, h - 1.2), (0, -0.6, (h - 1.2) / 2), M("DHT_Plastic", color, roughness=0.45, coat=0.25), bevel=1.2)
    for r in range(4):
        for c in range(5):
            x = -w * 0.32 + c * (w * 0.64 / 4)
            y = -d * 0.26 + r * (d * 0.46 / 3) - 0.4
            K.box(f"DHT_Vent_{r}_{c}", (w * 0.10, d * 0.075, 0.35), (x, y, h - 1.2 + 0.02), M("DHT_Vent", "#0C1626", roughness=0.7), bevel=0.15)
    label(cfg.get("marking", "DHT22"), 1.9, 0, -d / 2 + 0.35, h - 1.2 + 0.35, "#233040" if variant == "dht22" else "#F0F0EA", rot=(90, 0, 0), extrude=0.05, bold=True)
    xs = header_xs(4, w * 0.55, margin=1.0, spacing=2.54)
    for i, x in enumerate(xs):
        K.cyl(f"DHT_Pin_{i}", 0.28, 2.0, (x, d / 2 - 0.9, 1.5), gold("DHT_Pin"), rot=(90, 0, 0), verts=10, bevel=0.04)
    K.box("ANIM_Sense", (w * 0.55, d * 0.5, 0.2), (0, -0.4, h - 1.24), M("ANIM_Sense_Mat", "#3B82F6"), bevel=0.2)


def build_soil_probe(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # module board on the +X end, two gold fork prongs toward -X
    bx = w * 0.30
    K.box("Soil_PCB", (w * 0.40, d, t), (bx, 0, t / 2), pcb_mat(PCB_BLUE), bevel=0.4)
    for sx, sy in [(-1, -1), (1, -1), (-1, 1), (1, 1)]:
        hx, hy = bx + sx * (w * 0.17), sy * (d / 2 - 2.0)
        K.cyl(f"Soil_Hole_{sx}_{sy}", 1.2, 0.06, (hx, hy, t + 0.02), dark("Hole_Dark"), verts=14, bevel=0.0)
        K.ring(f"Soil_Ring_{sx}_{sy}", 1.7, 1.2, 0.1, (hx, hy, t + 0.04), gold("Hole_Gold"), verts=16)
    for i, y in enumerate((-d * 0.24, d * 0.24)):
        K.box(f"Soil_Prong_{i}", (w * 0.62, 2.8, 0.8), (-w * 0.17, y, 0.6), gold("Soil_Gold"), bevel=0.25)
        K.box(f"Soil_ProngTip_{i}", (5.0, 2.8, 0.8), (-w * 0.44, y, 0.6), gold("Soil_Gold"), bevel=0.25)
    chip("LM393", 4.2, 3.0, 1.3, bx + w * 0.04, 2.0, t, pins=8)
    trim_pot("Trimpot", bx + w * 0.10, -d * 0.26, t, size=4.2)
    xs = header_xs(4, w * 0.34, margin=1.0, spacing=2.6)
    header("Header", [bx + x for x in xs], d / 2 - 2.0, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "DO", "AO"]):
        label(pid, 0.9, bx + xs[i], d / 2 - 3.7, t + 0.08, name=f"PinLabel_{i}")
    label("SOIL", 1.4, bx, -d / 2 + 2.0, t + 0.08)
    led_node("ANIM_LED_Green", bx + w * 0.14, -d / 2 + 3.6, t, "Green", "#22C55E", r=0.6, h=0.6)
    sense_node("ANIM_Sense", -w * 0.17, 0, 1.05, (w * 0.56, d * 0.56, 0.3), "#38BDF8")


# ───────────────────────────── actuator builders ─────────────────────────────


def build_buzzer(cfg):
    w, d, h = cfg["bbox"]
    r = min(w, d) * 0.42
    K.cyl("ANIM_Vibrate_Body", r, h - 2.6, (0, 0, 2.0 + (h - 2.6) / 2), black("Buzzer_Black"), verts=32, bevel=0.4)
    K.cyl("Buzzer_Top", r * 0.82, 0.4, (0, 0, h - 0.2), dark("Buzzer_Top"), verts=28, bevel=0.1)
    K.cyl("Buzzer_Hole", r * 0.24, 0.2, (0, 0, h + 0.04), dark("Buzzer_Hole"), verts=18, bevel=0.0)
    for i, x in enumerate((-r * 0.45, r * 0.45)):
        K.cyl(f"Buzzer_Pin_{i}", 0.35, 3.5, (x, 0, 1.75), metal(), verts=8, bevel=0.04)
    label(cfg.get("marking", "BUZZER"), 1.1, 0, -d / 2 + 0.2, h * 0.45, "#E5E7EB", rot=(90, 0, 0), extrude=0.03)


def build_pump(cfg):
    w, d, h = cfg["bbox"]
    cz = h / 2
    # body along X
    K.cyl("Pump_Body", h * 0.40, w * 0.68, (-w * 0.06, 0, cz), M("Pump_Blue", "#2E6FB7", roughness=0.4, coat=0.2), rot=(0, 90, 0), verts=32, bevel=0.6)
    K.cyl("Pump_Nozzle", h * 0.13, w * 0.22, (w * 0.37, 0, cz + h * 0.12), M("Pump_Nozzle", "#D7DCE2", roughness=0.35), rot=(0, 90, 0), verts=24, bevel=0.3)
    K.cyl("Pump_Intake", h * 0.30, 3.0, (-w * 0.42, 0, cz), dark("Pump_Intake"), rot=(0, 90, 0), verts=28, bevel=0.3)
    # spinning impeller at intake
    imp = K.cyl("ANIM_Spin_X_Impeller", h * 0.22, 1.2, (-w * 0.44, 0, cz), white("Pump_Impeller"), rot=(0, 90, 0), verts=24, bevel=0.2)
    for k in range(4):
        ang = k * math.pi / 2
        K.box(f"ANIM_Spin_X_Blade_{k}", (1.0, h * 0.18, 2.2), (-w * 0.45, math.cos(ang) * h * 0.14, cz + math.sin(ang) * h * 0.14), white("Pump_Impeller"), bevel=0.2, rot=(math.degrees(ang), 0, 0))
    K.cyl("Pump_Base", w * 0.34, 3.0, (-w * 0.04, 0, 1.5), black("Pump_Base"), verts=24, bevel=0.3)
    wire("Pump_Wire_R", [(-w * 0.38, 0, cz - h * 0.22), (-w * 0.42, 2, 1.5), (-w * 0.30, 5, 1.2)], 0.55, "#D22B2B")
    wire("Pump_Wire_B", [(-w * 0.38, 0, cz - h * 0.22), (-w * 0.44, 4, 1.5), (-w * 0.30, 7, 1.2)], 0.55, "#1B1B1F")
    dupont("Pump_Connector", -w * 0.28, 6.2, 0, n=2, color=BLACK)
    sense_node("ANIM_Sense", -w * 0.08, 0, cz + h * 0.38, (w * 0.25, 5.0, 0.4), "#38BDF8")


def _servo_common(cfg, body_w, body_d, body_h, tab_w, color="#1E5FC4"):
    w, d, h = cfg["bbox"]
    z0 = 0.8
    K.box("Servo_Body", (body_w, body_d, body_h), (0, 0, z0 + body_h / 2), M("Servo_Blue", color, roughness=0.35, coat=0.35), bevel=1.4)
    K.box("Servo_Seam", (body_w + 0.3, body_d + 0.3, 0.5), (0, 0, z0 + body_h * 0.42), M("Servo_Seam", "#123F8A", roughness=0.5), bevel=0.2)
    for sx in (-1, 1):
        tx = sx * (body_w / 2 + tab_w / 2 - 0.5)
        K.box(f"Servo_Tab_{sx}", (tab_w, body_d * 0.92, 2.6), (tx, 0, z0 + body_h * 0.78), M("Servo_Blue", color, roughness=0.35, coat=0.35), bevel=0.6)
        K.cyl(f"Servo_TabHole_{sx}", 1.8, 2.8, (tx, 0, z0 + body_h * 0.78), dark("Hole_Dark"), verts=20, bevel=0.0)
    # top gear boss
    boss_z = z0 + body_h + 1.5
    K.cyl("Servo_Boss", body_w * 0.24, 3.0, (0, 0.5, z0 + body_h + 1.5), M("Servo_Boss", color, roughness=0.35, coat=0.35), verts=28, bevel=0.4)
    # 4-arm horn
    horn_z = boss_z + 3.4
    hubm = white("Servo_Horn")
    K.cyl("ANIM_Horn_Hub", body_w * 0.14, 2.0, (0, 0.5, horn_z), hubm, verts=24, bevel=0.4)
    for k in range(4):
        ang = k * 90 + 45
        rad = math.radians(ang)
        ax, ay = math.sin(rad), math.cos(rad)
        arm_len = body_w * 0.55
        K.box(f"ANIM_Horn_Arm_{k}", (3.4, arm_len, 1.6), (ax * arm_len * 0.48, 0.5 + ay * arm_len * 0.48, horn_z), hubm, bevel=0.5, rot=(0, 0, -ang))
        K.cyl(f"Horn_Hole_{k}", 0.8, 1.7, (ax * arm_len * 0.82, 0.5 + ay * arm_len * 0.82, horn_z), dark("Horn_Hole"), verts=12, bevel=0.0)
    K.cyl("Horn_Screw", 1.15, 0.5, (0, 0.5, horn_z + 1.15), metal("Horn_Screw"), verts=18, bevel=0.1)
    K.box("Horn_ScrewSlot", (1.6, 0.25, 0.12), (0, 0.5, horn_z + 1.43), dark("Screw_Slot"), bevel=0.0, rot=(0, 0, 25))
    # screws on top corners
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.cyl(f"Servo_Screw_{sx}_{sy}", 0.8, 0.5, (sx * body_w * 0.34, sy * body_d * 0.30, z0 + body_h + 0.25), metal("Screw_Silver"), verts=12, bevel=0.1)
    label("SG90" if cfg["id"] == "sg90-servo" else "MG996R", body_w * 0.18, 0, -body_d / 2 - 0.05, z0 + body_h * 0.66, "#F0F0EA", rot=(90, 0, 0), extrude=0.04, bold=True)


def build_servo_large(cfg):
    w, d, h = cfg["bbox"]
    _servo_common(cfg, body_w=w * 0.50, body_d=d * 0.50, body_h=h * 0.74, tab_w=w * 0.25, color="#1C4E9C")
    # 3-wire lead + connector
    wire("Servo_Lead_R", [(w * 0.10, d / 2 - 1.0, 4.0), (w * 0.32, d / 2 + 2.5, 2.2), (w * 0.42, d / 2 + 3.0, 2.0)], 0.5, "#D22B2B")
    wire("Servo_Lead_B", [(w * 0.08, d / 2 - 1.0, 4.0), (w * 0.30, d / 2 + 3.2, 1.6), (w * 0.40, d / 2 + 3.6, 1.6)], 0.5, "#1B1B1F")
    wire("Servo_Lead_O", [(w * 0.06, d / 2 - 1.0, 4.0), (w * 0.28, d / 2 + 3.8, 1.2), (w * 0.38, d / 2 + 4.2, 1.2)], 0.5, "#F47A20")
    dupont("Servo_Connector", w * 0.43, d / 2 + 4.4, 0, n=3, color=BLACK, rot_z=90)


def build_stepper_28byj(cfg):
    w, d, h = cfg["bbox"]
    cz = h / 2
    K.cyl("Stepper_Body", d * 0.48, h * 0.68, (0, 0, cz), M("Stepper_Blue", "#2E7BD6", roughness=0.4, coat=0.2), verts=32, bevel=0.8)
    K.cyl("Stepper_Top", d * 0.49, 2.0, (0, 0, h * 0.84 + 1.0), steel("Stepper_Steel"), verts=32, bevel=0.4)
    K.cyl("ANIM_Spin_Z_Shaft", 2.2, 8.0, (0, 0, h - 2.6), white("Stepper_Shaft"), verts=20, bevel=0.3)
    K.box("Stepper_Gear", (7.0, 7.0, 3.0), (0, 0, h - 1.5), white("Stepper_Shaft"), bevel=0.5)
    for sx in (-1, 1):
        K.box(f"Stepper_Tab_{sx}", (4.0, 8.0, 2.0), (sx * min(w, d) * 0.46, 0, 2.0), M("Stepper_Blue", "#2E7BD6", roughness=0.4), bevel=0.3)
    dupont("Stepper_Connector", w * 0.30, d * 0.30, 0, n=5, color="#F1F1EC", rot_z=0)


def build_stepper_nema17(cfg):
    w, d, h = cfg["bbox"]
    K.box("NEMA17_Body", (w * 0.98, d * 0.98, h * 0.68), (0, 0, h * 0.34), black("NEMA_Black"), bevel=1.2)
    K.box("NEMA17_Face", (w * 0.96, d * 0.96, 2.2), (0, 0, h * 0.68 + 1.1), steel("NEMA_Face"), bevel=0.8)
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.cyl(f"NEMA_Screw_{sx}_{sy}", 1.6, 0.8, (sx * w * 0.32, sy * d * 0.32, h * 0.68 + 2.5), metal(), verts=12, bevel=0.1)
    K.cyl("NEMA_Boss", w * 0.13, 2.2, (0, 0, h * 0.68 + 2.9), steel("NEMA_Boss"), verts=28, bevel=0.4)
    K.cyl("ANIM_Spin_Z_Shaft", 2.5, 14.0, (0, 0, h * 0.68 + 9.4), metal("NEMA_Shaft"), verts=18, bevel=0.3)
    dupont("NEMA_Connector", w * 0.30, -d * 0.30, h * 0.36, n=4, color="#F1F1EC", rot_z=0)


def build_solenoid(cfg):
    w, d, h = cfg["bbox"]
    cz = h * 0.55
    K.cyl("Solenoid_Barrel", h * 0.42, w * 0.56, (-w * 0.12, 0, cz), M("Solenoid_Red", "#B3202A", metallic=0.5, roughness=0.35), rot=(0, 90, 0), verts=28, bevel=0.8)
    K.box("Solenoid_Mount", (w * 0.28, d * 0.8, 3.0), (-w * 0.20, 0, 1.5), steel("Solenoid_Mount"), bevel=0.5)
    K.cyl("Solenoid_Front", h * 0.28, 4.0, (w * 0.20, 0, cz), metal("Solenoid_Front"), rot=(0, 90, 0), verts=24, bevel=0.4)
    K.box("ANIM_Armature_Latch", (w * 0.30, 4.0, 4.0), (w * 0.38, 0, cz - 1.0), metal("Solenoid_Latch"), bevel=0.5)
    wire("Solenoid_Wire_R", [(-w * 0.36, 0, cz + h * 0.2), (-w * 0.45, 3, 2.0), (-w * 0.32, 7, 1.4)], 0.55, "#D22B2B")
    wire("Solenoid_Wire_B", [(-w * 0.36, 0, cz - h * 0.2), (-w * 0.46, 5, 2.0), (-w * 0.34, 8, 1.4)], 0.55, "#1B1B1F")


def build_led(cfg):
    w, d, h = cfg["bbox"]
    m = M("ANIM_LED_Red", "#E11D48", roughness=0.2, emission="#E11D48", emission_strength=0.4, coat=0.6, alpha=0.9)
    K.cyl("ANIM_LED_Dome", min(w, d) * 0.40, h * 0.55, (0, 0, h * 0.55), m, verts=28, bevel=0.6)
    K.sphere("ANIM_LED_Tip", min(w, d) * 0.40, (0, 0, h * 0.82), m, scale=(1, 1, 0.55), segments=24, rings=12)
    K.cyl("LED_Rim", min(w, d) * 0.46, 0.5, (0, 0, 0.5), M("LED_Rim", "#7F1D1D", roughness=0.4), verts=28, bevel=0.1)
    for i, x in enumerate((-1.4, 1.4)):
        K.cyl(f"LED_Leg_{i}", 0.28, h * 0.42, (x, 0, h * 0.21), metal(), verts=8, bevel=0.03)


def build_rgb_led(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLACK, holes=False)
    for i, x in enumerate((-w * 0.3, -w * 0.1, w * 0.1, w * 0.3)):
        header(f"Pin_{i}", [x], d / 2 - 1.4, t, pin_h=max(4.0, h - t - 2.0))
    label("RGB", 1.2, 0, -d / 2 + 2.0, t + 0.08)
    # 3 emissive diodes under a clear dome
    for name, dx, col in [("R", -1.4, "#EF4444"), ("G", 0.0, "#22C55E"), ("B", 1.4, "#3B82F6")]:
        led_node(f"ANIM_LED_{name}", dx, -1.0, t, name, col, r=0.75, h=0.9)
    K.sphere("RGB_Dome", 3.2, (0, -1.0, t + 3.8), M("RGB_Dome", "#E8EEF8", roughness=0.1, alpha=0.38, coat=0.8), scale=(1, 1, 1.1), segments=24, rings=12)


def build_led_strip(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    K.box("Strip_PCB", (w, d, t), (0, 0, t / 2), pcb_mat(PCB_BLACK), bevel=0.4)
    n = cfg.get("pixels", 8)
    for i in range(n):
        x = -w * 0.42 + i * (w * 0.84 / max(1, n - 1))
        K.box(f"Pixel_Base_{i}", (5.2, 5.2, 1.6), (x, 0, t + 0.8), white("Pixel_White"), bevel=0.4)
        col = ["#EF4444", "#F59E0B", "#22C55E", "#06B6D4", "#3B82F6", "#8B5CF6", "#EC4899", "#FFFFFF"][i % 8]
        m = M(f"ANIM_LED_RGB_{i}", col, roughness=0.2, emission=col, emission_strength=0.6, coat=0.5)
        K.box(f"ANIM_LED_RGB_{i}", (3.4, 3.4, 1.0), (x, 0, t + 2.0), m, bevel=0.3)
    for i, (x, pid) in enumerate([(-w / 2 + 3.0, "5V"), (-w / 2 + 7.0, "DIN"), (-w / 2 + 11.0, "GND")]):
        K.box(f"Strip_Pad_{i}", (2.4, 3.0, 0.2), (x, -d / 2 + 1.6, t + 0.1), gold("Strip_Pad"), bevel=0.1)
        label(pid, 1.0, x, d / 2 - 1.4, t + 0.08, name=f"PinLabel_{i}")


# ───────────────────────────── drivers ─────────────────────────────


def build_driver_tb6612(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_PURPLE)
    silk_border(w, d, t)
    chip("TB6612", 5.0, 5.0, 1.4, 0, 0, t, label_text="TB6612", pins=24)
    for side in (-1, 1):
        xs = header_xs(7, w, margin=2.2, spacing=2.4)
        header(f"Header_{side}", xs, side * (d / 2 - 1.6), t, pin_h=max(4.0, h - t - 2.0))
    label("TB6612FNG", 1.25, 0, -d / 2 + 2.4, t + 0.08)
    led_node("ANIM_LED_Red", w / 2 - 3.2, d / 2 - 3.0, t, "Red", "#EF4444", r=0.6, h=0.6)


def build_driver_drv8833(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_PURPLE)
    silk_border(w, d, t)
    chip("DRV8833", 4.4, 4.4, 1.2, 0, 0, t, label_text="DRV8833", pins=16)
    for side in (-1, 1):
        xs = header_xs(6, w, margin=2.0, spacing=2.2)
        header(f"Header_{side}", xs, side * (d / 2 - 1.5), t, pin_h=max(4.0, h - t - 2.0))
    label("DRV8833", 1.2, 0, -d / 2 + 2.0, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.0, d / 2 - 2.8, t, "Green", "#22C55E", r=0.55, h=0.55)


def build_driver_l9110s(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    for i, x in enumerate((-w * 0.20, w * 0.20)):
        chip(f"L9110_{i}", 5.2, 5.2, 1.5, x, 0, t, label_text="L9110", pins=16)
    for side in (-1, 1):
        xs = header_xs(4, w, margin=3.0, spacing=2.4)
        header(f"Header_{side}", xs, side * (d / 2 - 1.6), t, pin_h=max(4.0, h - t - 2.0))
    label("L9110S", 1.3, 0, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.0, d / 2 - 2.8, t, "Green", "#22C55E", r=0.55, h=0.55)


def build_driver_uln2003(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    chip("ULN2003", 5.0, 9.5, 1.8, -w * 0.18, 0, t, label_text="ULN2003", pins=16)
    # 5-pin white output connector
    K.box("Stepper_Out", (w * 0.28, 5.0, 5.0), (w * 0.24, -2.0, t + 2.5), white("JST_White"), bevel=0.5)
    for i in range(5):
        x = w * 0.24 - w * 0.10 + i * (w * 0.20 / 4)
        K.cyl(f"Stepper_Out_Pin_{i}", 0.35, 2.2, (x, -2.0, t + 5.6), metal(), verts=8, bevel=0.03)
    xs = header_xs(4, w * 0.42, margin=1.0, spacing=2.6)
    header("Header", xs, d / 2 - 2.0, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["IN1", "IN2", "IN3", "IN4"]):
        label(pid, 0.95, xs[i], d / 2 - 3.7, t + 0.08, name=f"PinLabel_{i}")
    label("ULN2003", 1.4, 0, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Red", w / 2 - 3.0, d / 2 - 3.0, t, "Red", "#EF4444", r=0.6, h=0.6)


def build_driver_pca9685(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    chip("PCA9685", 6.0, 5.0, 1.4, -w * 0.22, 0, t, label_text="PCA9685", pins=28)
    for i in range(16):
        x = -w * 0.30 + i * (w * 0.56 / 15)
        K.box(f"PWM_Base_{i}", (2.4, 2.4, 2.0), (x, d / 2 - 4.0, t + 1.0), black(), bevel=0.15)
        K.cyl(f"PWM_Pin_{i}", 0.28, 5.2, (x, d / 2 - 4.0, t + 4.6), metal(), verts=8, bevel=0.03)
    header("Header", header_xs(6, w * 0.35, margin=2.0, spacing=2.4), -d / 2 + 2.0, t, pin_h=5.0)
    K.cyl("Cap", 2.2, 4.0, (w * 0.28, -d / 2 + 3.5, t + 2.0), M("Cap_Can", "#2A2A2E", metallic=0.6, roughness=0.35), verts=20, bevel=0.3)
    label("PCA9685 16x12-bit PWM", 1.3, 0, -d / 2 + 1.6, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.0, d / 2 - 3.2, t, "Green", "#22C55E", r=0.6, h=0.6)


def build_driver_a4988(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_RED)
    silk_border(w, d, t)
    chip("A4988", 5.0, 5.0, 1.3, 0, 0, t, label_text="A4988", pins=28)
    # tiny heatsink
    K.box("Heatsink_Base", (6.0, 6.0, 1.2), (0, 0, t + 2.4), steel("Heatsink"), bevel=0.2)
    for k in range(5):
        K.box(f"Heatsink_Fin_{k}", (0.6, 5.6, 4.2), (-2.4 + k * 1.2, 0, t + 4.8), steel("Heatsink"), bevel=0.12)
    trim_pot("Trim", w / 2 - 3.2, -d / 2 + 3.0, t, size=3.6)
    for side in (-1, 1):
        xs = header_xs(8, w, margin=1.8, spacing=1.9)
        header(f"Header_{side}", xs, side * (d / 2 - 1.4), t, pin_h=max(4.0, h - t - 2.0))
    label("A4988", 1.1, 0, -d / 2 + 1.8, t + 0.08)
    led_node("ANIM_LED_Red", w / 2 - 2.6, d / 2 - 2.6, t, "Red", "#EF4444", r=0.5, h=0.5)


def build_mosfet_module(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    # TO-220 MOSFET
    K.box("MOSFET_Body", (8.5, 4.5, 9.0), (-w * 0.12, -1.0, t + 4.5), black("MOSFET_Black"), bevel=0.5)
    K.box("MOSFET_Tab", (8.5, 1.0, 9.0), (-w * 0.12, -3.6, t + 4.5), metal("MOSFET_Tab"), bevel=0.2)
    for k in (-2.2, 0, 2.2):
        K.box(f"MOSFET_Leg_{k}", (0.8, 0.4, 5.5), (-w * 0.12 + k, -4.6, t + 3.0), metal(), bevel=0.1)
    screw_terminal("Term", w / 2 - 6.0, 0, t, poles=2, color=BLUE_TERM, height=9.0, depth=8.0, width=11.0)
    xs = header_xs(3, w * 0.4, margin=1.0, spacing=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["SIG", "VIN", "GND"]):
        label(pid, 1.0, xs[i], d / 2 - 3.6, t + 0.08, name=f"PinLabel_{i}")
    label("IRF520", 1.4, 0, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Red", -w / 2 + 4.0, d / 2 - 3.2, t, "Red", "#EF4444", r=0.65, h=0.65)


# ───────────────────────────── displays ─────────────────────────────


def build_display_7seg(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLACK)
    silk_border(w, d, t)
    K.box("Display_Bezel", (w * 0.76, d * 0.64, 3.0), (0, 0, t + 1.5), dark("Bezel_Dark"), bevel=0.5)
    # static "12:34" seven-segment digits under the live canvas overlay
    seg_mat = M("ANIM_LED_Red", "#EF4444", roughness=0.25, emission="#EF4444", emission_strength=0.45)
    digit_map = {
        "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc",
        "5": "afgcd", "6": "afgecd", "7": "abc", "8": "abcdefg",
        "9": "abfgcd", "0": "abcdef",
    }
    seg_defs = {
        "a": (0, 2.5, 2.6, 0.45), "g": (0, 0, 2.6, 0.45), "d": (0, -2.5, 2.6, 0.45),
        "f": (-1.35, 1.25, 0.45, 2.2), "b": (1.35, 1.25, 0.45, 2.2),
        "e": (-1.35, -1.25, 0.45, 2.2), "c": (1.35, -1.25, 0.45, 2.2),
    }
    chars = ["1", "2", ":", "3", "4"]
    scale = w * 0.021
    zc = t + 3.12
    for i, ch in enumerate(chars):
        cx = (i - 2) * w * 0.115
        if ch == ":":
            for yy in (0.9, -0.9):
                K.box(f"Colon_{i}_{yy}", (0.6 * scale, 0.6 * scale, 0.18), (cx, yy * scale, zc), seg_mat, bevel=0.1)
            continue
        for seg in digit_map[ch]:
            dx, dy, sw, sh = seg_defs[seg]
            K.box(f"Seg_{i}_{seg}", (sw * scale, sh * scale, 0.18), (cx + dx * scale, dy * scale, zc), seg_mat, bevel=0.1)
    screen_plane("ANIM_Screen", w * 0.76, d * 0.64, 0, 0, t + 3.24, color="#120607")
    xs = header_xs(4, w, margin=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "DIO", "CLK"]):
        label(pid, 0.9, xs[i], d / 2 - 3.4, t + 0.08, name=f"PinLabel_{i}")
    label("TM1637", 1.3, 0, -d / 2 + 2.0, t + 0.08)


def build_display_matrix(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLACK)
    silk_border(w, d, t)
    K.box("Matrix_Bezel", (w * 0.82, w * 0.82, 3.4), (0, 0.5, t + 1.7), dark("Matrix_Dark"), bevel=0.5)
    screen_plane("ANIM_Screen", w * 0.74, w * 0.74, 0, 0.5, t + 3.44, color="#160606")
    xs = header_xs(5, w, margin=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "DIN", "CS", "CLK"]):
        label(pid, 0.9, xs[i], d / 2 - 3.4, t + 0.08, name=f"PinLabel_{i}")
    label("MAX7219 8x8", 1.3, 0, -d / 2 + 2.0, t + 0.08)


def build_display_tft(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    K.box("TFT_Frame", (w * 0.82, d * 0.74, 4.0), (0, 0.6, t + 2.0), dark("TFT_Dark"), bevel=0.8)
    screen_plane("ANIM_Screen", w * 0.74, d * 0.64, 0, 0.6, t + 4.05, color="#0B1220")
    xs = header_xs(8, w, margin=4.0, spacing=2.6)
    header("Header", xs, d / 2 - 2.0, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "CS", "RST", "DC", "MOSI", "SCK", "LED"]):
        label(pid, 0.85, xs[i], d / 2 - 3.7, t + 0.08, name=f"PinLabel_{i}")
    label("ILI9341 240x320", 1.4, 0, -d / 2 + 2.2, t + 0.08)


def build_lcd20x4(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_GREEN)
    silk_border(w, d, t)
    K.box("LCD_Bezel", (w * 0.90, d * 0.78, 4.5), (0, -1.0, t + 2.25), black("LCD_Bezel"), bevel=0.7)
    K.box("LCD_Window", (w * 0.80, d * 0.60, 0.6), (0, -1.0, t + 4.5), M("LCD_Backlight", "#1A3FA8", roughness=0.25, emission="#16358F", emission_strength=0.25), bevel=0.3)
    screen_plane("ANIM_Screen", w * 0.78, d * 0.58, 0, -1.0, t + 4.84, color="#0D2A78")
    # 4-pin I2C header near top-left
    xs = header_xs(4, w * 0.30, margin=1.0, spacing=2.6)
    header("Header", [x - w * 0.28 for x in xs], d / 2 - 2.0, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["GND", "VCC", "SDA", "SCL"]):
        label(pid, 0.95, (xs[i] - w * 0.28), d / 2 - 3.7, t + 0.08, name=f"PinLabel_{i}")
    label("20x4 LCD", 1.5, w * 0.24, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 4.0, d / 2 - 4.0, t, "Green", "#22C55E", r=0.6, h=0.6)


# ───────────────────────────── communication / power ─────────────────────────────


def build_comm_hc05(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    K.box("HC05_Module", (w * 0.58, d * 0.72, 3.2), (-w * 0.08, 0, t + 1.6), metal("HC05_Shield"), bevel=0.4)
    label("HC-05", 1.7, -w * 0.08, 0, t + 3.24, "#20242A", bold=True)
    for k in range(6):
        K.box(f"HC05_Pad_{k}", (1.2, 1.8, 0.2), (-w * 0.30 + k * 1.8, d * 0.38, t + 0.1), gold("Pad"), bevel=0.05)
    xs = header_xs(6, w, margin=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "TXD", "RXD", "STATE", "KEY"]):
        label(pid, 0.82, xs[i], d / 2 - 3.5, t + 0.08, name=f"PinLabel_{i}")
    led_node("ANIM_LED_Red", w / 2 - 3.4, -d / 2 + 3.0, t, "Red", "#EF4444", r=0.6, h=0.6)
    led_node("ANIM_LED_Blue", w / 2 - 6.0, -d / 2 + 3.0, t, "Blue", "#3B82F6", r=0.6, h=0.6)


def build_comm_sim800l(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_RED)
    silk_border(w, d, t)
    K.box("SIM_Shield", (w * 0.50, d * 0.50, 3.4), (-w * 0.12, 1.0, t + 1.7), metal("SIM_Shield"), bevel=0.4)
    label("SIM800L", 1.25, -w * 0.12, 1.0, t + 3.44, "#20242A", bold=True)
    K.box("SIM_Slot", (w * 0.34, d * 0.16, 1.2), (w * 0.24, -d * 0.28, t + 0.6), steel("SIM_Slot"), bevel=0.2)
    xs = header_xs(6, w, margin=3.0, spacing=2.6)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "TXD", "RXD", "RST", "DTR"]):
        label(pid, 0.78, xs[i], d / 2 - 3.5, t + 0.08, name=f"PinLabel_{i}")
    # spring antenna
    K.cyl("SIM_Antenna", 0.45, 16.0, (-w / 2 + 2.4, 0, t + 8.0), metal("Antenna"), verts=10, bevel=0.05)
    for k in range(6):
        K.ring(f"SIM_Ant_Coil_{k}", 1.3, 0.9, 0.4, (-w / 2 + 2.4, 0, t + 3.0 + k * 2.0), metal("Antenna"), verts=16)
    led_node("ANIM_LED_Blue", w / 2 - 3.2, -d / 2 + 3.2, t, "Blue", "#3B82F6", r=0.6, h=0.6)


def build_comm_nrf24(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    chip("NRF24", 5.0, 5.0, 1.2, 0, 0.5, t, label_text="NRF24L01+", pins=20)
    K.cyl("Crystal", 1.6, 0.9, (-w * 0.28, 0.5, t + 0.5), metal("Crystal"), verts=18, bevel=0.2)
    # meander antenna at +X
    for k in range(4):
        K.box(f"Ant_{k}", (0.35, 7.0, 0.1), (w / 2 - 4.0 + k * 0.8, 0.5, t + 0.07), gold("Antenna"), bevel=0.0)
    xs = header_xs(4, w * 0.45, margin=1.0, spacing=2.4)
    for side in (-1, 1):
        header(f"Header_{side}", [x - w * 0.10 for x in xs], side * (d / 2 - 1.6), t, pin_h=max(4.0, h - t - 2.0))
    label("nRF24L01+", 1.2, 0, -d / 2 + 2.0, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.0, d / 2 - 3.0, t, "Green", "#22C55E", r=0.55, h=0.55)


def build_comm_lora(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    K.box("LoRa_Shield", (w * 0.56, d * 0.62, 3.2), (-w * 0.10, 0.5, t + 1.6), metal("LoRa_Shield"), bevel=0.4)
    label("Ra-02", 1.7, -w * 0.10, 0.5, t + 3.24, "#20242A", bold=True)
    label("SX1278 433MHz", 1.1, -w * 0.10, -2.0, t + 3.24, "#20242A")
    xs = header_xs(4, w * 0.42, margin=1.0, spacing=2.4)
    for side in (-1, 1):
        header(f"Header_{side}", [x - w * 0.12 for x in xs], side * (d / 2 - 1.6), t, pin_h=max(4.0, h - t - 2.0))
    K.cyl("UFL", 1.5, 1.6, (w / 2 - 3.0, 0, t + 0.8), gold("UFL"), verts=18, bevel=0.2)
    wire("LoRa_Antenna", [(w / 2 - 3.0, 0, t + 1.6), (w / 2 - 1.0, 3.0, t + 8.0), (w / 2 - 2.0, 8.0, t + 11.0)], 0.45, "#1B1B1F")
    led_node("ANIM_LED_Green", w / 2 - 3.0, d / 2 - 3.2, t, "Green", "#22C55E", r=0.55, h=0.55)


def build_comm_esp01(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    chip("ESP8266", 5.0, 5.0, 1.2, 0, 2.0, t, label_text="ESP8266", pins=16)
    # PCB antenna at -Y
    for k in range(4):
        K.box(f"ESP01_Ant_{k}", (w * 0.66, 0.4, 0.1), (0, -d / 2 + 2.2 + k * 0.9, t + 0.07), gold("Antenna"), bevel=0.0)
    xs = header_xs(4, w * 0.62, margin=1.0, spacing=2.4)
    for side in (-1, 1):
        header(f"Header_{side}", xs, d / 2 - 2.2 + side * 2.0, t, pin_h=max(4.0, h - t - 2.0))
    label("ESP-01", 1.2, 0, 0.0, t + 0.08)
    led_node("ANIM_LED_Blue", w / 2 - 2.8, d / 2 - 5.6, t, "Blue", "#3B82F6", r=0.5, h=0.5)


def build_usb_ttl(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    # USB-A connector at -X
    K.box("USB_A", (w * 0.30, d * 0.62, 7.0), (-w * 0.34, 0, t + 3.5), metal("USB_Shell"), bevel=0.4)
    K.box("USB_A_Tongue", (w * 0.24, d * 0.42, 1.2), (-w * 0.36, 0, t + 3.5), M("USB_Tongue", "#D7D9DD", roughness=0.5), bevel=0.2)
    chip("CH340", 5.0, 5.0, 1.2, 0, 1.0, t, label_text="CH340G", pins=16)
    xs = header_xs(5, w * 0.42, margin=1.0, spacing=2.4)
    header("Header", [x + w * 0.24 for x in xs], d / 2 - 2.0, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["5V", "3V3", "TXD", "RXD", "GND"]):
        label(pid, 0.85, (xs[i] + w * 0.24), d / 2 - 3.7, t + 0.08, name=f"PinLabel_{i}")
    label("USB-TTL CH340", 1.3, 0, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Red", w / 2 - 3.0, -d / 2 + 3.0, t, "Red", "#EF4444", r=0.6, h=0.6)


def build_power_tp4056(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    K.box("USB_Micro", (w * 0.20, d * 0.46, 3.2), (-w / 2 + 2.0, 0, t + 1.6), metal("USB_Micro"), bevel=0.3)
    chip("TP4056", 4.8, 4.0, 1.2, -1.0, 0.5, t, label_text="TP4056", pins=8)
    chip("DW01", 3.0, 3.0, 1.0, w * 0.16, -1.0, t, pins=6)
    chip("FS8205", 3.0, 3.0, 1.0, w * 0.16, 2.6, t, pins=6)
    for i, (x, pid) in enumerate([(w * 0.30, "B+"), (w * 0.30, "B-"), (w * 0.18, "OUT+"), (w * 0.18, "OUT-")]):
        K.box(f"TP_Pad_{i}", (2.6, 2.6, 0.25), (x, d / 2 - 3.0 - i * 3.2, t + 0.12), gold("Pad"), bevel=0.1)
    led_node("ANIM_LED_Red", w * 0.08, d / 2 - 3.0, t, "Red", "#EF4444", r=0.55, h=0.55)
    led_node("ANIM_LED_Green", w * 0.08, d / 2 - 5.6, t, "Green", "#22C55E", r=0.55, h=0.55)
    label("TP4056", 1.2, 0, -d / 2 + 2.0, t + 0.08)


def build_power_lm2596(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    # big toroid inductor
    K.ring("Inductor", 5.8, 2.2, 4.2, (-w * 0.16, 0, t + 2.1), M("Inductor_Copper", "#B87333", metallic=0.7, roughness=0.35), verts=28)
    chip("LM2596", 6.0, 5.0, 1.6, w * 0.10, 2.0, t, label_text="LM2596S", pins=5)
    chip("SS34", 4.0, 2.6, 1.2, w * 0.10, -3.5, t, pins=2)
    trim_pot("Trim", w * 0.26, 5.5, t, size=4.0)
    screw_terminal("Term_In", -w / 2 + 5.5, 0, t, poles=2, color=BLUE_TERM, height=9.0, depth=8.0, width=11.0, entry_side="-x")
    screw_terminal("Term_Out", w / 2 - 5.5, 0, t, poles=2, color=BLUE_TERM, height=9.0, depth=8.0, width=11.0, entry_side="+x")
    label("IN+ IN-", 1.0, -w / 2 + 5.5, -d / 2 + 1.8, t + 0.08)
    label("OUT+ OUT-", 1.0, w / 2 - 5.5, -d / 2 + 1.8, t + 0.08)
    led_node("ANIM_LED_Green", -w * 0.02, d / 2 - 3.0, t, "Green", "#22C55E", r=0.6, h=0.6)


def build_power_mt3608(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    K.ring("Inductor", 4.4, 1.6, 3.2, (-w * 0.18, 0.5, t + 1.6), M("Inductor_Copper", "#B87333", metallic=0.7, roughness=0.35), verts=24)
    chip("MT3608", 4.6, 4.0, 1.3, w * 0.04, 1.0, t, label_text="MT3608", pins=6)
    chip("SS34", 3.6, 2.2, 1.1, w * 0.04, -3.6, t, pins=2)
    trim_pot("Trim", w * 0.26, 4.6, t, size=3.8)
    for i, (x, pid) in enumerate([(-w * 0.32, "IN+"), (-w * 0.18, "IN-"), (w * 0.18, "OUT+"), (w * 0.32, "OUT-")]):
        K.box(f"Pad_{i}", (2.8, 2.8, 0.25), (x, -d / 2 + 3.0, t + 0.12), gold("Pad"), bevel=0.1)
        label(pid, 0.85, x, -d / 2 + 1.2, t + 0.08, name=f"PinLabel_{i}")
    label("MT3608", 1.2, 0, d / 2 - 2.0, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.0, d / 2 - 3.0, t, "Green", "#22C55E", r=0.55, h=0.55)


def build_power_bbps(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    K.box("Barrel_Jack", (w * 0.20, d * 0.32, 10.0), (-w / 2 + 6.0, 0, t + 5.0), black("Barrel_Black"), bevel=0.8)
    K.cyl("Barrel_Socket", 2.6, 0.4, (-w / 2 + 0.9, 0, t + 5.0), dark("Barrel_Dark"), rot=(0, 90, 0), verts=20, bevel=0.0)
    K.box("USB_Port", (w * 0.16, d * 0.30, 5.0), (w / 2 - 4.0, 0, t + 2.5), metal("USB_Shell"), bevel=0.4)
    for i, x in enumerate((-w * 0.12, w * 0.12)):
        for j, y in enumerate((-d * 0.22, d * 0.22)):
            K.box(f"Rail_Header_{i}_{j}", (w * 0.20, 2.6, 2.4), (x, y, t + 1.2), black(), bevel=0.2)
            for k in range(4):
                K.cyl(f"Rail_Pin_{i}_{j}_{k}", 0.3, 4.5, (x - w * 0.07 + k * w * 0.047, y, t + 4.6), metal(), verts=8, bevel=0.03)
    for i, x in enumerate((-w * 0.12, w * 0.12)):
        K.box(f"Jumper_{i}", (w * 0.12, 3.6, 3.4), (x, 0, t + 2.6), black("Jumper_Black"), bevel=0.3)
    K.cyl("Cap", 2.4, 5.0, (0, d * 0.30, t + 2.5), M("Cap_Can", "#2A2A2E", metallic=0.6, roughness=0.35), verts=20, bevel=0.3)
    label("3.3V / 5V", 1.3, 0, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Red", w * 0.30, d / 2 - 4.0, t, "Red", "#EF4444", r=0.6, h=0.6)


def build_solar_panel(cfg):
    w, d, h = cfg["bbox"]
    K.box("Solar_Frame", (w, d, 3.2), (0, 0, 1.6), steel("Solar_Frame"), bevel=0.8)
    K.box("Solar_Back", (w - 2.5, d - 2.5, 0.8), (0, 0, 3.2), white("Solar_Back"), bevel=0.3)
    for r in range(4):
        for c in range(6):
            x = -w * 0.42 + c * (w * 0.84 / 5)
            y = -d * 0.38 + r * (d * 0.76 / 3)
            K.box(f"Solar_Cell_{r}_{c}", (w * 0.12, d * 0.17, 0.25), (x, y, 3.85), M("Solar_Cell", "#0B1B3F", roughness=0.22, coat=0.6), bevel=0.25)
    wire("Solar_Wire_R", [(w * 0.40, 0, 2.0), (w * 0.46, 3, 2.0), (w * 0.49, 6, 2.0)], 0.55, "#D22B2B")
    wire("Solar_Wire_B", [(w * 0.40, 0, 2.0), (w * 0.46, 5, 2.0), (w * 0.49, 8, 2.0)], 0.55, "#1B1B1F")
    K.box("ANIM_Sense", (w * 0.3, 2.0, 0.3), (0, -d / 2 + 1.0, 4.0), M("ANIM_Sense_Mat", "#3B82F6"), bevel=0.1)


def build_lipo(cfg):
    w, d, h = cfg["bbox"]
    K.box("LiPo_Pouch", (w * 0.82, d * 0.94, h * 0.84), (0, 0, h * 0.42), M("LiPo_Silver", "#C7CDD4", metallic=0.55, roughness=0.38), bevel=1.6)
    K.box("LiPo_Label", (w * 0.52, d * 0.44, 0.15), (-w * 0.06, 0, h * 0.84 + 0.08), M("LiPo_Label", "#1E5BB8", roughness=0.5), bevel=0.2)
    label("3.7V LiPo", 2.0, -w * 0.06, 0, h * 0.84 + 0.18, "#FFFFFF", bold=True)
    label("2000mAh", 1.3, -w * 0.06, -3.5, h * 0.84 + 0.18, "#DCE7F8")
    wire("LiPo_R", [(w * 0.42, 0, h * 0.5), (w * 0.50, 2, h * 0.5), (w * 0.56, 3, h * 0.5)], 0.55, "#D22B2B")
    wire("LiPo_B", [(w * 0.42, 0, h * 0.5), (w * 0.50, 4, h * 0.5), (w * 0.56, 5, h * 0.5)], 0.55, "#1B1B1F")
    dupont("LiPo_JST", w * 0.57, 4.0, h * 0.5 - 2.0, n=2, color="#F1F1EC", rot_z=90)
    K.box("ANIM_Sense", (w * 0.2, d * 0.4, 0.3), (w * 0.22, 0, h * 0.84 + 0.1), M("ANIM_Sense_Mat", "#3B82F6"), bevel=0.1)


def build_battery_9v(cfg):
    w, d, h = cfg["bbox"]
    K.box("Battery_9V", (w, d, h - 2.0), (0, 0, (h - 2.0) / 2), M("Battery_9V", "#1C1F24", roughness=0.5), bevel=1.2)
    K.box("Battery_9V_Label", (w * 0.72, d * 0.7, 0.15), (0, 0, h - 1.95), M("Battery_Label", "#E8B21C", roughness=0.55), bevel=0.2)
    label("9V", 6.0, 0, 0.5, h - 1.84, "#1A1A1A", bold=True)
    label("ALKALINE", 1.4, 0, -5.5, h - 1.84, "#1A1A1A")
    K.cyl("Battery_Plus", 2.5, 2.0, (-8, 0, h - 1.0), metal("Battery_Term"), verts=20, bevel=0.25)
    K.cyl("Battery_Minus", 2.5, 2.0, (8, 0, h - 1.0), metal("Battery_Term"), verts=20, bevel=0.25)
    K.box("ANIM_Sense", (w * 0.3, 2.0, 0.3), (0, d / 2 - 1.0, h - 1.8), M("ANIM_Sense_Mat", "#3B82F6"), bevel=0.1)


def build_battery_pack(cfg):
    w, d, h = cfg["bbox"]
    variant = cfg.get("variant", "2s")
    K.box("Battery_Holder", (w, d, h), (0, 0, h / 2), black("Holder_Black"), bevel=1.2)
    if variant == "2s":
        for i, y in enumerate((-d * 0.20, d * 0.20)):
            K.cyl(f"Cell_{i}", h * 0.36, w * 0.80, (0, y, h * 0.62), M(f"Cell_{i}", "#2D6A4F" if i == 0 else "#1F4E79", roughness=0.35, coat=0.2), rot=(0, 90, 0), verts=28, bevel=0.6)
            K.cyl(f"Cell_Plus_{i}", h * 0.13, 1.0, (w * 0.405, y, h * 0.62), metal(), rot=(0, 90, 0), verts=18, bevel=0.2)
        label("2S 18650 7.4V", 1.8, 0, -d * 0.46, h + 0.06, "#E8E8E2", bold=True)
    else:
        for r in range(2):
            for c in range(2):
                x = -w * 0.23 + c * w * 0.46
                y = -d * 0.22 + r * d * 0.44
                K.cyl(f"AA_{r}_{c}", h * 0.22, w * 0.36, (x, y, h * 0.55), M("AA_Gold", "#C9A227", metallic=0.5, roughness=0.35), rot=(0, 90, 0), verts=20, bevel=0.4)
                K.cyl(f"AA_Tip_{r}_{c}", h * 0.10, 1.2, (x + w * 0.19, y, h * 0.55), metal(), rot=(0, 90, 0), verts=14, bevel=0.15)
        label("4xAA 6V", 1.8, 0, -d * 0.45, h + 0.06, "#E8E8E2", bold=True)
    wire("Pack_R", [(-w * 0.40, d * 0.36, h * 0.5), (-w * 0.44, d * 0.42, h * 0.5), (-w * 0.47, d * 0.40, h * 0.5)], 0.55, "#D22B2B")
    wire("Pack_B", [(-w * 0.40, d * 0.30, h * 0.5), (-w * 0.44, d * 0.30, h * 0.5), (-w * 0.47, d * 0.28, h * 0.5)], 0.55, "#1B1B1F")
    K.box("ANIM_Sense", (w * 0.25, 2.0, 0.3), (0, d / 2 - 1.2, h + 0.1), M("ANIM_Sense_Mat", "#3B82F6"), bevel=0.1)


def build_usb_adapter(cfg):
    w, d, h = cfg["bbox"]
    K.box("Adapter_Body", (w * 0.94, d * 0.76, h * 0.88), (0, -d * 0.05, h * 0.44), white("Adapter_White"), bevel=1.8)
    for i, x in enumerate((-w * 0.16, w * 0.16)):
        K.box(f"Adapter_Prong_{i}", (1.8, d * 0.22, 7.0), (x, d * 0.40, h * 0.52), metal("Prong_Metal"), bevel=0.2)
    K.box("Adapter_USB", (w * 0.34, 2.2, 5.0), (0, -d * 0.44, h * 0.36), metal("USB_Shell"), bevel=0.3)
    label("5V 2A", 2.4, 0, -d * 0.43, h * 0.65, "#1A1A1A", bold=True)
    sense_node("ANIM_Sense", 0, -d * 0.05, h * 0.88, (w * 0.3, 3.0, 0.3), "#3B82F6")


# ───────────────────────────── passives / mechanical ─────────────────────────────


def build_resistor(cfg):
    w, d, h = cfg["bbox"]
    cz = h / 2
    body_len = w * 0.56
    K.cyl("Resistor_Body", min(d, h) * 0.38, body_len, (0, 0, cz), M("Resistor_Beige", "#D8B77A", roughness=0.6), rot=(0, 90, 0), verts=20, bevel=0.5)
    bands = cfg.get("bands", ["#D22B2B", "#D22B2B", "#8B5A2B", "#D4A437"])
    for i, col in enumerate(bands):
        x = -body_len * 0.32 + i * body_len * 0.19
        K.cyl(f"Band_{i}", min(d, h) * 0.40, body_len * 0.07, (x, 0, cz), M(f"Band_{col}", col, roughness=0.5), rot=(0, 90, 0), verts=20, bevel=0.05)
    for sx in (-1, 1):
        K.cyl(f"Lead_{sx}", 0.28, w * 0.24, (sx * w * 0.37, 0, cz), metal(), rot=(0, 90, 0), verts=8, bevel=0.02)


def build_electrolytic(cfg):
    w, d, h = cfg["bbox"]
    r = min(w, d) * 0.42
    cz = h * 0.62
    K.cyl("Cap_Body", r, h * 0.72, (0, 0, cz), M("Cap_Blue", "#1E4E8C", roughness=0.35, coat=0.3), verts=28, bevel=0.5)
    K.cyl("Cap_Top", r * 0.92, 0.3, (0, 0, h * 0.98), metal("Cap_Top"), verts=24, bevel=0.1)
    K.box("Cap_Stripe", (r * 0.35, 0.4, h * 0.68), (-r * 0.55, -r * 0.75, cz), white("Cap_Stripe"), bevel=0.1)
    for i, x in enumerate((-r * 0.35, r * 0.35)):
        K.cyl(f"Cap_Leg_{i}", 0.32, h * 0.30, (x, 0, h * 0.15), metal(), verts=8, bevel=0.03)


def build_ceramic_cap(cfg):
    w, d, h = cfg["bbox"]
    K.cyl("Ceramic_Disc", w * 0.32, 1.4, (0, 0, h * 0.6), M("Ceramic_Orange", "#C97B2A", roughness=0.5), rot=(90, 0, 0), verts=24, bevel=0.3)
    for i, x in enumerate((-w * 0.18, w * 0.18)):
        K.cyl(f"Ceramic_Leg_{i}", 0.28, h * 0.72, (x, 0, h * 0.36), metal(), verts=8, bevel=0.03)


def build_diode(cfg):
    w, d, h = cfg["bbox"]
    cz = h / 2
    K.cyl("Diode_Body", min(d, h) * 0.38, w * 0.46, (0, 0, cz), black("Diode_Black"), rot=(0, 90, 0), verts=20, bevel=0.4)
    K.cyl("Diode_Band", min(d, h) * 0.40, w * 0.06, (w * 0.15, 0, cz), metal("Diode_Band"), rot=(0, 90, 0), verts=20, bevel=0.05)
    for sx in (-1, 1):
        K.cyl(f"Diode_Lead_{sx}", 0.28, w * 0.25, (sx * w * 0.37, 0, cz), metal(), rot=(0, 90, 0), verts=8, bevel=0.02)


def build_transistor(cfg):
    w, d, h = cfg["bbox"]
    K.box("TO92_Body", (w * 0.62, d * 0.62, h * 0.60), (0, 0, h * 0.58), black("TO92_Black"), bevel=1.3)
    label(cfg.get("marking", "BC547"), 1.1, 0, -d * 0.32, h * 0.60, "#D0D0D0", rot=(90, 0, 0))
    for i, x in enumerate((-w * 0.20, 0, w * 0.20)):
        K.cyl(f"TO92_Leg_{i}", 0.28, h * 0.55, (x, 0, h * 0.275), metal(), verts=8, bevel=0.03)


def build_level_shifter(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE, holes=False)
    silk_border(w, d, t)
    for side in (-1, 1):
        xs = header_xs(6, w, margin=2.4, spacing=2.5)
        header(f"Header_{side}", xs, side * (d / 2 - 1.8), t, pin_h=max(4.0, h - t - 2.0))
    for i in range(4):
        x = -w * 0.24 + i * w * 0.16
        chip(f"BSS138_{i}", 2.6, 2.4, 1.0, x, 0, t, pins=3)
        K.box(f"Pullup_{i}", (1.6, 1.0, 0.5), (x + w * 0.05, 3.0, t + 0.25), black("Resistor_Black"), bevel=0.1)
    label("LV", 1.0, -w * 0.30, d / 2 - 3.6, t + 0.08)
    label("HV", 1.0, -w * 0.30, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.0, 0, t, "Green", "#22C55E", r=0.5, h=0.5)


def build_jumper_wires(cfg):
    w, d, h = cfg["bbox"]
    colors = ["#D22B2B", "#F47A20", "#F2C230", "#22A65A", "#1E5BC6", "#8B5CF6"]
    n = len(colors)
    for i, col in enumerate(colors):
        y = -d * 0.44 + i * (d * 0.88 / (n - 1))
        z = h * 0.42 + (i % 3) * h * 0.09
        K.cyl(f"Jumper_Wire_{i}", 0.65, w * 0.90, (0, y, z), M(f"Jumper_{col}", col, roughness=0.55), rot=(0, 90, 0), verts=10, bevel=0.2)
        dupont(f"Jumper_ConnL_{i}", -w * 0.47, y, z - 3.0, n=1, color=BLACK, rot_z=90)
        dupont(f"Jumper_ConnR_{i}", w * 0.47, y, z - 3.0, n=1, color=BLACK, rot_z=90)


def build_breadboard(cfg):
    w, d, h = cfg["bbox"]
    K.box("BB_Body", (w, d, h), (0, 0, h / 2), white("BB_White"), bevel=0.9)
    # centre channel
    K.box("BB_Channel", (w * 0.94, d * 0.10, 0.35), (0, 0, h - 0.15), M("BB_Channel", "#D5D5CE", roughness=0.7), bevel=0.1)
    # tie-point holes
    cols = 30 if cfg.get("variant") == "full" else 16
    rows = 5
    for side in (-1, 1):
        for r in range(rows):
            y = side * (d * 0.11 + r * d * 0.072)
            for c in range(cols):
                x = -w * 0.44 + c * (w * 0.88 / (cols - 1))
                K.box(f"BB_Hole_{side}_{r}_{c}", (0.65, 0.65, 0.10), (x, y, h + 0.02), dark("BB_Hole"), bevel=0.0)
    for side in (-1, 1):
        y = side * d * 0.44
        K.box(f"BB_Rail_R_{side}", (w * 0.9, 0.35, 0.08), (0, y + 0.6, h + 0.04), M("BB_Rail_R", "#D22B2B", roughness=0.6), bevel=0.0)
        K.box(f"BB_Rail_B_{side}", (w * 0.9, 0.35, 0.08), (0, y - 0.6, h + 0.04), M("BB_Rail_B", "#1E5BC6", roughness=0.6), bevel=0.0)
        for c in range(0, cols, 2):
            x = -w * 0.43 + c * (w * 0.86 / (cols - 1))
            K.box(f"BB_RailHole_{side}_{c}", (0.65, 0.65, 0.10), (x, y, h + 0.03), dark("BB_Hole"), bevel=0.0)
    label("BREADBOARD", 1.2, 0, -d / 2 + 1.2, h + 0.05, "#555555")


def build_caster(cfg):
    w, d, h = cfg["bbox"]
    K.box("Caster_Plate", (w * 0.9, d * 0.9, 2.2), (0, 0, h * 0.82), metal("Caster_Metal"), bevel=0.6)
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.cyl(f"Caster_Hole_{sx}_{sy}", 1.3, 2.4, (sx * w * 0.32, sy * d * 0.32, h * 0.82), dark("Hole_Dark"), verts=14, bevel=0.0)
    K.sphere("Caster_Ball", min(w, d) * 0.30, (0, 0, min(w, d) * 0.30), M("Caster_Ball", "#2A2D33", roughness=0.3, coat=0.4), scale=(1, 1, 1), segments=24, rings=14)
    K.cyl("Caster_Collar", min(w, d) * 0.18, 3.0, (0, 0, h * 0.72), steel("Caster_Collar"), verts=24, bevel=0.3)


def build_chassis(cfg):
    w, d, h = cfg["bbox"]
    t = 3.0
    K.box("Chassis_Plate", (w * 0.78, d * 0.98, t), (0, 0, h * 0.45), M("Chassis_Acrylic", "#1B1E25", roughness=0.25, coat=0.5), bevel=1.2)
    for i, (x, y) in enumerate([(-w * 0.22, -d * 0.20), (w * 0.22, -d * 0.20), (-w * 0.22, d * 0.22), (w * 0.22, d * 0.22)]):
        K.cyl(f"Chassis_Cut_{i}", 4.2, t + 0.3, (x, y, h * 0.45), dark("Cut_Dark"), verts=24, bevel=0.0)
    # 2 motors + wheels on sides, caster front
    for side in (-1, 1):
        wx = side * (w / 2 - h * 0.24)
        K.cyl(f"Chassis_Wheel_{side}", h * 0.24, 12.0, (wx, d * 0.16, h * 0.30), M("Chassis_Wheel", "#14161A", roughness=0.65), rot=(90, 0, 0), verts=32, bevel=0.6)
        K.cyl(f"Chassis_Hub_{side}", h * 0.10, 12.6, (wx, d * 0.16, h * 0.30), white("Chassis_Hub"), rot=(90, 0, 0), verts=24, bevel=0.3)
        K.box(f"Chassis_Motor_{side}", (w * 0.16, 14.0, h * 0.16), (side * w * 0.28, d * 0.16, h * 0.40), M("Chassis_Motor", "#E0B400", roughness=0.45), bevel=0.8)
    K.sphere("Chassis_Caster", h * 0.10, (0, -d * 0.36, h * 0.10), M("Chassis_Ball", "#2A2D33", roughness=0.3), segments=20, rings=12)
    for i, (x, y) in enumerate([(-w * 0.28, -d * 0.32), (w * 0.28, -d * 0.32), (-w * 0.28, d * 0.32), (w * 0.28, d * 0.32)]):
        K.cyl(f"Chassis_Standoff_{i}", 2.2, h * 0.52, (x, y, h * 0.72), gold("Standoff"), verts=16, bevel=0.2)


def build_wheel(cfg):
    w, d, h = cfg["bbox"]
    # wheel plane XZ, axle along Y
    cz = h / 2
    K.ring("Wheel_Tyre", h * 0.50, h * 0.37, d * 0.82, (0, 0, cz), M("Wheel_Rubber", "#17191D", roughness=0.72), rot=(90, 0, 0), verts=48)
    for k in range(24):
        ang = 2 * math.pi * k / 24
        K.box(f"Wheel_Tread_{k}", (h * 0.09, d * 0.86, h * 0.07), (math.cos(ang) * h * 0.46, 0, cz + math.sin(ang) * h * 0.46), M("Wheel_Tread", "#22252B", roughness=0.75), bevel=0.25, rot=(0, -math.degrees(ang), 0))
    K.ring("ANIM_Spin_Y_Hub", h * 0.38, h * 0.14, d * 0.55, (0, 0, cz), white("Wheel_Hub"), rot=(90, 0, 0), verts=36)
    for k in range(6):
        ang = 2 * math.pi * k / 6
        K.box(f"ANIM_Spin_Y_Spoke_{k}", (h * 0.10, d * 0.45, h * 0.34), (math.cos(ang) * h * 0.22, 0, cz + math.sin(ang) * h * 0.22), white("Wheel_Hub"), bevel=0.4, rot=(0, -math.degrees(ang), 0))
    K.cyl("ANIM_Spin_Y_Cap", h * 0.08, d * 0.96, (0, 0, cz), metal("Wheel_Cap"), rot=(90, 0, 0), verts=20, bevel=0.3)


def build_potentiometer(cfg):
    w, d, h = cfg["bbox"]
    K.cyl("Pot_Body", min(w, d) * 0.47, h * 0.40, (0, 0, h * 0.34), M("Pot_Blue", "#1E5BC6", roughness=0.45), verts=28, bevel=0.5)
    K.cyl("Pot_Bushing", min(w, d) * 0.22, h * 0.20, (0, 0, h * 0.64), metal("Pot_Bushing"), verts=20, bevel=0.3)
    K.cyl("ANIM_Horn_Knob", min(w, d) * 0.40, h * 0.30, (0, 0, h * 0.82), black("Pot_Knob"), verts=28, bevel=0.6)
    K.box("ANIM_Horn_KnobLine", (min(w, d) * 0.10, min(w, d) * 0.34, 0.2), (0, min(w, d) * 0.18, h * 0.97), white("Pot_Line"), bevel=0.1)
    for i, x in enumerate((-w * 0.22, 0, w * 0.22)):
        K.box(f"Pot_Pin_{i}", (0.9, 0.4, h * 0.30), (x, d * 0.30, h * 0.15), metal(), bevel=0.1)


def build_joystick(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    K.box("Joy_Base", (w * 0.44, d * 0.44, 5.0), (0, 0.5, t + 2.5), black("Joy_Base"), bevel=0.6)
    K.cyl("Joy_Gimbal", 3.0, 3.0, (0, 0.5, t + 5.8), steel("Joy_Gimbal"), verts=24, bevel=0.4)
    K.cyl("ANIM_Horn_Stick", 1.4, 8.0, (0, 0.5, t + 10.0), black("Joy_Stick"), verts=20, bevel=0.4)
    K.cyl("ANIM_Horn_Cap", 4.2, 3.0, (0, 0.5, t + 14.5), black("Joy_Cap"), verts=24, bevel=0.8)
    xs = header_xs(5, w, margin=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["GND", "5V", "VRX", "VRY", "SW"]):
        label(pid, 0.85, xs[i], d / 2 - 3.5, t + 0.08, name=f"PinLabel_{i}")
    label("KY-023", 1.2, -w * 0.28, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.4, -d / 2 + 3.2, t, "Green", "#22C55E", r=0.55, h=0.55)


def build_rotary_encoder(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE)
    silk_border(w, d, t)
    K.box("Encoder_Body", (w * 0.34, d * 0.42, 7.0), (0, 1.0, t + 3.5), steel("Encoder_Metal"), bevel=0.8)
    K.cyl("ANIM_Horn_Knob", w * 0.20, 7.0, (0, 1.0, t + 10.5), black("Encoder_Knob"), verts=28, bevel=0.6)
    xs = header_xs(5, w, margin=3.0)
    header("Header", xs, d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["GND", "VCC", "SW", "DT", "CLK"]):
        label(pid, 0.85, xs[i], d / 2 - 3.5, t + 0.08, name=f"PinLabel_{i}")
    label("KY-040", 1.2, -w * 0.26, -d / 2 + 2.2, t + 0.08)
    led_node("ANIM_LED_Green", w / 2 - 3.4, -d / 2 + 3.2, t, "Green", "#22C55E", r=0.55, h=0.55)


def build_push_button(cfg):
    w, d, h = cfg["bbox"]
    K.box("Tact_Base", (w * 0.62, d * 0.62, 3.4), (0, 0, 2.9), black("Tact_Base"), bevel=0.5)
    K.box("Tact_Top", (w * 0.50, d * 0.50, 0.9), (0, 0, 4.9), steel("Tact_Top"), bevel=0.25)
    # cap sits above the metal cover; button_node base starts at z=4.3
    button_node("ANIM_Button_Cap", 0, 0, 4.25, r=w * 0.21, h=1.75)
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.cyl(f"Tact_Leg_{sx}_{sy}", 0.45, 3.2, (sx * w * 0.42, sy * d * 0.42, 1.6), metal(), verts=8, bevel=0.05)


# ───────────────────────────── boards ─────────────────────────────


def _board_headers(prefix, xs, y, z, pin_h=8.0, base_h=2.4):
    header(prefix, xs, y, z, pin_h=pin_h, base_h=base_h)


def build_board_nano(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_TEAL, holes=True, holes_inset=2.4, hole_r=1.2)
    silk_border(w, d, t)
    K.box("USB_Mini", (w * 0.14, d * 0.42, 5.0), (-w / 2 + 2.0, 0, t + 2.5), metal("USB_Mini"), bevel=0.4)
    chip("ATmega328P", 13.0, 5.2, 2.0, 1.0, 0, t, label_text="ATMEGA328P", pins=28)
    K.box("Crystal", (5.0, 2.2, 1.8), (-w * 0.22, 3.0, t + 0.9), metal("Crystal"), bevel=0.4)
    K.cyl("Reset", 2.2, 1.6, (-w * 0.28, -3.0, t + 0.8), black("Reset"), verts=16, bevel=0.3)
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(15, w, margin=4.0, spacing=2.4), side * (d / 2 - 1.6), t, pin_h=max(5.0, h - t - 2.0))
    label("NANO V3", 2.0, 2.0, -4.0, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", w * 0.30, 4.2, t, "Green", "#22C55E", r=0.6, h=0.6)


def build_board_pico(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_GREEN, holes=True, holes_inset=2.0, hole_r=1.1)
    silk_border(w, d, t)
    K.box("USB_Micro", (w * 0.13, d * 0.38, 4.6), (-w / 2 + 2.0, 0, t + 2.3), metal("USB_Micro"), bevel=0.4)
    chip("RP2040", 5.2, 5.2, 1.3, 1.0, 0.5, t, label_text="RP2040", pins=56)
    K.box("Flash", (4.2, 4.2, 1.2), (-w * 0.14, 2.0, t + 0.6), black("Flash"), bevel=0.2)
    K.cyl("Crystal", 1.8, 0.9, (-w * 0.16, -2.4, t + 0.5), metal("Crystal"), verts=18, bevel=0.2)
    button_node("ANIM_Button_BOOTSEL", 3.0, -3.0, t, r=1.5, h=1.4)
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(20, w, margin=3.5, spacing=2.2), side * (d / 2 - 1.4), t, pin_h=max(4.5, h - t - 2.0), base_h=1.8)
    label("Raspberry Pi Pico", 1.6, 2.0, -4.6, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", -w * 0.20, 0, t, "Green", "#22C55E", r=0.55, h=0.55)


def build_board_nodemcu(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLACK, holes=True, holes_inset=3.0, hole_r=1.5)
    silk_border(w, d, t)
    # ESP-12E module with antenna at +X
    K.box("ESP12_Shield", (w * 0.34, d * 0.62, 3.0), (w * 0.08, 0, t + 1.5), metal("ESP12_Shield"), bevel=0.4)
    label("ESP8266", 1.3, w * 0.08, 0, t + 3.04, "#20242A", bold=True)
    for k in range(5):
        K.box(f"ESP12_Ant_{k}", (0.4, d * 0.52, 0.1), (w * 0.30 + k * 0.9, 0, t + 0.07), gold("Antenna"), bevel=0.0)
    K.box("USB_Micro", (w * 0.13, d * 0.42, 5.0), (-w / 2 + 2.0, 0, t + 2.5), metal("USB_Micro"), bevel=0.4)
    chip("CP2102", 4.8, 4.8, 1.2, -w * 0.24, 2.0, t, label_text="CP2102", pins=28)
    button_node("ANIM_Button_FLASH", -w * 0.34, -d * 0.26, t, r=1.6, h=1.5)
    button_node("ANIM_Button_RST", -w * 0.22, -d * 0.26, t, r=1.6, h=1.5)
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(15, w, margin=4.0, spacing=2.4), side * (d / 2 - 1.6), t, pin_h=max(5.0, h - t - 2.0))
    label("NodeMCU", 2.0, -w * 0.08, -d * 0.36, t + 0.08, bold=True)
    led_node("ANIM_LED_Blue", w * 0.02, d * 0.34, t, "Blue", "#3B82F6", r=0.6, h=0.6)


def build_board_mega(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_TEAL, holes=True, holes_inset=4.0, hole_r=1.8)
    silk_border(w, d, t)
    K.box("USB_B", (w * 0.16, d * 0.26, 10.0), (-w / 2 + 8.5, d * 0.18, t + 5.0), metal("USB_B"), bevel=0.5)
    K.box("Barrel_Jack", (w * 0.10, d * 0.20, 9.0), (-w / 2 + 8.5, -d * 0.20, t + 4.5), black("Barrel_Jack"), bevel=0.6)
    chip("ATmega2560", 14.0, 5.2, 2.0, 0, 0, t, label_text="ATMEGA2560", pins=28)
    chip("ATmega16U2", 5.0, 4.4, 1.2, -w * 0.30, 0, t, label_text="16U2", pins=16)
    K.box("Crystal", (5.0, 2.2, 1.8), -w * 0.14, 0, t + 0.9) if False else K.box("Crystal", (5.0, 2.2, 1.8), (-w * 0.14, 5.0, t + 0.9), metal("Crystal"), bevel=0.4)
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(22, w, margin=7.0, spacing=3.8), side * (d / 2 - 2.0), t, pin_h=max(6.0, h - t - 2.0))
    label("MEGA 2560", 3.2, 8.0, -d * 0.30, t + 0.08, bold=True)
    button_node("ANIM_Button_RESET", -w * 0.40, d * 0.36, t, r=1.9, h=1.8)
    led_node("ANIM_LED_Green", -w * 0.34, -d * 0.38, t, "Green", "#22C55E", r=0.7, h=0.7)


def build_board_sbc(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_GREEN, holes=True, holes_inset=4.0, hole_r=2.0)
    silk_border(w, d, t)
    # 40-pin GPIO double row along +Y edge
    for r in range(2):
        xs = header_xs(20, w, margin=8.0, spacing=2.54)
        header(f"GPIO_{r}", xs, d / 2 - 2.6 - r * 2.54, t, pin_h=max(6.0, h - t - 2.0), base_h=2.2)
    # ports on -X edge
    for i in range(4):
        K.box(f"USB_A_{i}", (w * 0.14, d * 0.14, 6.0), (-w / 2 + 7.0, -d * 0.30 + i * d * 0.15, t + 3.0), metal("USB_Shell"), bevel=0.4)
    K.box("Ethernet", (w * 0.16, d * 0.24, 10.0), (-w / 2 + 8.0, d * 0.30, t + 5.0), metal("Ethernet"), bevel=0.5)
    K.box("HDMI", (w * 0.08, d * 0.22, 4.0), (-w * 0.26, -d / 2 + 6.0, t + 2.0), metal("HDMI"), bevel=0.3)
    K.box("USB_C", (w * 0.10, d * 0.10, 3.4), (w * 0.36, -d / 2 + 6.0, t + 1.7), metal("USB_C"), bevel=0.3)
    chip("BCM_SoC", 8.0, 8.0, 1.4, 0, 0, t, label_text="BCM2712" if cfg.get("variant") == "pi5" else "BCM2711", pins=40)
    K.box("Heatsink", (13.0, 13.0, 4.0), (0, 0, t + 3.5), black("Heatsink"), bevel=0.6)
    for k in range(5):
        K.box(f"Heatsink_Fin_{k}", (1.0, 12.0, 3.0), (-4.8 + k * 2.4, 0, t + 6.8), black("Heatsink"), bevel=0.2)
    K.box("WiFi_Shield", (9.0, 8.0, 2.2), (w * 0.24, d * 0.24, t + 1.1), metal("WiFi_Shield"), bevel=0.4)
    label("Raspberry Pi 5" if cfg.get("variant") == "pi5" else "Raspberry Pi 4", 2.4, 0, -d * 0.34, t + 0.08, bold=True)
    led_node("ANIM_LED_Red", w * 0.28, d * 0.34, t, "Red", "#EF4444", r=0.65, h=0.65)
    led_node("ANIM_LED_Green", w * 0.33, d * 0.34, t, "Green", "#22C55E", r=0.65, h=0.65)


def build_board_uno_r4(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, "#1668B3", holes=True, holes_inset=4.0, hole_r=1.8)
    silk_border(w, d, t)
    K.box("USB_C", (w * 0.14, d * 0.22, 6.0), (-w / 2 + 3.0, d * 0.12, t + 3.0), metal("USB_C"), bevel=0.4)
    K.box("Barrel_Jack", (w * 0.11, d * 0.20, 8.0), (-w / 2 + 3.0, -d * 0.18, t + 4.0), black("Barrel_Jack"), bevel=0.6)
    chip("RA4M1", 8.0, 8.0, 1.3, 2.0, -2.0, t, label_text="RA4M1", pins=40)
    K.box("ESP32_Shield", (12.0, 10.0, 2.8), (w * 0.18, d * 0.10, t + 1.4), metal("ESP32_Shield"), bevel=0.4)
    label("ESP32-S3", 1.1, w * 0.18, d * 0.10, t + 2.84, "#20242A")
    # 12x8 LED matrix
    screen_plane("ANIM_Screen", 13.0, 9.0, -w * 0.10, -d * 0.22, t + 1.2, color="#101820")
    K.box("LEDMatrix_Back", (14.5, 10.5, 1.2), (-w * 0.10, -d * 0.22, t + 0.6), dark("Matrix_Dark"), bevel=0.3)
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(14, w, margin=6.0, spacing=4.4), side * (d / 2 - 1.8), t, pin_h=max(5.5, h - t - 2.0))
    label("UNO R4 WiFi", 2.6, 6.0, d * 0.24, t + 0.08, bold=True)
    button_node("ANIM_Button_RESET", -w * 0.34, d * 0.32, t, r=1.7, h=1.6)
    led_node("ANIM_LED_Green", w * 0.34, -d * 0.36, t, "Green", "#22C55E", r=0.65, h=0.65)


def build_board_esp32cam(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLACK, holes=True, holes_inset=2.6, hole_r=1.3)
    silk_border(w, d, t)
    # camera module
    K.box("Cam_Housing", (w * 0.34, d * 0.44, 7.0), (-w * 0.12, 0, t + 3.5), black("Cam_Housing"), bevel=0.8)
    K.cyl("Cam_Lens", 4.2, 5.0, (-w * 0.12, 0, t + 9.5), black("Cam_Lens"), verts=28, bevel=0.5)
    K.cyl("Cam_Glass", 3.0, 0.4, (-w * 0.12, 0, t + 12.2), M("Cam_Glass", "#1C2B4A", roughness=0.1, coat=0.9), verts=24, bevel=0.1)
    # ESP32-S shield + antenna
    K.box("ESP32S_Shield", (w * 0.26, d * 0.46, 3.0), (w * 0.18, 1.0, t + 1.5), metal("ESP32S_Shield"), bevel=0.4)
    for k in range(4):
        K.box(f"ESP32S_Ant_{k}", (0.35, d * 0.36, 0.1), (w * 0.36 + k * 0.8, 1.0, t + 0.07), gold("Antenna"), bevel=0.0)
    K.box("SD_Slot", (w * 0.24, d * 0.16, 2.0), (w * 0.20, -d * 0.34, t + 1.0), steel("SD_Slot"), bevel=0.2)
    xs = header_xs(4, w * 0.34, margin=1.0, spacing=2.4)
    for r in range(2):
        header(f"Header_{r}", [x + w * 0.10 for x in xs], d / 2 - 2.2 - r * 2.4, t, pin_h=5.0)
    label("ESP32-CAM", 1.4, 0, -d / 2 + 2.2, t + 0.08, bold=True)
    led_node("ANIM_LED_Red", w * 0.34, d * 0.34, t, "Red", "#EF4444", r=0.6, h=0.6)


def build_board_esp32s3(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLACK, holes=True, holes_inset=3.0, hole_r=1.4)
    silk_border(w, d, t)
    K.box("ESP32S3_Shield", (w * 0.30, d * 0.62, 3.2), (w * 0.08, 0, t + 1.6), metal("ESP32S3_Shield"), bevel=0.4)
    label("ESP32-S3-WROOM-1", 1.0, w * 0.08, 0, t + 3.24, "#20242A", bold=True)
    for k in range(5):
        K.box(f"ESP32S3_Ant_{k}", (0.4, d * 0.50, 0.1), (w * 0.29 + k * 0.9, 0, t + 0.07), gold("Antenna"), bevel=0.0)
    for i, y in enumerate((-d * 0.16, d * 0.16)):
        K.box(f"USB_C_{i}", (w * 0.13, d * 0.22, 4.6), (-w / 2 + 2.0, y, t + 2.3), metal("USB_C"), bevel=0.4)
    button_node("ANIM_Button_BOOT", -w * 0.30, 0, t, r=1.7, h=1.6)
    button_node("ANIM_Button_RST", -w * 0.18, 0, t, r=1.7, h=1.6)
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(22, w, margin=4.0, spacing=2.1), side * (d / 2 - 1.5), t, pin_h=max(5.0, h - t - 2.0), base_h=1.9)
    label("ESP32-S3-DevKitC-1", 1.6, 0, -d * 0.36, t + 0.08, bold=True)
    led_node("ANIM_LED_Red", w * 0.02, d * 0.36, t, "Red", "#EF4444", r=0.6, h=0.6)
    led_node("ANIM_LED_Blue", w * 0.08, d * 0.36, t, "Blue", "#3B82F6", r=0.6, h=0.6)


# ───────────────────────────── dispatch ─────────────────────────────

BUILDERS = {
    "sensor_board": build_sensor_board,
    "ir_sensor": build_ir_sensor,
    "pir": build_pir,
    "mq_gas": build_mq_gas,
    "gy521": build_gy521,
    "i2c_sensor": build_i2c_sensor,
    "tof": build_tof,
    "rfid": build_rfid,
    "gps": build_gps,
    "sensor_probe": build_sensor_probe,
    "pulse_sensor": build_pulse_sensor,
    "fingerprint": build_fingerprint,
    "hx711": build_hx711,
    "acs712": build_acs712,
    "water_level": build_water_level,
    "lm35": build_lm35,
    "dht": build_dht,
    "soil_probe": build_soil_probe,
    "buzzer": build_buzzer,
    "pump": build_pump,
    "servo_large": build_servo_large,
    "stepper_28byj": build_stepper_28byj,
    "stepper_nema17": build_stepper_nema17,
    "solenoid": build_solenoid,
    "led": build_led,
    "rgb_led": build_rgb_led,
    "led_strip": build_led_strip,
    "driver_tb6612": build_driver_tb6612,
    "driver_drv8833": build_driver_drv8833,
    "driver_l9110s": build_driver_l9110s,
    "driver_uln2003": build_driver_uln2003,
    "driver_pca9685": build_driver_pca9685,
    "driver_a4988": build_driver_a4988,
    "mosfet_module": build_mosfet_module,
    "display_7seg": build_display_7seg,
    "display_matrix": build_display_matrix,
    "display_tft": build_display_tft,
    "lcd20x4": build_lcd20x4,
    "comm_hc05": build_comm_hc05,
    "comm_sim800l": build_comm_sim800l,
    "comm_nrf24": build_comm_nrf24,
    "comm_lora": build_comm_lora,
    "comm_esp01": build_comm_esp01,
    "usb_ttl": build_usb_ttl,
    "power_tp4056": build_power_tp4056,
    "power_lm2596": build_power_lm2596,
    "power_mt3608": build_power_mt3608,
    "power_bbps": build_power_bbps,
    "solar_panel": build_solar_panel,
    "lipo": build_lipo,
    "battery_9v": build_battery_9v,
    "battery_pack": build_battery_pack,
    "usb_adapter": build_usb_adapter,
    "resistor": build_resistor,
    "electrolytic": build_electrolytic,
    "ceramic_cap": build_ceramic_cap,
    "diode": build_diode,
    "transistor": build_transistor,
    "level_shifter": build_level_shifter,
    "jumper_wires": build_jumper_wires,
    "breadboard": build_breadboard,
    "caster": build_caster,
    "chassis": build_chassis,
    "wheel": build_wheel,
    "potentiometer": build_potentiometer,
    "joystick": build_joystick,
    "rotary_encoder": build_rotary_encoder,
    "push_button": build_push_button,
    "board_nano": build_board_nano,
    "board_pico": build_board_pico,
    "board_nodemcu": build_board_nodemcu,
    "board_mega": build_board_mega,
    "board_sbc": build_board_sbc,
    "board_uno_r4": build_board_uno_r4,
    "board_esp32cam": build_board_esp32cam,
    "board_esp32s3": build_board_esp32s3,
}


def build(cfg: dict[str, Any]) -> None:
    """Build one model from its manifest config into the current (reset) scene."""
    arch = cfg["archetype"]
    fn = BUILDERS.get(arch)
    if fn is None:
        raise KeyError(f"Unknown archetype {arch!r} for {cfg.get('id')}")
    fn(cfg)
    # Normalise every model: bbox centred on X/Y, base on Z=0.
    objs = [o for o in bpy.data.collections[K.MODEL_COLLECTION].objects if o.type == "MESH"]
    if objs:
        bpy.context.view_layer.update()
        mn, mx = K._scene_bbox(objs)
        dx, dy, dz = -(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z
        for o in objs:
            o.location.x += dx
            o.location.y += dy
            o.location.z += dz
        bpy.context.view_layer.update()
