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


# ═════════════════════════════════════════════════════════════════════════════
# WAVE 3 builders (300-component expansion).  Appended section — the wave-2
# builders above are untouched.  All builders are parametric on cfg: bbox
# (w,d,h in mm), color, marking, variant, pins, pin_labels.
# ═════════════════════════════════════════════════════════════════════════════


def _deg(t):
    """Convert a radian (rx, ry, rz) tuple into the degree convention K expects."""
    return tuple(math.degrees(a) for a in t)

def _header_row(cfg, y, t, label_extra=None):
    """Standard 2.54 header row across +Y edge sized by cfg['pins']."""
    n = cfg.get("pins", 4)
    labels = cfg.get("pin_labels") or [f"P{i+1}" for i in range(n)]
    xs = header_xs(n, cfg["bbox"][0], margin=3.2)
    h = max(4.0, cfg["bbox"][2] - t - 2.0)
    header("Header", xs, y, t, pin_h=h)
    for i, pid in enumerate(labels[:n]):
        label(pid, min(1.05, 8.0 / max(3, len(pid))), xs[i], y - 2.3, t + 0.08, name=f"PinLabel_{i}")
    return xs


def build_ndir_co2(cfg):
    """NDIR/photoacoustic CO2 module: PCB + metal gas chamber + vents."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    chamber_w, chamber_d = w * 0.62, d * 0.6
    K.box("NDIR_Chamber", (chamber_w, chamber_d, h - t - 2.0), (0, 0, t + (h - t) / 2 - 0.6), metal("NDIR_Chamber"), bevel=0.6)
    K.cyl("NDIR_Vent", 1.1, 0.3, (-chamber_w * 0.22, 0, h - 1.4), dark("Vent_Dark"), verts=16, bevel=0.05)
    K.cyl("NDIR_Vent2", 1.1, 0.3, (chamber_w * 0.22, 0, h - 1.4), dark("Vent_Dark"), verts=16, bevel=0.05)
    for k in range(4):
        K.box(f"NDIR_Slot_{k}", (chamber_w * 0.7, 0.7, 0.25), (0, -chamber_d / 2 + 1.0 + k * 2.4, h - 1.2), dark("Slot_Dark"), bevel=0.05)
    chip("MCU", 4.2, 3.0, 1.2, w / 2 - 4.5, -d / 2 + 4.0, t, pins=8)
    _header_row(cfg, d / 2 - 1.8, t)
    label(cfg.get("marking", cfg["id"].upper()[:10]), min(1.6, w * 0.08), -w / 2 + 6.0, -d / 2 + 2.2, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", w / 2 - 3.0, d / 2 - 4.5, t, "Green", "#22C55E", r=0.65, h=0.65)
    sense_node("ANIM_Sense", 0, 0, h - 0.5, (chamber_w * 0.4, chamber_d * 0.4, 1.4), "#60A5FA")


def build_dust_sensor(cfg):
    """Laser/optical particulate housing: rounded black body + fan grille + socket."""
    w, d, h = cfg["bbox"]
    body = dark("Dust_Body")
    K.box("Dust_Body", (w, d, h - 2.0), (0, 0, (h - 2.0) / 2), body, bevel=2.2)
    # fan grille on top
    for k in range(6):
        K.box(f"Dust_Grille_{k}", (w * 0.5, 1.1, 0.4), (-w * 0.14, -d * 0.28 + k * 2.6, h - 2.0 + 0.25), black("Grille_Dark"), bevel=0.15)
    # laser chamber window
    K.cyl("Dust_Window", 2.6, 0.5, (w * 0.28, d * 0.22, h - 1.9), M("Dust_Glass", "#2A3550", roughness=0.1, coat=0.9), verts=20, bevel=0.1)
    # air inlet holes on front
    for k in range(3):
        K.cyl(f"Dust_Inlet_{k}", 1.3, 1.0, (-w * 0.18, -d / 2 + 1.2, 3.5 + k * 3.0), dark("Inlet_Dark"), rot=_deg((math.pi / 2, 0, 0)), verts=14, bevel=0.1)
    # cable socket on the side
    K.box("Dust_Socket", (4.0, 5.5, 2.6), (w / 2 - 2.2, 0, 3.2), black("Socket_Black"), bevel=0.3)
    label(cfg.get("marking", "PM"), min(1.8, w * 0.07), 0, -d / 2 + 2.4, h - 1.6, "#D0D0D0", bold=True)
    sense_node("ANIM_Sense", w * 0.28, d * 0.22, h - 1.6, (3.4, 3.4, 1.2), "#22D3EE")


def build_probe_board(cfg):
    """Water-quality probe interface board: PCB + BNC + trimpots + cable stub."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    K.cyl("BNC_Ring", 5.0, 4.6, (-w / 2 + 8.0, 0, t + 2.3), steel("BNC_Metal"), verts=28, bevel=0.4)
    K.cyl("BNC_Hole", 2.4, 4.9, (-w / 2 + 8.0, 0, t + 2.3), dark("BNC_Dark"), verts=24, bevel=0.2)
    chip("ADC", 5.2, 3.6, 1.3, w * 0.12, 0, t, pins=8)
    trim_pot("CalPot", w / 2 - 6.0, d / 2 - 5.5, t, size=4.8)
    trim_pot("TempPot", w / 2 - 6.0, -d / 2 + 5.5, t, size=4.8)
    # probe cable stub exiting +X
    wire("ProbeCable", [(w / 2 - 2.0, -2.0, t + 1.0), (w / 2 + 4.0, -3.5, t + 1.0), (w / 2 + 7.0, -3.0, t + 1.4)], radius=1.1, color="#1A1A1A")
    _header_row(cfg, d / 2 - 1.8, t)
    label(cfg.get("marking", "PROBE"), min(1.7, w * 0.07), w * 0.1, -d / 2 + 2.2, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", w / 2 - 3.2, 0, t, "Green", "#22C55E", r=0.6, h=0.6)
    sense_node("ANIM_Sense", -w / 2 + 8.0, 0, t + 5.4, (5.5, 5.5, 1.2), "#3B82F6")


def build_cyl_sensor(cfg):
    """Threaded cylindrical industrial sensor (flow / pressure / inductive / float)."""
    w, d, h = cfg["bbox"]
    variant = cfg.get("variant", "generic")
    body_r = min(w, d) / 2 - 1.0
    if variant == "float":
        # vertical stem + float ring
        stem_h = h * 0.55
        K.cyl("Float_Stem", 2.2, stem_h, (0, 0, h / 2 - stem_h / 2 + 2.0), dark("Stem_Black"), verts=20, bevel=0.3)
        K.ring("Float_Ring", min(w, d) / 2 - 1.0, min(w, d) / 2 - 5.0, h * 0.4, (0, 0, h * 0.28), M("Float_Plast", cfg.get("color", "#1A1A1A"), roughness=0.6), verts=32)
        K.box("Float_Stop", (6.0, 6.0, 1.6), (0, 0, h - 0.8), dark("Stop_Black"), bevel=0.2)
        wire("FloatCable", [(0, 0, stem_h + 1.5), (4.0, 0, h + 2.0), (9.0, 2.0, h + 3.0)], radius=1.0, color="#1A1A1A")
    else:
        body_h = h * 0.55
        K.cyl("Sensor_Body", body_r, body_h, (0, 0, body_h / 2), steel("Sensor_Steel"), verts=32, bevel=0.5)
        K.ring("Sensor_Hex", body_r + 1.3, body_r, 4.5, (0, 0, body_h * 0.62), steel("Hex_Steel"), verts=6)
        K.cyl("Sensor_Face", body_r - 0.4, 1.0, (0, 0, body_h - 0.4), dark("Face_Dark"), verts=32, bevel=0.2)
        if variant == "flow":
            # water path: two brass side tubes
            for sx in (-1, 1):
                K.cyl(f"Flow_Port_{sx}", 3.4, 4.0, (sx * (w / 2 - 2.5), 0, body_h * 0.45), M("Flow_Brass", "#B08D57", metallic=0.9, roughness=0.35), rot=_deg((0, math.pi / 2, 0)), verts=24, bevel=0.4)
            K.box("Flow_HallCap", (min(w, d) * 0.66, min(w, d) * 0.66, 5.5), (0, 0, body_h + 2.6), black("HallCap_Black"), bevel=0.8)
        elif variant == "sharp":
            K.cyl("Sharp_Lens", body_r - 1.5, 1.2, (0, 0, body_h - 0.5), M("Sharp_Glass", "#1A2B4A", roughness=0.1, coat=0.9), verts=24, bevel=0.1)
            K.box("Sharp_Body", (w * 0.9, d * 0.5, h * 0.4), (0, 0, h * 0.2), dark("Sharp_Dark"), bevel=0.4)
        else:
            K.cyl("Sens_Top", body_r - 1.0, 2.0, (0, 0, body_h + 0.9), black("Cap_Black"), verts=28, bevel=0.3)
        wire("SensCable", [(0, 0, body_h + 2.0), (3.0, 0, body_h + 3.5), (8.0, 1.5, body_h + 5.0)], radius=1.0, color="#1A1A1A")
        led_node("ANIM_LED_Orange", 0, 0, body_h + 1.0, "Orange", "#F59E0B", r=0.8, h=0.8) if variant != "sharp" else None
    label(cfg.get("marking", ""), 1.5, 0, 0, h - 1.0, "#D0D0D0")
    sense_node("ANIM_Sense", 0, 0, 0.5, (2.5, 2.5, 1.0), "#22D3EE")


def build_sharp_ir(cfg):
    """Sharp IR distance sensor: narrow plastic case + lens + 3-pin JST."""
    w, d, h = cfg["bbox"]
    K.box("Sharp_Case", (w, d, h * 0.8), (0, 0, h * 0.4), dark("Sharp_Black"), bevel=0.7)
    K.cyl("Sharp_Lens", 4.2, 0.8, (-w * 0.18, 0, h * 0.55), M("Sharp_Glass", "#141C2E", roughness=0.12, coat=0.85), rot=_deg((math.pi / 2, 0, 0)), verts=26, bevel=0.2)
    K.cyl("Sharp_Emitter", 2.8, 0.8, (w * 0.18, 0, h * 0.55), M("Sharp_IR", "#23133A", roughness=0.15), rot=_deg((math.pi / 2, 0, 0)), verts=20, bevel=0.15)
    for k in range(3):
        K.cyl(f"Sharp_Pin_{k}", 0.3, h * 0.3, (-w / 2 + 3.0 + k * 2.5, 0, h * 0.85), metal(), rot=_deg((math.pi / 2, 0, 0)), verts=8, bevel=0.02)
    label(cfg.get("marking", "GP2Y"), 1.3, 0, -d * 0.15, h * 0.45, "#C8C8C8")
    sense_node("ANIM_Sense", -w * 0.18, 0, h * 0.55, (4.6, 4.6, 1.4), "#22D3EE")


def build_radar_module(cfg):
    """Microwave / mmWave radar: PCB + patch antenna (or metal can)."""
    w, d, h = cfg["bbox"]
    t = 1.6
    variant = cfg.get("variant", "patch")
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    if variant == "can":
        K.cyl("Radar_Can", min(w, d) * 0.22, 4.5, (-w * 0.15, 0, t + 2.25), metal("Radar_Can"), verts=28, bevel=0.4)
    else:
        # 2x2 patch antenna grid
        for ax in (-1, 1):
            for ay in (-1, 1):
                K.box(f"Radar_Patch_{ax}_{ay}", (w * 0.22, d * 0.3, 0.5), (ax * w * 0.15, ay * d * 0.2, t + 0.25), gold("Radar_Patch"), bevel=0.1)
    chip("Radar_IC", w * 0.16, d * 0.16, 1.2, w * 0.28, 0, t, label_text=cfg.get("marking", "RADAR"), pins=12)
    trim_pot("RadarPot", -w / 2 + 4.5, -d / 2 + 4.5, t, size=4.0)
    _header_row(cfg, d / 2 - 1.8, t)
    led_node("ANIM_LED_Green", -w / 2 + 4.5, d / 2 - 4.5, t, "Green", "#22C55E", r=0.6, h=0.6)
    sense_node("ANIM_Sense", -w * 0.15, 0, t + 1.0, (w * 0.3, d * 0.3, 1.5), "#EF4444")


def build_bio_board(cfg):
    """Biometric / MEMS breakout: small PCB + optical window or electrode header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    variant = cfg.get("variant", "optical")
    pcb(cfg, w, d, t, cfg.get("color", PCB_PURPLE))
    silk_border(w, d, t)
    if variant == "optical":
        K.box("Bio_Window", (w * 0.42, d * 0.42, 0.6), (0, 0, t + 0.3), M("Bio_Glass", "#20123A", roughness=0.1, coat=0.9), bevel=0.15)
        K.box("Bio_Window2", (w * 0.28, d * 0.28, 0.8), (0, 0, t + 0.4), M("Bio_Glass2", "#3A1A5A", roughness=0.1), bevel=0.1)
    elif variant == "mic":
        K.cyl("Mic_Hole", 1.4, 0.5, (-w * 0.2, 0, t + 0.25), black("Mic_Dark"), verts=14, bevel=0.05)
        chip("MEMS", 2.4, 2.0, 1.0, w * 0.22, 0, t, pins=6)
    else:  # electrode / ecg
        chip("AFE", 4.2, 3.2, 1.2, 0, 0, t, label_text=cfg.get("marking", "AFE"), pins=24)
        for sx in (-1, 0, 1):
            K.cyl(f"ECG_Cable_{sx}", 1.1, 2.4, (sx * 4.5, -d / 2 + 2.0, t + 1.2), M(f"ECG_{sx}", ["#D22B2B", "#1A1A1A", "#22C55E"][sx + 1], roughness=0.5), rot=_deg((0, math.pi / 2, 0)), verts=12, bevel=0.1)
    _header_row(cfg, d / 2 - 1.8, t)
    label(cfg.get("marking", ""), 1.3, 0, -d / 2 + 2.2, t + 0.08, bold=True)
    sense_node("ANIM_Sense", 0, 0, t + (1.2 if variant == "optical" else 0.8), (w * 0.3, d * 0.3, 1.2), "#EF4444")


def build_rtc_module(cfg):
    """RTC board: PCB + coin-cell holder + crystal + I2C header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    cell_r = min(w, d) * 0.3
    K.ring("RTC_Holder", cell_r + 0.8, cell_r - 0.3, 2.0, (w * 0.16, 0, t + 1.0), metal("Holder_Metal"), verts=32)
    K.cyl("RTC_Cell", cell_r - 0.4, 1.2, (w * 0.16, 0, t + 1.6), metal("CoinCell"), verts=32, bevel=0.1)
    chip("RTC_IC", 4.6, 3.0, 1.4, -w * 0.28, d * 0.1, t, label_text=cfg.get("marking", "RTC"), pins=8)
    if cfg.get("variant") == "tcxo":
        K.box("RTC_TCXO", (5.2, 3.2, 2.0), (-w * 0.26, -d * 0.28, t + 1.0), metal("TCXO_Can"), bevel=0.3)
    _header_row(cfg, d / 2 - 1.8, t)
    led_node("ANIM_LED_Green", -w / 2 + 3.5, -d / 2 + 3.5, t, "Green", "#22C55E", r=0.5, h=0.5)
    sense_node("ANIM_Sense", -w * 0.26, d * 0.1, t + 1.5, (4.6, 3.4, 1.2), "#A78BFA")


def build_thermal_camera(cfg):
    """IR thermal array board: PCB + metal-capped sensor with grid window."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_PURPLE))
    silk_border(w, d, t)
    can_w = min(w, d) * 0.55
    K.box("Thermal_Can", (can_w, can_w, 3.2), (0, 0, t + 1.6), metal("Thermal_Can"), bevel=0.4)
    K.box("Thermal_Window", (can_w * 0.62, can_w * 0.62, 0.4), (0, 0, t + 3.3), M("Thermal_Glass", "#0E1522", roughness=0.15, coat=0.8), bevel=0.1)
    # grid of IR pixels
    n = 4 if "mlx90640" not in cfg["id"] else 6
    for gx in range(n):
        for gy in range(n):
            K.box(f"Thermal_Px_{gx}_{gy}", (can_w * 0.5 / n, can_w * 0.5 / n, 0.15), (-can_w * 0.25 + (gx + 0.5) * can_w * 0.5 / n, -can_w * 0.25 + (gy + 0.5) * can_w * 0.5 / n, t + 3.55), dark("Px_Dark"), bevel=0.0)
    _header_row(cfg, d / 2 - 1.8, t)
    label(cfg.get("marking", ""), 1.2, 0, -d / 2 + 2.2, t + 0.08, bold=True)
    sense_node("ANIM_Sense", 0, 0, t + 3.7, (can_w * 0.6, can_w * 0.6, 1.2), "#F59E0B")


def build_lidar_module(cfg):
    """Compact LiDAR: black rectangular body + dual optics + cable."""
    w, d, h = cfg["bbox"]
    K.box("Lidar_Body", (w, d, h * 0.85), (0, 0, h * 0.43), black("Lidar_Black"), bevel=1.2)
    for sx in (-1, 1):
        K.cyl(f"Lidar_Optic_{sx}", 3.4, 0.7, (sx * w * 0.22, -d * 0.1, h * 0.62), M("Lidar_Glass", "#101B30", roughness=0.1, coat=0.9), verts=22, bevel=0.15)
    K.box("Lidar_Label", (w * 0.5, d * 0.3, 0.3), (0, d * 0.22, h * 0.85), M("Lidar_Label", "#E8E8E8", roughness=0.6), bevel=0.05)
    label(cfg.get("marking", "ToF"), 1.4, 0, d * 0.22, h * 0.82, "#1A1A1A", bold=True)
    K.box("Lidar_Cable", (3.4, 2.2, 2.0), (w / 2 - 2.2, 0, h * 0.3), black("Cable_Black"), bevel=0.3)
    sense_node("ANIM_Sense", -w * 0.22, -d * 0.1, h * 0.62, (4.0, 4.0, 1.4), "#22D3EE")


def build_rplidar(cfg):
    """360-degree spinning LiDAR scanner: round base + body + optics turret."""
    w, d, h = cfg["bbox"]
    r = min(w, d) / 2 - 1
    K.cyl("RPL_Base", r, 8.0, (0, 0, 4.0), black("RPL_Black"), verts=40, bevel=0.6)
    K.cyl("RPL_Body", r - 3.0, h - 20.0, (0, 0, 8.0 + (h - 20.0) / 2), dark("RPL_Dark"), verts=40, bevel=0.4)
    K.cyl("RPL_Turret", r - 5.0, 7.0, (0, 0, h - 8.5), M("RPL_Turret", "#2A3040", roughness=0.4), verts=40, bevel=0.3)
    K.cyl("RPL_Optic", 3.6, 2.0, (r - 10.0, 0, h - 8.0), M("RPL_Glass", "#101B30", roughness=0.1, coat=0.9), rot=_deg((math.pi / 2, 0, 0)), verts=22, bevel=0.2)
    K.box("RPL_Usb", (6.0, 5.0, 3.0), (-r + 3.0, 0, 9.5), metal("RPL_Usb"), bevel=0.3)
    K.cyl("ANIM_Spin_Y_RPL_Turret", r - 9.0, 0.5, (0, 0, h - 4.5), M("Spin_Mark", "#D4A437", roughness=0.3), verts=20, bevel=0.1)
    sense_node("ANIM_Sense", r - 10.0, 0, h - 6.5, (4.5, 4.5, 1.6), "#22D3EE")


def build_tcs3200(cfg):
    """TCS3200 color sensor: white PCB + photodiode grid + 4 white LEDs."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, "#F2F2EC")
    silk_border(w, d, t, "#9AA0A6")
    K.box("TCS_Grid", (w * 0.3, d * 0.3, 1.0), (0, 0, t + 0.5), black("TCS_Grid"), bevel=0.1)
    for gx in range(4):
        for gy in range(4):
            if (gx + gy) % 2 == 0:
                K.box(f"TCS_Photodiode_{gx}_{gy}", (w * 0.055, d * 0.055, 0.2), (-w * 0.115 + gx * w * 0.077, -d * 0.115 + gy * d * 0.077, t + 1.05), M("TCS_PD", "#3A3F4A", roughness=0.2), bevel=0.0)
    for k in range(4):
        ang = k * math.pi / 2 + math.pi / 4
        K.cyl(f"TCS_LED_{k}", 1.6, 1.4, (math.cos(ang) * w * 0.28, math.sin(ang) * d * 0.28, t + 0.7), white("TCS_LED"), verts=14, bevel=0.15)
    chip("TCS_IC", 5.0, 4.0, 1.0, 0, -d * 0.32, t, label_text="TCS3200", pins=10)
    for side in (-1, 1):
        xs = header_xs(5, w, margin=3.5, spacing=2.3)
        header(f"Header_{side}", xs, side * (d / 2 - 1.5), t, pin_h=max(4.0, h - t - 2.0))
    label("COLOR", 1.6, 0, d * 0.34, t + 0.08, "#6B7280", bold=True)
    sense_node("ANIM_Sense", 0, 0, t + 1.2, (w * 0.26, d * 0.26, 1.2), "#F59E0B")


def build_as5600(cfg):
    """Magnetic rotary encoder: round PCB + centre IC + magnet."""
    w, d, h = cfg["bbox"]
    t = 1.6
    r = min(w, d) / 2 - 1.5
    K.cyl("AS_PCB", r, t, (0, 0, t / 2), pcb_mat(cfg.get("color", PCB_BLUE)), verts=40, bevel=0.3)
    K.ring("AS_Rim", r, r - 2.2, t, (0, 0, t / 2), silk(), verts=40)
    K.box("AS_IC", (4.0, 4.0, 1.0), (0, 0, t + 0.5), black("AS_IC"), bevel=0.3)
    K.cyl("AS_Magnet", 3.0, 2.5, (0, 0, t + 1.9), M("AS_Magnet", "#B0B6C0", metallic=0.85, roughness=0.3), verts=24, bevel=0.2)
    for k in range(4):
        ang = k * math.pi / 2 + math.pi / 4
        K.cyl(f"AS_Hole_{k}", 0.9, t + 0.2, (math.cos(ang) * (r - 3.0), math.sin(ang) * (r - 3.0), t / 2), dark("AS_Hole"), verts=10, bevel=0.0)
    _header_row(cfg, d / 2 - 1.8, t)
    label(cfg.get("marking", "AS5600"), 1.1, 0, -r + 2.5, t + 0.08, bold=True)
    sense_node("ANIM_Sense", 0, 0, t + 3.3, (6.5, 6.5, 1.2), "#A78BFA")


def build_anemometer(cfg):
    """3-cup wind sensor on a mast with pulse output."""
    w, d, h = cfg["bbox"]
    mast_r = 2.0
    K.cyl("An_Mast", mast_r, h * 0.55, (0, 0, h * 0.3), M("An_Mast", "#8A9098", metallic=0.8, roughness=0.4), verts=20, bevel=0.3)
    K.cyl("An_Hub", 3.4, 2.4, (0, 0, h * 0.62), dark("An_Hub"), verts=24, bevel=0.5)
    for k in range(3):
        ang = k * 2 * math.pi / 3
        arm = w * 0.32
        K.box(f"An_Arm_{k}", (arm, 1.2, 1.0), (math.cos(ang) * arm / 2, math.sin(ang) * arm / 2, h * 0.62), metal("An_Arm"), rot=_deg((0, 0, ang)), bevel=0.1)
        K.cyl(f"An_Cup_{k}", 5.2, 7.5, (math.cos(ang) * arm, math.sin(ang) * arm, h * 0.62 + 3.0), M("An_Cup", "#D94A38", roughness=0.5), verts=26, bevel=0.8)
    K.cyl("An_Mount", 4.0, 2.0, (0, 0, 1.0), dark("An_Mount"), verts=20, bevel=0.3)
    wire("An_Cable", [(0, 0, 1.0), (0, -4.0, 0.6), (0, -9.0, 0.4)], radius=0.9, color="#1A1A1A")
    K.cyl("ANIM_Spin_Z_An_Hub", 1.2, 3.0, (0, 0, h * 0.62 + 1.8), gold("Spin_Mark"), verts=16, bevel=0.1)
    sense_node("ANIM_Sense", 0, 0, h * 0.62, (7.0, 7.0, 1.5), "#22D3EE")


def build_rain_gauge(cfg):
    """Tipping-bucket rain gauge: funnel top + body + base with reed cable."""
    w, d, h = cfg["bbox"]
    fw = min(w, d) * 0.9
    K.box("RG_Body", (w, d, h * 0.62), (0, 0, h * 0.31), M("RG_Body", cfg.get("color", "#1A1A1A"), roughness=0.6), bevel=2.0)
    K.box("RG_Funnel", (fw, fw, 3.0), (0, 0, h * 0.78), M("RG_Funnel", "#2A3038", roughness=0.5), bevel=0.8)
    K.cyl("RG_FunnelHole", fw * 0.18, 3.6, (0, 0, h * 0.8), dark("RG_Hole"), verts=22, bevel=0.1)
    # sieve grid on funnel
    for k in range(4):
        K.box(f"RG_Sieve_{k}", (fw * 0.7, 0.8, 0.6), (0, -fw * 0.28 + k * 2.2, h * 0.86), dark("RG_Sieve"), bevel=0.05)
    K.box("RG_Base", (w * 0.8, d * 0.8, 2.5), (0, 0, 1.25), dark("RG_Base"), bevel=0.4)
    K.cyl("RG_Level", 1.6, 3.0, (w * 0.3, d * 0.3, 1.5), M("RG_Level", "#E8B23A", metallic=0.6, roughness=0.4), rot=_deg((0, 0, 0.2)), verts=14, bevel=0.2)
    wire("RG_Cable", [(0, -d * 0.4, 1.2), (0, -d * 0.4 - 5.0, 1.0), (2.0, -d * 0.4 - 9.0, 0.8)], radius=0.9, color="#1A1A1A")
    sense_node("ANIM_Sense", 0, 0, h * 0.8, (fw * 0.3, fw * 0.3, 1.4), "#60A5FA")


def build_mpx5010(cfg):
    """Differential pressure sensor: black square body + two brass nozzles + carrier."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w * 0.55, d * 0.6, t, cfg.get("color", PCB_BLUE))
    bw = min(w, d) * 0.5
    K.box("MPX_Body", (bw, bw, h * 0.4), (0, 0, t + h * 0.2), M("MPX_Body", "#14161C", roughness=0.55), bevel=0.5)
    for sx in (-1, 1):
        K.cyl(f"MPX_Nozzle_{sx}", 1.7, h * 0.55, (sx * bw * 0.32, 0, t + h * 0.35), M("MPX_Brass", "#B08D57", metallic=0.9, roughness=0.35), verts=16, bevel=0.15)
    K.box("MPX_Label", (bw * 0.7, bw * 0.4, 0.2), (0, -bw * 0.22, t + h * 0.4), M("MPX_Label", "#E8E8E8", roughness=0.6), bevel=0.0)
    _header_row(cfg, d * 0.3 - 1.0, t)
    sense_node("ANIM_Sense", 0, 0, t + h * 0.42, (bw * 0.4, bw * 0.4, 1.2), "#22D3EE")


def build_keypad_4x4(cfg):
    """Membrane 4x4 matrix keypad: 16 dome buttons + ribbon tail."""
    w, d, h = cfg["bbox"]
    base = M("KP_Base", "#2A2E35", roughness=0.6)
    K.box("KP_Base", (w, d, h * 0.5), (0, 0, h * 0.25), base, bevel=0.8)
    cols, rows = 4, 4
    bw, bd = w / cols, d / rows
    for r in range(rows):
        for c in range(cols):
            K.box(f"KP_Key_{r}_{c}", (bw * 0.7, bd * 0.6, h * 0.35), (-w / 2 + (c + 0.5) * bw, -d / 2 + (r + 0.5) * bd, h * 0.55), M("KP_Key", "#C8CCD2", roughness=0.5), bevel=0.7)
            label("1234567890ABCD"[r * 4 + c] if (r * 4 + c) < 14 else "*", 2.2, -w / 2 + (c + 0.5) * bw, -d / 2 + (r + 0.5) * bd, h * 0.74, "#1A1A1A", bold=True)
    K.box("KP_Tail", (w * 0.45, h * 0.3, h * 0.3), (0, -d / 2 - h * 0.35, h * 0.35), M("KP_Tail", "#2A2E35", roughness=0.6), bevel=0.2)
    for k in range(4):
        K.box(f"KP_Contact_{k}", (1.0, h * 0.1, 0.12), (-w * 0.16 + k * w * 0.11, -d / 2 - h * 0.4, h * 0.5), gold("KP_Contact"), bevel=0.0)
    sense_node("ANIM_Sense", 0, 0, h * 0.75, (w * 0.5, d * 0.5, 1.0), "#A78BFA")


def build_ttp229(cfg):
    """16-key capacitive touch board: long PCB + copper pads."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    for k in range(16):
        col, row = k % 8, k // 8
        pw, pd = w / 8 * 0.72, d / 2 * 0.6
        K.box(f"TP_Pad_{k}", (pw, pd, 0.35), (-w / 2 + (col + 0.5) * w / 8, -d / 2 + (row + 0.5) * d / 2, t + 0.18), gold("TP_Pad"), bevel=0.15)
        K.box(f"TP_Inner_{k}", (pw * 0.65, pd * 0.65, 0.12), (-w / 2 + (col + 0.5) * w / 8, -d / 2 + (row + 0.5) * d / 2, t + 0.38), M("TP_Inner", "#B8862B", metallic=0.7), bevel=0.08)
    chip("TTP229", 5.0, 4.2, 1.2, 0, -d * 0.32, t, label_text="TTP229", pins=20)
    _header_row(cfg, d / 2 - 1.8, t)
    sense_node("ANIM_Sense", 0, d * 0.18, t + 0.4, (w * 0.6, d * 0.34, 1.2), "#A78BFA")


def build_flat_sensor(cfg):
    """Flat flexible sensor: FSR pad or bend strip on a tail."""
    w, d, h = cfg["bbox"]
    variant = cfg.get("variant", "fsr")
    tail = M("FS_Tail", "#20242A", roughness=0.6)
    if variant == "flex":
        K.box("FS_Strip", (w * 0.92, d * 0.4, h * 0.5), (0, 0, h * 0.25), M("FS_Strip", "#1A1E24", roughness=0.5), bevel=0.3)
        K.box("FS_Active", (w * 0.6, d * 0.2, h * 0.25), (w * 0.08, 0, h * 0.6), gold("FS_Patches"), bevel=0.05)
        for k in range(2):
            K.box(f"FS_Pin_{k}", (1.6, d * 0.12, 0.5), (-w / 2 + 3.0 + k * 4.0, 0, h * 0.25), metal(), bevel=0.0)
    else:
        K.box("FS_Tail", (w * 0.5, d * 0.55, h * 0.5), (w * 0.2, 0, h * 0.25), tail, bevel=0.2)
        K.cyl("FS_Pad", min(w, d) * 0.28, h * 0.4, (-w * 0.18, 0, h * 0.35), M("FS_Pad", "#33383F", roughness=0.55), verts=30, bevel=0.25)
        for k in range(4):
            ang = k * math.pi / 2
            K.ring(f"FS_Ring_{k}", min(w, d) * 0.24 - k * 0.9, min(w, d) * 0.20 - k * 0.9, 0.1, (-w * 0.18, 0, h * 0.56), M("FS_Ring", "#A33A2A", roughness=0.5), verts=24)
        for k in range(2):
            K.cyl(f"FS_Pin_{k}", 0.3, 2.2, (w / 2 - 3.0 - k * 2.5, 0, h * 0.25), metal(), rot=_deg((math.pi / 2, 0, 0)), verts=8, bevel=0.02)
    sense_node("ANIM_Sense", -w * 0.18 if variant != "flex" else w * 0.08, 0, h * 0.75, (w * 0.25, d * 0.3, 1.0), "#EF4444")


def build_load_cell(cfg):
    """Aluminium bar load cell with strain gauges and 4 wires."""
    w, d, h = cfg["bbox"]
    alu = M("LC_Alu", "#9AA3AC", metallic=0.85, roughness=0.35)
    K.box("LC_Bar", (w, d, h * 0.55), (0, 0, h * 0.3), alu, bevel=0.5)
    for sx in (-1, 1):
        K.cyl(f"LC_Hole_{sx}", 1.6, h * 0.75, (sx * (w / 2 - 5.0), 0, h * 0.3), dark("LC_Hole"), rot=_deg((math.pi / 2, 0, 0)), verts=14, bevel=0.1)
    for sy in (-1, 1):
        K.box(f"LC_Gauge_{sy}", (w * 0.3, d * 0.55, 0.3), (0, sy * d * 0.22, h * 0.6), M("LC_Gauge", "#D8D8D0", roughness=0.6), bevel=0.05)
    for k in range(4):
        wire(f"LC_Wire_{k}", [(0, 0, h * 0.45), (2.0 + k, -d * 0.4, h * 0.5), (5.0 + k * 1.5, -d * 0.9, h * 0.6)], radius=0.35,
             color=["#D22B2B", "#1A1A1A", "#E8E8E8", "#22C55E"][k])
    sense_node("ANIM_Sense", 0, 0, h * 0.65, (w * 0.3, d * 0.5, 1.2), "#A78BFA")


def build_pi_camera(cfg):
    """CSI camera board: small PCB + lens + ribbon connector."""
    w, d, h = cfg["bbox"]
    t = 1.2
    pcb(cfg, w, d, t, "#1A7A44")
    silk_border(w, d, t)
    lens_r = min(w, d) * 0.3
    K.cyl("CAM_Lens", lens_r, 5.5, (0, 0, t + 2.75), black("CAM_Lens"), verts=26, bevel=0.5)
    K.cyl("CAM_Glass", lens_r - 1.4, 0.5, (0, 0, t + 5.6), M("CAM_Glass", "#16233E", roughness=0.1, coat=0.9), verts=20, bevel=0.1)
    K.box("CAM_Sensor", (lens_r * 1.2, lens_r * 1.2, 1.2), (0, 0, t + 0.6), black("CAM_Sensor"), bevel=0.2)
    K.box("CAM_Ribbon", (w * 0.55, 4.0, 2.2), (0, d / 2 - 2.5, t + 1.1), M("CAM_Ribbon", "#1A1A1A", roughness=0.7), bevel=0.3)
    for k in range(4):
        K.cyl(f"CAM_Hole_{k}", 0.7, t + 0.1, (-w / 2 + 2.0 + (k % 2) * (w - 4.0), -d / 2 + 2.0 + (k // 2) * (d - 4.0), t / 2), dark("CAM_Hole"), verts=10)
    sense_node("ANIM_Sense", 0, 0, t + 6.2, (lens_r * 1.4, lens_r * 1.4, 1.2), "#22D3EE")


def build_clamp_meter(cfg):
    """CT clamp (SCT-013): split torus with open jaw + burden lead."""
    w, d, h = cfg["bbox"]
    R = min(w, d) / 2 - 2.0
    K.ring("CT_Torus", R, R * 0.52, h * 0.55, (0, 0, h * 0.32), M("CT_Plast", "#14161C", roughness=0.55), verts=44)
    K.box("CT_Hinge", (5.0, R * 0.5, h * 0.42), (R - 2.0, 0, h * 0.34), dark("CT_Hinge"), bevel=0.4)
    K.box("CT_Latch", (4.0, R * 0.36, h * 0.36), (-R + 1.5, 0, h * 0.34), M("CT_Latch", "#D94A38", roughness=0.5), bevel=0.3)
    wire("CT_Lead", [(0, -h * 0.15, h * 0.1), (0, -h * 0.15 - 6.0, h * 0.1), (2.5, -h * 0.15 - 10.0, h * 0.2)], radius=1.3, color="#1A1A1A")
    label(cfg.get("marking", "SCT"), 1.3, 0, -R + 2.5, h * 0.62, "#D0D0D0", bold=True)
    sense_node("ANIM_Sense", R * 0.76, 0, h * 0.5, (7.0, 7.0, 1.5), "#F59E0B")


def build_terminal_board(cfg):
    """Board with screw terminals + optional transformer/inductor (ZMPT / PZEM / BTS7960)."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    variant = cfg.get("variant", "power")
    poles = cfg.get("poles", 4)
    if variant == "transformer":
        K.box("ZMPT_Transformer", (w * 0.34, d * 0.6, h - t - 3.0), (-w * 0.12, 0, t + (h - t) / 2 - 0.8), M("ZMPT_Blue", "#1F4FA0", roughness=0.5), bevel=0.6)
        chip("ZMPT_IC", 4.0, 2.6, 1.0, w * 0.24, -d * 0.22, t, pins=8)
    elif variant == "motor":
        K.box("Inductor", (w * 0.22, d * 0.5, h * 0.45), (-w * 0.18, 0, t + h * 0.28), M("Ind_Black", "#14161C", roughness=0.5), bevel=0.6)
        chip("DriverIC", 7.0, 7.0, 1.6, w * 0.2, d * 0.18, t, pins=24, label_text=cfg.get("marking", "DRV"))
    else:
        chip("Meter_IC", 7.0, 5.0, 1.4, -w * 0.15, 0, t, label_text=cfg.get("marking", "PWR"), pins=16)
        K.box("CT_Jack", (6.0, 5.0, 4.0), (w * 0.3, -d * 0.15, t + 2.0), dark("CT_Jack"), bevel=0.3)
    screw_terminal("PWR_TERM", -w / 2 + 6.0, -d / 2 + 4.0, t, poles=poles)
    _header_row(cfg, d / 2 - 1.8, t)
    led_node("ANIM_LED_Green", w / 2 - 3.5, d / 2 - 4.5, t, "Green", "#22C55E", r=0.6, h=0.6)
    sense_node("ANIM_Sense", 0, 0, t + 2.0, (w * 0.2, d * 0.3, 1.5), "#F59E0B")


def build_motor_dc(cfg):
    """Cylindrical brushed DC motor (+ optional gearbox front / encoder back)."""
    w, d, h = cfg["bbox"]
    variant = cfg.get("variant", "plain")
    body_r = min(w, d) / 2 - 1.5
    body_l = w * (0.5 if variant == "gearbox" else 0.66)
    K.cyl("DC_Body", body_r, body_l, (-w * 0.1, 0, body_r + 0.8), M("DC_Metal", "#B8BDC4", metallic=0.9, roughness=0.35), rot=_deg((0, math.pi / 2, 0)), verts=30, bevel=0.4)
    K.ring("DC_Band", body_r + 0.15, body_r - 0.15, body_l * 0.9, (-w * 0.1, 0, body_r + 0.8), M("DC_Band", "#1A1A1A", roughness=0.5), rot=_deg((0, math.pi / 2, 0)), verts=30)
    # output shaft
    K.cyl("DC_Shaft", 1.4, w * 0.18, (w * 0.28, 0, body_r + 0.8), metal("DC_Shaft"), rot=_deg((0, math.pi / 2, 0)), verts=14, bevel=0.05)
    if variant == "gearbox":
        K.box("DC_Gearbox", (w * 0.26, body_r * 2.1, body_r * 2.1), (w * 0.2, 0, body_r + 0.8), M("DC_Gear", "#C8A23A", metallic=0.7, roughness=0.4), bevel=0.5)
    if variant == "encoder":
        K.cyl("DC_EncoderDisc", body_r * 0.7, 1.8, (-w / 2 + 2.2, 0, body_r + 0.8), black("DC_Enc"), rot=_deg((0, math.pi / 2, 0)), verts=24, bevel=0.2)
        K.cyl("ANIM_Spin_X_DC_EncoderDisc", body_r * 0.35, 2.0, (-w / 2 + 2.2, 0, body_r + 0.8), M("Enc_Mark", "#D4A437"), rot=_deg((0, math.pi / 2, 0)), verts=12, bevel=0.1)
    # solder tabs
    for sz in (-1, 1):
        K.box(f"DC_Tab_{sz}", (2.0, 1.0, 1.4), (-w * 0.18, sz * (body_r - 0.6), 1.0), metal("DC_Tab"), bevel=0.05)
    K.cyl("ANIM_Spin_X_DC_Body", body_r * 0.5, 0.4, (-w * 0.1, 0, body_r + 0.8), M("Spin_Mark2", "#D4A437"), rot=_deg((0, math.pi / 2, 0)), verts=10, bevel=0.0)
    sense_node("ANIM_Sense", -w * 0.1, 0, body_r * 2 + 1.0, (body_r, body_r, 1.2), "#EF4444")


def build_bldc_motor(cfg):
    """Outrunner brushless motor: rotating bell + stator + 3 wires."""
    w, d, h = cfg["bbox"]
    r = min(w, d) / 2 - 1
    K.cyl("BLDC_Bell", r, h * 0.55, (0, 0, h * 0.72), M("BLDC_Bell", "#C0392B", metallic=0.75, roughness=0.3), verts=36, bevel=0.5)
    for k in range(8):
        ang = k * 2 * math.pi / 8
        K.box(f"BLDC_Vent_{k}", (r * 0.5, 1.4, h * 0.3), (math.cos(ang) * r * 0.5, math.sin(ang) * r * 0.5, h * 0.75), dark("BLDC_Vent"), rot=_deg((0, 0, ang)), bevel=0.1)
    K.cyl("BLDC_Shaft", 1.2, h * 0.3, (0, 0, h * 0.95), metal("BLDC_Shaft"), verts=12, bevel=0.05)
    K.cyl("BLDC_Stator", r - 4.0, h * 0.4, (0, 0, h * 0.24), dark("BLDC_Stator"), verts=36, bevel=0.3)
    for k in range(3):
        ang = k * 2 * math.pi / 3 - math.pi / 2
        wire(f"BLDC_Wire_{k}", [(math.cos(ang) * (r - 2.0), math.sin(ang) * (r - 2.0), 0.5), (math.cos(ang) * (r + 3.0), math.sin(ang) * (r + 3.0), 0.4), (math.cos(ang) * (r + 7.0), math.sin(ang) * (r + 7.0), 0.6)],
             radius=0.7, color=["#D4A437", "#D22B2B", "#1A1A1A"][k])
    K.cyl("ANIM_Spin_Z_BLDC_Bell", r * 0.4, 0.5, (0, 0, h * 0.98), M("Spin_Mark3", "#D4A437"), verts=12, bevel=0.0)
    sense_node("ANIM_Sense", 0, 0, h * 1.02, (r * 0.5, r * 0.5, 1.2), "#EF4444")


def build_esc_module(cfg):
    """Brushless ESC: heatshrunk board + 3 motor wires + servo header."""
    w, d, h = cfg["bbox"]
    K.box("ESC_Board", (w, d, h * 0.55), (0, 0, h * 0.3), M("ESC_Black", "#14161C", roughness=0.65), bevel=0.8)
    K.box("ESC_Shrink", (w * 1.02, d * 1.02, h * 0.6), (0, 0, h * 0.31), M("ESC_Shrink", "#1B4FA0", roughness=0.6), bevel=1.0)
    for k in range(3):
        wire(f"ESC_MotorWire_{k}", [(w * 0.3, 0, h * 0.3), (w * 0.42 + k * 2.0, -2.0 + k * 2.0, h * 0.35), (w * 0.5, -3.0 + k * 3.0, h * 0.5)], radius=0.8, color=["#D4A437", "#D22B2B", "#1A1A1A"][k])
    # battery wires (thick)
    for sy in (-1, 1):
        wire(f"ESC_BatWire_{sy}", [(-w * 0.3, sy * 2.0, h * 0.3), (-w * 0.42, sy * 3.5, h * 0.35), (-w * 0.52, sy * 4.5, h * 0.5)], radius=1.1, color="#D22B2B" if sy < 0 else "#1A1A1A")
    # 3-pin servo signal header
    xs = header_xs(3, 10, margin=1.5)
    header("ESC_Sig", xs, -d / 2 + 2.5, h * 0.35, pin_h=5.0)
    label(cfg.get("marking", "30A ESC"), 1.5, 0, d * 0.28, h * 0.62, "#D0D0D0", bold=True)
    sense_node("ANIM_Sense", 0, 0, h * 0.62, (w * 0.25, d * 0.25, 1.2), "#EF4444")


def build_relay_multi(cfg):
    """N-channel relay module: blue PCB + sugar-cube relays + screw terminals."""
    w, d, h = cfg["bbox"]
    t = 1.6
    n = cfg.get("relays", 2)
    color = cfg.get("color", PCB_BLUE)
    pcb(cfg, w, d, t, color)
    silk_border(w, d, t)
    for k in range(n):
        cx = -w / 2 + w / n * (k + 0.5)
        K.box(f"Relay_Cube_{k}", (w / n * 0.62, d * 0.42, h - t - 5.0), (cx, -d * 0.12, t + (h - t - 5.0) / 2 + 2.0), M("Relay_Blue", "#2B60C8", roughness=0.5), bevel=0.5)
        if k == 0:
            label(cfg.get("marking", "SRD"), 1.0, cx, -d * 0.12, h - 2.6, "#F0F0EA")
        chip(f"Opto_{k}", 3.2, 2.4, 1.2, cx, d * 0.3, t, pins=4)
        led_node(f"ANIM_LED_Red_{k}", cx + w / n * 0.3, d * 0.38, t, "Red", "#EF4444", r=0.55, h=0.55)
    screw_terminal("Relay_TERM", 0, -d / 2 + 4.5, t, poles=n * 3, pitch=w / (n * 3), height=9.5, depth=8.5)
    xs = header_xs(n + 2, w, margin=4.0, spacing=2.54)
    header("Relay_Ctrl", xs, d / 2 - 1.8, t, pin_h=max(5.0, h - t - 6.0))
    for i, pid in enumerate(["VCC", "GND"] + [f"IN{i+1}" for i in range(n)]):
        label(pid, 0.95, xs[i], d / 2 - 3.8, t + 0.08, name=f"CtrlLabel_{i}")
    K.box("ANIM_Armature_Relay_1", (w / n * 0.3, d * 0.2, 1.0), (-w / 2 + w / n * 0.5, d * 0.02, h - 4.0), M("Relay_Move", "#8A6B3A", metallic=0.8), bevel=0.1)
    sense_node("ANIM_Sense", w * 0.38, d * 0.42, t + 0.5, (w * 0.06, d * 0.08, 1.0), "#EF4444")


def build_ssr_relay(cfg):
    """Panel-mount solid-state relay block with screw terminals."""
    w, d, h = cfg["bbox"]
    K.box("SSR_Body", (w, d, h * 0.86), (0, 0, h * 0.45), M("SSR_Black", "#14161C", roughness=0.6), bevel=1.2)
    K.box("SSR_Plate", (w, d * 0.8, h * 0.1), (0, 0, h * 0.05), metal("SSR_Plate"), bevel=0.2)
    K.box("SSR_Label", (w * 0.8, d * 0.55, 0.4), (0, -d * 0.05, h * 0.72), M("SSR_Label", "#E8E8E8", roughness=0.6), bevel=0.1)
    label(cfg.get("marking", "SSR-25DA"), 2.0, 0, -d * 0.05, h * 0.75, "#1A1A1A", bold=True)
    # 4 screw terminals on top: 2 DC in + 2 AC out
    for k in range(4):
        tx = -w * 0.3 + k * w * 0.2
        K.cyl(f"SSR_Screw_{k}", 1.8, 1.2, (tx, d * 0.28, h * 0.92), metal("SSR_Screw"), verts=16, bevel=0.2)
        K.box(f"SSR_Term_{k}", (4.4, 4.4, 2.6), (tx, d * 0.28, h * 0.78), M("SSR_Term", "#B08D57", metallic=0.9, roughness=0.4), bevel=0.4)
    sense_node("ANIM_Sense", 0, -d * 0.05, h * 0.86, (w * 0.3, d * 0.3, 1.2), "#EF4444")


def build_pump_peristaltic(cfg):
    """Peristaltic dosing pump: motor + round pump head + tube stubs."""
    w, d, h = cfg["bbox"]
    motor_r = min(w, d) * 0.26
    K.cyl("Per_Motor", motor_r, w * 0.4, (-w * 0.24, 0, motor_r + 1.0), M("Per_Metal", "#B8BDC4", metallic=0.9, roughness=0.35), rot=_deg((0, math.pi / 2, 0)), verts=28, bevel=0.4)
    K.cyl("Per_Head", min(w, d) * 0.36, w * 0.4, (w * 0.18, 0, min(w, d) * 0.36 + 1.0), M("Per_Head", "#14161C", roughness=0.55), rot=_deg((0, math.pi / 2, 0)), verts=34, bevel=1.0)
    # tube stubs on head front/back
    for sy in (-1, 1):
        K.cyl(f"Per_Tube_{sy}", 1.7, 3.2, (w * 0.18, sy * (min(w, d) * 0.36 - 1.0), min(w, d) * 0.36 + 1.0), M("Per_Tube", "#D8D8D0", roughness=0.6), verts=14, bevel=0.1)
    K.cyl("ANIM_Spin_X_Per_Head", min(w, d) * 0.2, 0.5, (w * 0.18 + min(w, d) * 0.36 - 1.0, 0, min(w, d) * 0.36 + 1.0), M("Spin_Mark4", "#D4A437"), rot=_deg((0, math.pi / 2, 0)), verts=10)
    # bracket
    K.box("Per_Bracket", (w * 0.3, d * 0.8, 2.0), (-w * 0.05, 0, 1.0), dark("Per_Bracket"), bevel=0.2)
    for k in range(2):
        wire(f"Per_Wire_{k}", [(-w * 0.42, -2.0 + k * 4.0, 2.0), (-w * 0.48, -3.0 + k * 5.0, 3.0), (-w * 0.5, -4.0 + k * 6.0, 4.5)], radius=0.6, color=["#D22B2B", "#1A1A1A"][k])
    sense_node("ANIM_Sense", 0, 0, min(w, d) * 0.72 + 1.0, (w * 0.2, d * 0.2, 1.2), "#22D3EE")


def build_air_pump(cfg):
    """Diaphragm air pump: black box + nozzle + feet."""
    w, d, h = cfg["bbox"]
    K.box("AP_Body", (w, d, h * 0.8), (0, 0, h * 0.42), M("AP_Black", "#14161C", roughness=0.6), bevel=1.5)
    K.box("AP_Top", (w * 0.8, d * 0.8, h * 0.14), (0, 0, h * 0.88), M("AP_Top", "#20242A", roughness=0.5), bevel=0.6)
    for sx in (-1, 1):
        K.cyl(f"AP_Nozzle_{sx}", 1.5, 4.0, (sx * w * 0.2, -d / 2 + 1.5, h * 0.62), M("AP_Nozzle", "#B08D57", metallic=0.85, roughness=0.4), rot=_deg((-math.pi / 2, 0, 0)), verts=14, bevel=0.15)
    for k in range(4):
        K.box(f"AP_Foot_{k}", (5.0, 5.0, h * 0.12), (-w / 2 + 4.0 + (k % 2) * (w - 8.0), -d / 2 + 4.0 + (k // 2) * (d - 8.0), h * 0.06), M("AP_Foot", "#2A2E35", roughness=0.8), bevel=0.3)
    for k in range(2):
        wire(f"AP_Wire_{k}", [(w * 0.42, -2.0 + k * 4.0, 2.0), (w * 0.5, -3.0 + k * 5.0, 2.5), (w * 0.54, -4.0 + k * 6.0, 3.5)], radius=0.6, color=["#D22B2B", "#1A1A1A"][k])
    label(cfg.get("marking", ""), 1.4, 0, d * 0.32, h * 0.88, "#D0D0D0")
    sense_node("ANIM_Sense", 0, 0, h * 0.95, (w * 0.2, d * 0.2, 1.2), "#22D3EE")


def build_fan_40mm(cfg):
    """Axial cooling fan: frame + 7-blade impeller + tach lead."""
    w, d, h = cfg["bbox"]
    frame = M("Fan_Black", "#14161C", roughness=0.6)
    K.box("Fan_Frame", (w, d, h), (0, 0, h / 2), frame, bevel=1.2)
    K.cyl("Fan_Vent", w * 0.42, h * 1.02, (0, 0, h / 2), dark("Fan_Hole"), verts=40)
    hub_r = w * 0.16
    K.cyl("Fan_Hub", hub_r, h * 0.5, (0, 0, h / 2), M("Fan_Hub", "#20242A", roughness=0.5), verts=28, bevel=0.4)
    for k in range(7):
        ang = k * 2 * math.pi / 7
        blade = K.box(f"Fan_Blade_{k}", (w * 0.24, w * 0.12, 0.8), (math.cos(ang + 0.5) * w * 0.26, math.sin(ang + 0.5) * w * 0.26, h / 2), M("Fan_Blade", "#2A3038", roughness=0.45), rot=_deg((0, 0, ang + 0.8)), bevel=0.3)
    K.cyl("ANIM_Spin_Z_Fan_Hub", hub_r * 0.4, 0.4, (0, 0, h / 2), M("Spin_Mark5", "#D4A437"), verts=10)
    # corner mounts
    for k in range(4):
        K.cyl(f"Fan_Hole_{k}", 1.5, h + 0.3, (-w / 2 + 3.5 + (k % 2) * (w - 7.0), -d / 2 + 3.5 + (k // 2) * (d - 7.0), h / 2), dark("Fan_Mount"), verts=12)
    wire("Fan_Lead", [(w * 0.44, 0, 2.0), (w * 0.52, 2.0, 2.2), (w * 0.58, 4.0, 2.8)], radius=0.7, color="#1A1A1A")
    label(cfg.get("marking", "5V DC"), 1.5, 0, -d * 0.36, h * 0.9, "#D0D0D0", bold=True)
    sense_node("ANIM_Sense", 0, 0, h * 1.02, (w * 0.3, d * 0.3, 1.2), "#22D3EE")


def build_peltier(cfg):
    """Flat thermoelectric module: white ceramic plates + 2 leads."""
    w, d, h = cfg["bbox"]
    K.box("Pelt_Top", (w, d, h * 0.42), (0, 0, h * 0.75), M("Pelt_Ceramic", "#E8E6E0", roughness=0.6), bevel=0.2)
    K.box("Pelt_Bot", (w, d, h * 0.42), (0, 0, h * 0.22), M("Pelt_Ceramic2", "#DCDAD4", roughness=0.6), bevel=0.2)
    # sealed edges
    for sx in (-1, 1):
        K.box(f"Pelt_SealX_{sx}", (1.4, d, h * 0.2), (sx * (w / 2 - 0.7), 0, h * 0.5), dark("Pelt_Seal"), bevel=0.1)
    for sy in (-1, 1):
        K.box(f"Pelt_SealY_{sy}", (w, 1.4, h * 0.2), (0, sy * (d / 2 - 0.7), h * 0.5), dark("Pelt_Seal"), bevel=0.1)
    for sy in (-1, 1):
        wire(f"Pelt_Wire_{sy}", [(w / 2 - 2.0, sy * (d / 2 - 2.0), 1.0), (w / 2 + 3.0, sy * (d / 2 + 1.0), 1.2), (w / 2 + 7.0, sy * (d / 2 + 3.0), 1.6)], radius=0.8, color="#D22B2D" if sy < 0 else "#1A1A1A")
    label(cfg.get("marking", "TEC1-12706"), 1.3, 0, 0, h * 0.97, "#8A8A85", bold=True)
    sense_node("ANIM_Sense", 0, 0, h * 1.02, (w * 0.5, d * 0.5, 1.0), "#60A5FA")


def build_solenoid_valve(cfg):
    """Brass solenoid valve: threaded body + black coil cap + wires."""
    w, d, h = cfg["bbox"]
    K.cyl("SV_Body", d * 0.32, w * 0.8, (0, 0, h * 0.62), M("SV_Brass", "#B08D57", metallic=0.9, roughness=0.35), rot=_deg((0, math.pi / 2, 0)), verts=28, bevel=0.5)
    # threaded ports
    for sx in (-1, 1):
        K.cyl(f"SV_Port_{sx}", d * 0.36, 2.2, (sx * (w / 2 - 2.0), 0, h * 0.62), M("SV_Thread", "#9A7A45", metallic=0.9, roughness=0.5), rot=_deg((0, math.pi / 2, 0)), verts=22, bevel=0.2)
        K.ring(f"SV_Nut_{sx}", d * 0.42, d * 0.36, 2.0, (sx * (w / 2 - 4.0), 0, h * 0.62), steel("SV_Nut"), rot=_deg((0, math.pi / 2, 0)), verts=6)
    K.box("SV_Coil", (w * 0.34, d * 0.7, h * 0.55), (0, 0, h * 0.28), M("SV_Coil", "#14161C", roughness=0.6), bevel=0.8)
    K.box("ANIM_Armature_SV_Coil", (w * 0.2, d * 0.3, 1.0), (0, 0, h * 0.5), M("SV_Move", "#8A6B3A", metallic=0.8), bevel=0.1)
    for k in range(2):
        wire(f"SV_Wire_{k}", [(0, -d * 0.3, h * 0.1), (2.0 + k * 2.0, -d * 0.5, h * 0.2), (5.0 + k * 3.0, -d * 0.9, h * 0.35)], radius=0.7, color=["#D22B2B", "#1A1A1A"][k])
    label(cfg.get("marking", "12V"), 1.4, 0, d * 0.32, h * 0.52, "#D0D0D0", bold=True)
    sense_node("ANIM_Sense", 0, 0, h * 0.95, (w * 0.2, d * 0.4, 1.2), "#EF4444")


def build_laser_module(cfg):
    """Laser emitter: metal barrel + aperture + 3-pin header."""
    w, d, h = cfg["bbox"]
    br = min(w, d) * 0.24
    K.cyl("Laser_Barrel", br, w * 0.6, (-w * 0.05, 0, h * 0.5), metal("Laser_Metal"), rot=_deg((0, math.pi / 2, 0)), verts=24, bevel=0.3)
    K.cyl("Laser_Aperture", br * 0.4, 0.8, (w * 0.26, 0, h * 0.5), M("Laser_Glass", "#7A1A1A", roughness=0.1, emission="#C02020", emission_strength=1.5), rot=_deg((0, math.pi / 2, 0)), verts=14, bevel=0.05)
    K.box("Laser_Board", (w * 0.5, d * 0.9, 1.4), (-w * 0.2, 0, 1.2), M("Laser_PCB", "#1553A0", roughness=0.55), bevel=0.15)
    xs = header_xs(3, w * 0.5, margin=2.0)
    header("Laser_Pin", xs, -d / 2 + 2.0, 1.4, pin_h=5.5)
    for i, pid in enumerate(["S", "V", "G"]):
        label(pid, 0.8, xs[i], -d / 2 + 4.4, 1.5, name=f"LL_{i}")
    label(cfg.get("marking", "650nm"), 1.1, -w * 0.05, 0, h * 0.9, "#D0D0D0", bold=True)
    sense_node("ANIM_Sense", w * 0.26, 0, h * 0.5, (3.0, 3.0, 1.2), "#EF4444")


def build_speaker_mini(cfg):
    """Round mylar mini speaker with two solder tabs."""
    w, d, h = cfg["bbox"]
    r = min(w, d) / 2 - 0.5
    K.cyl("Spk_Cone", r, h * 0.55, (0, 0, h * 0.35), M("Spk_Black", "#14161C", roughness=0.65), verts=36, bevel=0.5)
    K.cyl("Spk_Mylar", r * 0.82, 0.4, (0, 0, h * 0.64), M("Spk_Mylar", "#2A2E35", roughness=0.4), verts=32, bevel=0.1)
    K.cyl("Spk_Dust", r * 0.3, 0.7, (0, 0, h * 0.68), M("Spk_Dust", "#3A4048", roughness=0.35), verts=24, bevel=0.2)
    K.ring("Spk_Rim", r, r - 1.4, h * 0.1, (0, 0, h * 0.08), M("Spk_Rim", "#20242A", roughness=0.6), verts=36)
    for sx in (-1, 1):
        K.box(f"Spk_Tab_{sx}", (2.4, 1.4, 0.5), (sx * (r - 2.0), d / 2 - 1.0, h * 0.1), metal("Spk_Tab"), bevel=0.05)
    label(cfg.get("marking", "8R 0.5W"), 1.2, 0, 0, h * 0.68, "#C8C8C8", bold=True)
    sense_node("ANIM_Sense", 0, 0, h * 0.75, (r * 0.8, r * 0.8, 1.2), "#A78BFA")


def build_slide_pot(cfg):
    """Slide potentiometer: track + finger knob + 3 pins."""
    w, d, h = cfg["bbox"]
    K.box("SP_Base", (w * 0.9, d * 0.8, 2.0), (0, 0, 1.0), M("SP_Black", "#14161C", roughness=0.6), bevel=0.3)
    K.box("SP_Track", (w * 0.8, d * 0.3, 0.8), (0, -d * 0.1, 2.4), M("SP_Track", "#2A2E35", roughness=0.4), bevel=0.1)
    K.box("SP_Knob", (6.0, d * 0.6, 5.0), (-w * 0.28, 0, 4.5), M("SP_Knob", "#C8CCD2", roughness=0.45), bevel=1.2)
    K.box("SP_KnobGrip", (6.0, d * 0.22, 1.2), (-w * 0.28, 0, 7.2), dark("SP_Grip"), bevel=0.2)
    for k in range(3):
        K.cyl(f"SP_Pin_{k}", 0.32, 3.4, (-2.5 + k * 2.54, d / 2 - 3.0, 0.0), metal(), rot=_deg((math.pi / 2, 0, 0)), verts=8, bevel=0.02)
    # mounting tabs
    for sx in (-1, 1):
        K.box(f"SP_Tab_{sx}", (2.6, 1.2, 1.2), (sx * (w * 0.45), -d / 2 + 2.0, 1.2), metal("SP_Tab"), bevel=0.1)
    sense_node("ANIM_Sense", -w * 0.28, 0, 7.8, (5.0, 4.0, 1.0), "#A78BFA")


def build_vibration_coin(cfg):
    """Coin vibration motor with adhesive pad and flying leads."""
    w, d, h = cfg["bbox"]
    r = min(w, d) / 2 - 0.5
    K.cyl("VC_Motor", r, h * 0.6, (0, 0, h * 0.3), M("VC_Metal", "#B8BDC4", metallic=0.9, roughness=0.3), rot=_deg((math.pi / 2, 0, 0)), verts=30, bevel=0.3)
    K.cyl("VC_Eccentric", r * 0.55, h * 0.65, (r * 0.3, 0, h * 0.3), dark("VC_Ecc"), rot=_deg((math.pi / 2, 0, 0)), verts=24, bevel=0.2)
    K.cyl("ANIM_Spin_X_VC_Eccentric", r * 0.2, h * 0.7, (r * 0.3, 0, h * 0.3), M("Spin_Mark6", "#D4A437"), rot=_deg((math.pi / 2, 0, 0)), verts=8)
    K.box("VC_Pad", (w * 0.9, d * 0.9, 0.4), (0, 0, 0.2), M("VC_Pad", "#E8E8E8", roughness=0.8), bevel=0.1)
    for sy in (-1, 1):
        wire(f"VC_Lead_{sy}", [(0, sy * (r - 1.0), h * 0.3), (0, sy * (r + 4.0), h * 0.35), (1.5, sy * (r + 8.0), h * 0.5)], radius=0.4, color=("#D22B2B" if sy < 0 else "#1A1A1A"))
    sense_node("ANIM_Sense", 0, 0, h * 0.8, (r, r, 1.0), "#EF4444")


def build_linear_actuator(cfg):
    """12 V linear actuator: cylinder body + extension rod + clevis ends."""
    w, d, h = cfg["bbox"]
    body_r = min(d, h) / 2 - 1.5
    K.cyl("LA_Body", body_r, w * 0.55, (-w * 0.12, 0, body_r + 1.0), M("LA_Black", "#14161C", roughness=0.55), rot=_deg((0, math.pi / 2, 0)), verts=28, bevel=0.6)
    K.cyl("LA_Rod", body_r * 0.35, w * 0.42, (w * 0.28, 0, body_r + 1.0), metal("LA_Rod"), rot=_deg((0, math.pi / 2, 0)), verts=14, bevel=0.05)
    K.cyl("LA_Rod_Clevis", body_r * 0.6, 3.0, (w * 0.46, 0, body_r + 1.0), M("LA_Clevis", "#8A9098", metallic=0.85, roughness=0.4), rot=_deg((math.pi / 2, 0, 0)), verts=16, bevel=0.2)
    K.cyl("LA_Rear_Clevis", body_r * 0.8, 4.0, (-w * 0.44, 0, body_r + 1.0), M("LA_Clevis2", "#8A9098", metallic=0.85, roughness=0.4), rot=_deg((math.pi / 2, 0, 0)), verts=16, bevel=0.2)
    for k in range(2):
        wire(f"LA_Wire_{k}", [(-w * 0.1, -body_r - 1.0, 2.0), (-w * 0.06 + k * 3.0, -body_r - 6.0, 2.5), (-w * 0.02 + k * 6.0, -body_r - 11.0, 3.5)], radius=0.8, color=["#D22B2B", "#1A1A1A"][k])
    sense_node("ANIM_Sense", 0, 0, body_r * 2 + 1.5, (body_r * 2, body_r * 2, 1.2), "#EF4444")



def build_cell_sensor_board(cfg):
    """Electrochemical cell module (ZE08 / ME2-O2): PCB + round gold cell + UART header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    cell_r = min(w, d) * 0.3
    K.cyl("Cell_Body", cell_r, h - t - 4.0, (-w * 0.1, 0, t + (h - t - 4.0) / 2 + 1.0), M("Cell_Gold", "#C8A23A", metallic=0.85, roughness=0.35), verts=32, bevel=0.6)
    K.ring("Cell_Rim", cell_r + 0.4, cell_r - 0.6, 1.0, (-w * 0.1, 0, t + h - t - 3.4), M("Cell_Rim", "#8A6B3A", metallic=0.9), verts=32)
    K.cyl("Cell_Hole", cell_r * 0.35, 0.6, (-w * 0.1, 0, h - 2.0), dark("Cell_Hole"), verts=16, bevel=0.05)
    chip("Cell_MCU", 4.2, 3.0, 1.0, w * 0.25, -d * 0.2, t, pins=8)
    trim_pot("CellPot", w / 2 - 5.0, d / 2 - 5.0, t, size=4.2)
    _header_row(cfg, d / 2 - 1.8, t)
    label(cfg.get("marking", cfg["id"].upper()[:8]), 1.3, w * 0.15, -d / 2 + 2.2, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", w / 2 - 3.2, -d / 2 + 3.2, t, "Green", "#22C55E", r=0.55, h=0.55)
    sense_node("ANIM_Sense", -w * 0.1, 0, h - 1.6, (cell_r * 1.2, cell_r * 1.2, 1.2), "#F59E0B")


def build_ir_temp_can(cfg):
    """MLX90614 IR thermometer: breakout + metal TO-can with IR window."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_PURPLE))
    silk_border(w, d, t)
    can_r = min(w, d) * 0.26
    K.cyl("IR_Can", can_r, 4.6, (0, 0, t + 2.3), metal("IR_Can_Metal"), verts=28, bevel=0.4)
    K.cyl("IR_Filter", can_r * 0.55, 0.5, (0, 0, t + 4.8), M("IR_Filter", "#5A1A1A", roughness=0.15, coat=0.7), verts=20, bevel=0.1)
    for k in range(4):
        K.cyl(f"IR_Leg_{k}", 0.25, 2.0, (-1.5 + k * 1.0, -can_r - 0.8, t + 1.0), metal(), verts=8, bevel=0.02)
    _header_row(cfg, d / 2 - 1.7, t)
    label(cfg.get("marking", "MLX90614"), 1.1, 0, -d / 2 + 2.2, t + 0.08, bold=True)
    sense_node("ANIM_Sense", 0, 0, t + 5.2, (can_r * 1.2, can_r * 1.2, 1.2), "#EF4444")


def _pill_common(cfg, color):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, color, holes=True, holes_inset=2.0, hole_r=1.0)
    silk_border(w, d, t)
    K.box("Pill_USB", (w * 0.13, d * 0.4, 4.6), (-w / 2 + 2.2, 0, t + 2.3), metal("Pill_USB"), bevel=0.4)
    chip("Pill_MCU", 12.0, 5.0, 1.8, w * 0.1, 0, t, label_text=cfg.get("marking", "STM32"), pins=48)
    K.box("Pill_Crystal", (3.2, 2.0, 1.2), (w * 0.28, d * 0.2, t + 0.6), metal("Pill_Xtal"), bevel=0.3)
    for k in range(2):  # BOOT0 / BOOT1 jumpers
        K.box(f"Pill_Jumper_{k}", (1.8, 1.8, 1.0), (-w * 0.1, -d * 0.3 + k * 3.0, t + 0.5), gold("Pill_Jmp"), bevel=0.05)
    led_node("ANIM_LED_Green", w * 0.3, -d * 0.28, t, "Green", "#22C55E", r=0.5, h=0.5)
    button_node("ANIM_Button_RESET", w * 0.38, d * 0.28, t, r=1.4, h=1.3)


def build_board_stm32pill(cfg):
    """Blue/Black Pill: 2x18 dual-row headers + ARM chip."""
    w, d, h = cfg["bbox"]
    _pill_common(cfg, pcb_mat(cfg.get("color", "#1A56A8")))
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(18, w, margin=3.0, spacing=2.3), side * (d / 2 - 1.4), 1.6, pin_h=max(5.0, h - 1.6 - 2.0), base_h=1.8)


def build_board_microbit(cfg):
    """micro:bit: edge connector + 5x5 LED matrix + 2 buttons + radio."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_GREEN, holes=True, holes_inset=2.5, hole_r=1.6)
    silk_border(w, d, t)
    # edge connector gold fingers along the bottom
    for k in range(21):
        K.box(f"MB_Finger_{k}", (1.4, 2.6, 0.15), (-w * 0.42 + k * w * 0.042, -d / 2 + 2.0, t + 0.08), gold("MB_Finger"), bevel=0.0)
    # 5x5 LED matrix centre
    for gx in range(5):
        for gy in range(5):
            led_node(f"ANIM_Screen_Px_{gx}_{gy}", -4.4 + gx * 2.2, 5.0 - gy * 2.2, t, "Red", "#E23B3B", r=0.75, h=0.7)
    button_node("ANIM_Button_A", -w * 0.3, -d * 0.28, t, r=2.6, h=2.4)
    button_node("ANIM_Button_B", w * 0.3, -d * 0.28, t, r=2.6, h=2.4)
    chip("MB_nRF", 5.0, 4.6, 1.2, 0, d * 0.3, t, label_text="nRF52833", pins=48)
    K.box("MB_Radio", (3.4, 2.0, 0.4), (0, d * 0.42, t + 0.2), gold("MB_Ant"), bevel=0.0)
    label("micro:bit", 2.0, 0, d * 0.02, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", -w * 0.12, d * 0.44, t, "Green", "#22C55E", r=0.6, h=0.6)


def build_board_teensy(cfg):
    """Teensy: long black board + dual headers + micro-USB + 4.1 SD edge."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLACK, holes=True, holes_inset=1.8, hole_r=0.9)
    silk_border(w, d, t)
    K.box("TNS_USB", (w * 0.08, d * 0.4, 4.2), (-w / 2 + 2.0, 0, t + 2.1), metal("TNS_USB"), bevel=0.4)
    chip("TNS_MCU", 14.0, 4.6, 1.6, 0, 0, t, label_text=cfg.get("marking", "IMXRT1062"), pins=36)
    button_node("ANIM_Button_PROG", -w * 0.2, -d * 0.3, t, r=1.3, h=1.2)
    K.box("TNS_SD", (7.0, d * 0.35, 2.2), (w / 2 - 4.5, 0, t + 1.1), steel("TNS_SD"), bevel=0.2)
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(24, w, margin=4.0, spacing=2.3), side * (d / 2 - 1.4), t, pin_h=max(5.0, h - t - 2.0), base_h=1.8)
    led_node("ANIM_LED_Green", w * 0.16, d * 0.3, t, "Green", "#22C55E", r=0.5, h=0.5)


def build_board_supermini(cfg):
    """Tiny ESP32-C3/C6 Super Mini or XIAO-class board with USB-C + antenna."""
    w, d, h = cfg["bbox"]
    t = 1.2
    pcb(cfg, w, d, t, PCB_BLACK, holes=True, holes_inset=1.4, hole_r=0.8)
    silk_border(w, d, t)
    K.box("SM_USB", (w * 0.22, d * 0.34, 4.0), (-w / 2 + 2.6, 0, t + 2.0), metal("SM_USB"), bevel=0.4)
    K.box("SM_Shield", (w * 0.34, d * 0.42, 3.0), (w * 0.12, 0, t + 1.5), metal("SM_Shield"), bevel=0.3)
    # meander PCB antenna
    for k in range(5):
        K.box(f"SM_Ant_{k}", (0.5, d * 0.4, 0.12), (w / 2 - 2.5 + (k % 2) * 1.2, -d * 0.2 + (k // 2) * d * 0.16, t + 0.06), gold("SM_Ant"), bevel=0.0)
    button_node("ANIM_Button_BOOT", -w * 0.1, -d * 0.32, t, r=1.1, h=1.0)
    button_node("ANIM_Button_RST", w * 0.3, -d * 0.32, t, r=1.1, h=1.0)
    led_node("ANIM_LED_Blue", 0, d * 0.36, t, "Blue", "#3B82F6", r=0.45, h=0.45)
    # castellated edge pads
    for side in (-1, 1):
        xs = header_xs(5 if w < 25 else 7, w, margin=2.0, spacing=2.0)
        header(f"Header_{side}", xs, side * (d / 2 - 1.2), t, pin_h=max(4.0, h - t - 2.0), base_h=1.4, pin_r=0.28)


def build_board_sbc_nano(cfg):
    """Raspberry Pi Zero 2 W: tiny Linux SBC with mini-HDMI + camera connector."""
    w, d, h = cfg["bbox"]
    t = 1.4
    pcb(cfg, w, d, t, PCB_GREEN, holes=True, holes_inset=2.0, hole_r=1.2)
    silk_border(w, d, t)
    chip("Z2W_SoC", 9.0, 9.0, 1.2, w * 0.05, 0, t, label_text="RP3A0", pins=40)
    chip("Z2W_SDRAM", 5.5, 5.5, 1.0, -w * 0.16, -d * 0.12, t)
    K.box("Z2W_USB", (w * 0.13, d * 0.22, 3.4), (w / 2 - 4.0, d * 0.3, t + 1.7), metal("Z2W_USB"), bevel=0.3)
    K.box("Z2W_HDMI", (w * 0.1, d * 0.26, 3.6), (w / 2 - 4.0, -d * 0.18, t + 1.8), metal("Z2W_HDMI"), bevel=0.3)
    K.box("Z2W_USBPower", (w * 0.1, d * 0.2, 3.4), (-w / 2 + 3.0, -d * 0.1, t + 1.7), metal("Z2W_USBP"), bevel=0.3)
    K.box("Z2W_Camera", (w * 0.16, d * 0.12, 2.0), (w * 0.1, -d / 2 + 3.0, t + 1.0), white("Z2W_Cam"), bevel=0.2)
    K.box("Z2W_Wifi", (5.0, 4.0, 1.6), (w * 0.06, d * 0.3, t + 0.8), metal("Z2W_Wifi"), bevel=0.3)
    # unpopulated 40-pin GPIO holes
    xs = header_xs(20, w, margin=6.0, spacing=2.54)
    for r in range(2):
        for i, x in enumerate(xs):
            K.cyl(f"Z2W_GPIO_{r}_{i}", 0.5, t + 0.2, (x, d / 2 - 2.6 - r * 2.54, t / 2), gold("Z2W_Pin"), verts=10, bevel=0.0)
    label("Raspberry Pi Zero 2 W", 1.1, -w * 0.1, d * 0.1, t + 0.08, bold=True)


def build_board_sbc_ai(cfg):
    """Jetson Nano devkit: big carrier + heatsink + fan + 4 USB + Ethernet."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_GREEN, holes=True, holes_inset=3.0, hole_r=1.8)
    silk_border(w, d, t)
    # 40-pin GPIO header
    xs = header_xs(20, w, margin=10.0, spacing=2.54)
    for r in range(2):
        header(f"GPIO_{r}", xs, d / 2 - 3.0 - r * 2.54, t, pin_h=max(6.0, h - t - 10.0), base_h=2.2)
    # big heatsink + fan centre
    K.box("AI_Module", (22.0, 22.0, 4.5), (w * 0.1, -d * 0.05, t + 2.2), M("AI_Mod", "#14161C", roughness=0.5), bevel=0.8)
    for k in range(9):
        K.box(f"AI_Fin_{k}", (1.4, 20.0, h - t - 9.0), (w * 0.1 - 8.4 + k * 2.1, -d * 0.05, t + 4.5 + (h - t - 9.0) / 2), black("AI_Fin"), bevel=0.1)
    K.box("AI_Fan", (18.0, 18.0, 4.0), (w * 0.1, -d * 0.05, h - 3.0), M("AI_Fan", "#20242A", roughness=0.6), bevel=0.8)
    for k in range(5):
        ang = k * 2 * math.pi / 5
        K.box(f"AI_FanBlade_{k}", (7.0, 2.4, 0.6), (w * 0.1 + math.cos(ang) * 3.4, -d * 0.05 + math.sin(ang) * 3.4, h - 1.2), M("AI_Blade", "#2A3038"), rot=_deg((0, 0, ang + 0.9)), bevel=0.2)
    # ports along -X
    for i in range(4):
        K.box(f"AI_USB_{i}", (w * 0.13, d * 0.1, 6.5), (-w / 2 + 8.0, -d * 0.32 + i * d * 0.16, t + 3.25), metal("AI_USBShell"), bevel=0.4)
    K.box("AI_Ethernet", (w * 0.15, d * 0.14, 10.0), (-w / 2 + 8.5, d * 0.34, t + 5.0), metal("AI_Eth"), bevel=0.5)
    K.box("AI_HDMI", (w * 0.08, d * 0.2, 4.0), (-w * 0.28, -d / 2 + 5.0, t + 2.0), metal("AI_HDMI"), bevel=0.3)
    K.box("AI_USBC", (w * 0.1, d * 0.1, 3.4), (w * 0.34, -d / 2 + 5.0, t + 1.7), metal("AI_USBC"), bevel=0.3)
    label("Jetson Nano", 2.6, -w * 0.02, d * 0.2, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", w * 0.3, d * 0.4, t, "Green", "#22C55E", r=0.8, h=0.8)


def build_board_feather(cfg):
    """Adafruit Feather: blue board + stacking headers + LiPo connector."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_BLUE, holes=True, holes_inset=2.0, hole_r=1.3)
    silk_border(w, d, t)
    K.box("FT_USB", (w * 0.13, d * 0.3, 4.4), (-w / 2 + 3.0, d * 0.1, t + 2.2), metal("FT_USB"), bevel=0.4)
    K.box("FT_Shield", (w * 0.26, d * 0.5, 3.0), (w * 0.16, 0, t + 1.5), metal("FT_Shield"), bevel=0.4)
    for k in range(4):
        K.box(f"FT_Ant_{k}", (0.5, d * 0.36, 0.12), (w * 0.36 + k * 1.4, 0, t + 0.06), gold("FT_Ant"), bevel=0.0)
    chip("FT_MCU", 7.0, 5.0, 1.2, -w * 0.05, -d * 0.2, t, label_text="ESP32", pins=36)
    K.box("FT_LiPo", (7.0, 4.6, 2.4), (w * 0.08, d * 0.34, t + 1.2), white("FT_LiPo"), bevel=0.3)
    button_node("ANIM_Button_RST", -w * 0.32, -d * 0.34, t, r=1.5, h=1.4)
    K.cyl("FT_UserSw", 1.2, 1.0, (w * 0.3, -d * 0.36, t + 0.5), dark("FT_Sw"), verts=14, bevel=0.2)
    led_node("ANIM_LED_Blue", -w * 0.2, d * 0.36, t, "Blue", "#3B82F6", r=0.5, h=0.5)
    led_node("ANIM_LED_Red", -w * 0.14, d * 0.36, t, "Red", "#EF4444", r=0.5, h=0.5)
    for side in (-1, 1):
        _board_headers(f"Header_{side}", header_xs(12, w, margin=4.0, spacing=2.54), side * (d / 2 - 1.6), t, pin_h=max(6.0, h - t - 2.0), base_h=2.2)
    label("Feather ESP32", 1.7, -w * 0.04, -d * 0.08, t + 0.08, bold=True)


def build_board_enclosed(cfg):
    """Enclosed dev kit (M5Stack): black box + screen + side buttons + grooves."""
    w, d, h = cfg["bbox"]
    K.box("M5_Body", (w, d, h * 0.92), (0, 0, h * 0.46), M("M5_Black", "#17181C", roughness=0.6), bevel=2.0)
    screen_plane("ANIM_Screen", w * 0.72, d * 0.6, 0, d * 0.06, h * 0.6, color="#0A0F18")
    K.box("M5_Bezel", (w * 0.84, d * 0.7, 0.4), (0, d * 0.06, h * 0.585), dark("M5_Bezel"), bevel=0.6)
    for sx in (-1, 1):  # side fire buttons
        K.cyl(f"M5_SideBtn_{sx}", 1.4, 1.6, (sx * (w / 2 + 0.4), d * 0.28, h * 0.32), M("M5_Btn", "#C03028", roughness=0.5), rot=_deg((0, math.pi / 2, 0)), verts=16, bevel=0.2)
    # bottom grooves / pins
    for k in range(6):
        K.cyl(f"M5_Pin_{k}", 0.45, 2.0, (-w * 0.3 + k * w * 0.12, -d / 2 - 0.2, h * 0.12), gold("M5_Pin"), rot=_deg((math.pi / 2, 0, 0)), verts=8, bevel=0.02)
    K.box("M5_SdSlot", (w * 0.3, 2.0, 1.6), (w * 0.2, d / 2, h * 0.2), dark("M5_Sd"), bevel=0.15)
    label(cfg.get("marking", "M5Stack"), 1.9, 0, -d * 0.34, h * 0.92, "#B8BCC2", bold=True)


def build_board_digispark(cfg):
    """Digispark ATtiny85: tiny board with USB-A plug."""
    w, d, h = cfg["bbox"]
    t = 1.4
    pcb(cfg, w, d, t, PCB_BLUE, holes=True, holes_inset=1.5, hole_r=0.8)
    silk_border(w, d, t)
    K.box("DGS_USBA", (w * 0.3, d * 0.55, 4.2), (-w / 2 + 3.5, 0, t + 2.1), metal("DGS_USBShell"), bevel=0.2)
    K.box("DGS_Pad1", (w * 0.12, d * 0.1, 0.6), (-w / 2 + 2.0, -d * 0.1, t + 4.2), M("DGS_Pad", "#E8E8E8", roughness=0.5), bevel=0.0)
    chip("DGS_Tiny", 4.6, 4.0, 1.2, w * 0.2, 0, t, label_text="ATtiny85", pins=8)
    for k in range(5):
        K.cyl(f"DGS_Pin_{k}", 0.4, 3.2, (w / 2 - 3.0 - k * 2.0, d / 2 - 2.0, 0.0), gold("DGS_Pin"), rot=_deg((math.pi / 2, 0, 0)), verts=8, bevel=0.02)
    button_node("ANIM_Button_RESET", w * 0.06, -d * 0.3, t, r=1.0, h=0.9)
    led_node("ANIM_LED_Red", w * 0.4, -d * 0.3, t, "Red", "#EF4444", r=0.4, h=0.4)
    label("Digispark", 1.0, w * 0.1, d * 0.3, t + 0.08, bold=True)


def build_board_nucleo(cfg):
    """Nucleo-64: big education board + Arduino + morpho headers + ST-LINK."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, PCB_TEAL, holes=True, holes_inset=2.5, hole_r=1.6)
    silk_border(w, d, t)
    chip("NUC_MCU", 15.0, 15.0, 1.6, 0, -d * 0.05, t, label_text=cfg.get("marking", "STM32F103RB"), pins=64)
    # ST-LINK USB + prog switch
    K.box("NUC_USB", (w * 0.1, d * 0.2, 6.4), (-w / 2 + 5.0, d * 0.36, t + 3.2), metal("NUC_USB"), bevel=0.4)
    K.box("NUC_STLink", (w * 0.22, d * 0.16, 2.0), (-w * 0.32, d * 0.36, t + 1.0), dark("NUC_STL"), bevel=0.3)
    K.box("NUC_Programmer", (w * 0.16, d * 0.1, 1.2), (-w * 0.18, d * 0.36, t + 0.6), M("NUC_Sw", "#E8E8E8", roughness=0.5), bevel=0.2)
    button_node("ANIM_Button_RESET", -w * 0.05, -d * 0.4, t, r=1.8, h=1.7)
    button_node("ANIM_Button_USER", w * 0.12, -d * 0.4, t, r=1.8, h=1.7)
    # Arduino-style header row + single morpho row per side (keeps GLB under budget)
    xs = header_xs(12, w, margin=8.0, spacing=2.54)
    header("NUC_Arduino_0", xs, d / 2 - 3.0, t, pin_h=max(6.5, h - t - 2.0), base_h=2.4)
    for side in (-1, 1):
        _board_headers(f"NUC_Morpho_{side}", header_xs(12, w * 0.6, margin=4.0, spacing=2.54), side * (d * 0.2), t, pin_h=6.5, base_h=2.4)
    led_node("ANIM_LED_Green", w * 0.3, -d * 0.44, t, "Green", "#22C55E", r=0.7, h=0.7)
    label("NUCLEO-64", 2.2, w * 0.28, -d * 0.3, t + 0.08, bold=True)


def build_battery_18650(cfg):
    """Bare 18650 cell: cylinder along X + wrapper caps."""
    w, d, h = cfg["bbox"]
    r = min(d, h) / 2 - 0.5
    K.cyl("Cell_Body", r, w, (0, 0, h / 2), M("Cell_Wrap", cfg.get("color", "#1E5A8C"), roughness=0.55), rot=_deg((0, math.pi / 2, 0)), verts=36, bevel=0.3)
    K.cyl("Cell_Plus", r * 0.35, 0.6, (-w / 2 - 0.3, 0, h / 2), metal("Cell_Plus"), rot=_deg((0, math.pi / 2, 0)), verts=18, bevel=0.05)
    K.ring("Cell_Minus", r * 0.75, r * 0.35, 0.4, (w / 2 + 0.2, 0, h / 2), metal("Cell_Minus"), rot=_deg((0, math.pi / 2, 0)), verts=28)
    label(cfg.get("marking", "18650 3.7V"), 1.5, 0, 0, h - 0.2, "#F0F0EA", bold=True)
    sense_node("ANIM_Sense", 0, 0, h - 0.1, (r, r, 1.0), "#F59E0B")


def build_battery_holder_18650(cfg):
    """18650 spring-contact holder (1-2 cells)."""
    w, d, h = cfg["bbox"]
    n = cfg.get("cells", 1)
    seg = w / n
    K.box("BH_Shell", (w, d, h * 0.75), (0, 0, h * 0.38), M("BH_Black", "#14161C", roughness=0.65), bevel=1.2)
    for k in range(n):
        cx = -w / 2 + seg * (k + 0.5)
        K.box(f"BH_Slot_{k}", (seg * 0.78, d * 0.78, h * 0.4), (cx, 0, h * 0.62), dark("BH_Slot"), bevel=0.4)
        K.box(f"BH_Spring_{k}", (3.5, d * 0.5, 2.2), (cx + seg * 0.32, 0, h * 0.3), metal("BH_Spring"), bevel=0.3)
        K.box(f"BH_Tab_{k}", (2.5, d * 0.5, 1.4), (cx - seg * 0.34, 0, h * 0.3), metal("BH_Tab"), bevel=0.1)
    for k in range(2):
        wire(f"BH_Lead_{k}", [(-w / 2 + 2.0, -d * 0.3 - k * 3.0, 1.0), (-w / 2 - 4.0, -d * 0.3 - k * 4.0, 1.2), (-w / 2 - 8.0, -d * 0.3 - k * 5.0, 1.6)], radius=0.8, color=["#D22B2B", "#1A1A1A"][k])
    sense_node("ANIM_Sense", 0, 0, h * 0.78, (w * 0.5, d * 0.4, 1.0), "#F59E0B")


def build_coin_cell_holder(cfg):
    """CR2032 holder with coin cell installed."""
    w, d, h = cfg["bbox"]
    r = min(w, d) / 2 - 1.5
    K.ring("CR_Holder", r + 1.2, r - 0.6, h * 0.75, (0, 0, h * 0.4), metal("CR_Metal"), verts=36)
    K.cyl("CR_Cell", r - 0.8, h * 0.4, (0, 0, h * 0.5), metal("CR_Cell"), verts=32, bevel=0.15)
    K.cyl("CR_Bracket", r * 0.3, h * 0.85, (0, 0, h * 0.45), steel("CR_Bracket"), verts=16, bevel=0.2)
    for k in range(2):
        K.box(f"CR_Tab_{k}", (1.6, 2.0, 0.5), (-1.0 + k * 2.0, -r - 1.5, 0.4), metal("CR_Tab"), bevel=0.05)
    label(cfg.get("marking", "CR2032"), 1.1, 0, 0, h * 0.9, "#1A1A1A", bold=True)
    sense_node("ANIM_Sense", 0, 0, h * 0.95, (r, r, 1.0), "#F59E0B")


def build_powerbank_module(cfg):
    """IP5306 power bank board: USB-A out + micro-USB in + inductor + buttons."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    K.box("PB_USBA", (w * 0.2, d * 0.42, 7.0), (w * 0.22, d * 0.1, t + 3.5), metal("PB_USBA"), bevel=0.3)
    K.box("PB_USBMicro", (w * 0.12, d * 0.28, 4.0), (-w / 2 + 3.5, -d * 0.1, t + 2.0), dark("PB_Micro"), bevel=0.4)
    K.box("PB_Inductor", (w * 0.22, d * 0.36, 5.0), (0, 0, t + 2.5), M("PB_Ind", "#14161C", roughness=0.5), bevel=0.6)
    chip("PB_IC", 5.0, 4.0, 1.0, -w * 0.28, d * 0.24, t, label_text="IP5306", pins=16)
    K.cyl("PB_Button", 1.6, 1.6, (-w * 0.2, -d * 0.34, t + 0.8), black("PB_Btn"), verts=16, bevel=0.3)
    # battery pads
    for k in range(2):
        K.box(f"PB_BatPad_{k}", (3.0, 4.0, 0.4), (w * 0.36 - k * 5.0, -d * 0.34, t + 0.2), gold("PB_Bat"), bevel=0.0)
    led_node("ANIM_LED_Blue", w * 0.1, d * 0.38, t, "Blue", "#3B82F6", r=0.6, h=0.6)
    led_node("ANIM_LED_Green", w * 0.05, d * 0.38, t, "Green", "#22C55E", r=0.6, h=0.6)
    label(cfg.get("marking", "IP5306"), 1.4, -w * 0.1, -d * 0.1, t + 0.08, bold=True)
    sense_node("ANIM_Sense", 0, 0, t + 5.5, (w * 0.2, d * 0.3, 1.2), "#F59E0B")


def build_bms_board(cfg):
    """Li-ion BMS protection board: MOSFET row + balance header + pads."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_GREEN))
    silk_border(w, d, t)
    for k in range(4):
        chip(f"BMS_FET_{k}", 6.0, 4.0, 1.4, -w * 0.22 + k * (w * 0.15), d * 0.2, t, label_text="MOS", pins=8)
    for k in range(4):  # balance connector
        K.cyl(f"BMS_Bal_{k}", 0.5, 4.0, (-w * 0.3 + k * 2.2, -d / 2 + 2.5, 0.0), gold("BMS_Pin"), rot=_deg((math.pi / 2, 0, 0)), verts=8, bevel=0.02)
    # pad solder points
    for k in range(4):
        K.cyl(f"BMS_Pad_{k}", 1.6, 0.3, (w * 0.2 + (k % 2) * 5.0, -d * 0.25 + (k // 2) * 8.0, t + 0.15), gold("BMS_Pad"), verts=14, bevel=0.0)
    chip("BMS_IC", 4.5, 3.5, 1.0, w * 0.28, d * 0.3, t, label_text="BMS", pins=16)
    label("B-" if False else cfg.get("marking", "BMS 3S"), 1.3, -w * 0.2, -d * 0.1, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", w / 2 - 3.0, -d / 2 + 3.0, t, "Green", "#22C55E", r=0.5, h=0.5)
    sense_node("ANIM_Sense", 0, 0, t + 2.0, (w * 0.2, d * 0.3, 1.2), "#F59E0B")


def build_mini_module(cfg):
    """Tiny buck/boost/LDO module with trimpot + inductor."""
    w, d, h = cfg["bbox"]
    t = 1.2
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    if cfg.get("variant") == "ldo":
        K.box("LDO_Pkg", (w * 0.3, d * 0.4, h - t - 2.0), (0, 0, t + (h - t) / 2 - 0.5), M("LDO_Black", "#14161C", roughness=0.5), bevel=0.3)
        K.box("LDO_Tab", (w * 0.3, d * 0.4, 0.8), (0, d * 0.28, h - 1.4), metal("LDO_Tab"), bevel=0.05)
    else:
        K.box("Mini_Inductor", (w * 0.4, d * 0.42, h - t - 3.0), (0, 0, t + (h - t) / 2 - 1.0), M("Mini_Ind", "#14161C", roughness=0.55), bevel=0.5)
        trim_pot("MiniPot", w / 2 - 3.2, -d / 2 + 3.2, t, size=3.0)
    chip("Mini_IC", 3.0, 2.2, 0.9, -w * 0.28, d * 0.28, t, pins=6)
    # in/out pads
    for k in range(3):
        K.cyl(f"Mini_In_{k}", 0.6, t + 0.3, (-w / 2 + 2.2 + k * 2.2, d / 2 - 2.0, t / 2), gold("Mini_Pin"), verts=10, bevel=0.0)
        K.cyl(f"Mini_Out_{k}", 0.6, t + 0.3, (w / 2 - 2.2 - k * 2.2, -d / 2 + 2.0, t / 2), gold("Mini_Pin2"), verts=10, bevel=0.0)
    label(cfg.get("marking", "BUCK"), 0.9, 0, 0, t + 0.08, bold=True)
    led_node("ANIM_LED_Red", -w * 0.3, -d * 0.3, t, "Red", "#EF4444", r=0.4, h=0.4)
    sense_node("ANIM_Sense", 0, 0, t + 2.0, (w * 0.3, d * 0.3, 1.0), "#F59E0B")


def build_wall_adapter(cfg):
    """Mains wall adapter: white brick + barrel plug on cable."""
    w, d, h = cfg["bbox"]
    K.box("WA_Body", (w, d, h * 0.7), (0, 0, h * 0.35), M("WA_White", "#F0F0EC", roughness=0.6), bevel=2.5)
    # mains pins on the back (facing -Y down onto wall plane)
    for sx in (-1, 1):
        K.box(f"WA_Pin_{sx}", (2.0, 3.0, 1.6), (sx * w * 0.18, -d / 2 + 2.0, h * 0.55), metal("WA_Pin"), bevel=0.1)
    K.box("WA_Label", (w * 0.5, 0.5, h * 0.3), (0, d / 2 - 0.5, h * 0.5), M("WA_Label", "#D8D8D4", roughness=0.6), bevel=0.0)
    wire("WA_Cable", [(0, d / 2 + 1.0, h * 0.4), (0, d / 2 + 8.0, h * 0.35), (4.0, d / 2 + 14.0, h * 0.3)], radius=1.4, color="#1A1A1A")
    K.cyl("WA_Barrel", 2.6, 6.5, (5.5, d / 2 + 18.0, h * 0.3), M("WA_Barrel", "#14161C", roughness=0.5), rot=_deg((0, math.pi / 2, 0)), verts=20, bevel=0.4)
    K.cyl("WA_Tip", 0.9, 1.5, (8.8, d / 2 + 18.0, h * 0.3), metal("WA_Tip"), rot=_deg((0, math.pi / 2, 0)), verts=12, bevel=0.05)
    label(cfg.get("marking", "12V 2A"), 1.8, 0, 0, h * 0.71, "#6B7280", bold=True)
    sense_node("ANIM_Sense", 0, 0, h * 0.72, (w * 0.3, d * 0.3, 1.2), "#F59E0B")


def build_dps_bench(cfg):
    """DPS5005 bench supply module: display + buttons + terminals."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    screen_plane("ANIM_Screen", w * 0.5, d * 0.34, -w * 0.14, 0, t + 2.0, color="#0A1220")
    K.box("DPS_OLEDFrame", (w * 0.56, d * 0.4, 3.5), (-w * 0.14, 0, t + 1.9), dark("DPS_Frame"), bevel=0.5)
    for k in range(2):
        K.cyl(f"DPS_Encoder_{k}", 2.2, 5.0, (w * 0.26, -d * 0.18 + k * d * 0.24, t + 2.4), M("DPS_Enc", "#1A1A1A", roughness=0.5), verts=20, bevel=0.4)
    screw_terminal("DPS_In", -w / 2 + 5.0, -d / 2 + 4.0, t, poles=2)
    screw_terminal("DPS_Out", w / 2 - 5.0, -d / 2 + 4.0, t, poles=2)
    chip("DPS_MCU", 5.0, 4.0, 1.2, w * 0.1, d * 0.34, t, label_text="STM32", pins=20)
    K.box("DPS_Ind", (w * 0.16, d * 0.2, 4.0), (-w * 0.34, d * 0.3, t + 2.0), M("DPS_Ind", "#14161C", roughness=0.5), bevel=0.4)
    led_node("ANIM_LED_Green", w * 0.4, -d / 2 + 3.5, t, "Green", "#22C55E", r=0.6, h=0.6)
    label("DPS5005", 1.6, w * 0.3, -d * 0.34, t + 0.08, bold=True)
    sense_node("ANIM_Sense", -w * 0.14, 0, t + 4.0, (w * 0.4, d * 0.3, 1.2), "#60A5FA")


def build_ethernet_module(cfg):
    """W5500 / ENC28J60: board + RJ45 magjack."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    jw, jd = w * 0.34, d * 0.44
    K.box("Eth_Jack", (jw, jd, h - t - 2.0), (-w * 0.22, 0, t + (h - t) / 2 - 0.8), M("Eth_Shell", "#B8BDC4", metallic=0.85, roughness=0.4), bevel=0.6)
    K.box("Eth_Slot", (jw * 0.4, jd * 1.02, 4.0), (-w * 0.22 + jw * 0.3, 0, t + 5.0), dark("Eth_Slot"), bevel=0.2)
    for k in range(2):  # link LEDs
        led_node(f"ANIM_LED_{'Green' if k == 0 else 'Amber'}", -w * 0.22 - jw * 0.3, -2.0 + k * 4.0, t + 1.0, "Green" if k == 0 else "Amber", "#22C55E" if k == 0 else "#F59E0B", r=0.7, h=0.7)
    chip("Eth_IC", w * 0.2, w * 0.2, 1.4, w * 0.16, -d * 0.24, t, label_text=cfg.get("marking", "W5500"), pins=48)
    _header_row(cfg, d / 2 - 1.8, t)
    sense_node("ANIM_Sense", -w * 0.22, 0, t + (h - t) / 2, (jw * 0.6, jd * 0.6, 1.5), "#A78BFA")


def build_gps_module(cfg):
    """GPS receiver: board + ceramic patch antenna + battery + header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    pw = min(w, d) * 0.62
    K.box("GPS_Patch", (pw, pw, 4.0), (-w * 0.12, 0, t + 2.0), M("GPS_Patch", "#2A2E35", roughness=0.6), bevel=0.3)
    K.box("GPS_PatchTop", (pw * 0.8, pw * 0.8, 0.4), (-w * 0.12, 0, t + 4.2), M("GPS_PatchTop", "#3A4048", roughness=0.55), bevel=0.1)
    K.cyl("GPS_Cell", 6.0, 2.2, (w * 0.28, d * 0.26, t + 1.1), metal("GPS_Cell"), verts=28, bevel=0.2)
    chip("GPS_MCU", 5.0, 4.0, 1.0, w * 0.24, -d * 0.3, t, label_text=cfg.get("marking", "NEO"), pins=24)
    _header_row(cfg, d / 2 - 1.8, t)
    led_node("ANIM_LED_Red", -w * 0.38, -d / 2 + 3.5, t, "Red", "#EF4444", r=0.5, h=0.5)
    sense_node("ANIM_Sense", -w * 0.12, 0, t + 4.6, (pw * 0.5, pw * 0.5, 1.4), "#22D3EE")


def build_xbee_module(cfg):
    """XBee / Zigbee: board + shield-can module + antenna pad."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    mw, md = w * 0.6, d * 0.66
    K.box("XB_Shield", (mw, md, 3.2), (0, 0, t + 1.6), metal("XB_Shield"), bevel=0.4)
    label(cfg.get("marking", "XBEE"), 1.3, 0, 0, t + 3.25, "#20242A", bold=True)
    # castellated module pads
    for k in range(10):
        for sy in (-1, 1):
            K.cyl(f"XB_Pad_{k}_{sy}", 0.5, 2.0, (-mw / 2 + 1.5 + k * (mw - 3) / 9, sy * (md / 2 + 0.6), t + 1.0), gold("XB_Pad"), rot=_deg((math.pi / 2, 0, 0)), verts=8, bevel=0.02)
    K.box("XB_AntPad", (6.0, 3.0, 0.3), (w * 0.34, d * 0.36, t + 0.15), gold("XB_Ant"), bevel=0.0)
    _header_row(cfg, d / 2 - 1.8, t)
    led_node("ANIM_LED_Green", w / 2 - 3.2, -d / 2 + 3.2, t, "Green", "#22C55E", r=0.55, h=0.55)
    sense_node("ANIM_Sense", 0, 0, t + 3.4, (mw * 0.5, md * 0.5, 1.2), "#A78BFA")


def build_rf433_pair(cfg):
    """433 MHz RX + TX pair on one carrier board stand-in."""
    w, d, h = cfg["bbox"]
    t = 1.6
    # transmitter (small, with SAW resonator can)
    txw = w * 0.38
    pcb_tx = pcb(cfg, txw, d * 0.8, t, cfg.get("color", PCB_GREEN), name="PCB_TX")
    K.box("TX_SAW", (txw * 0.5, d * 0.3, 4.0), (-txw * 0.15, 0, t + 2.0), metal("TX_SAW"), bevel=0.4)
    K.cyl("TX_Ant", 0.4, h * 0.8, (txw * 0.36, 0, t + h * 0.4), metal("TX_Ant"), verts=8, bevel=0.02)
    # receiver (bigger superheterodyne with coil + can)
    rx_x = w * 0.32
    K.box("RX_Board", (w * 0.52, d * 0.85, t), (rx_x, 0, t / 2), pcb_mat(cfg.get("color", PCB_BLUE)), bevel=0.1)
    K.box("RX_Border", (w * 0.46, d * 0.76, 0.06), (rx_x, 0, t + 0.03), silk(), bevel=0.0)
    K.box("RX_Can", (w * 0.3, d * 0.24, 5.0), (rx_x, d * 0.2, t + 2.5), metal("RX_Can"), bevel=0.4)
    K.cyl("RX_Coil", 3.0, 3.0, (rx_x - w * 0.14, -d * 0.24, t + 1.5), M("RX_Coil", "#14161C", roughness=0.5), verts=18, bevel=0.3)
    label("RX", 1.6, rx_x, -d * 0.3, t + 0.08, bold=True)
    label("TX", 1.6, -txw * 0.1, -d * 0.3, t + 0.08, bold=True)
    led_node("ANIM_LED_Green", rx_x + w * 0.2, -d * 0.34, t, "Green", "#22C55E", r=0.5, h=0.5)
    sense_node("ANIM_Sense", rx_x, 0, t + 5.5, (w * 0.25, d * 0.25, 1.2), "#A78BFA")


def build_ir_pair(cfg):
    """IR receiver module (+remote) or emitter module."""
    w, d, h = cfg["bbox"]
    t = 1.6
    variant = cfg.get("variant", "receiver")
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    # HX1838-style metal dome receiver
    K.box("IR_Dome", (5.2, 4.6, 5.0), (-w * 0.28, 0, t + 2.5), M("IR_Dome", "#14161C", roughness=0.55), bevel=0.5)
    K.cyl("IR_DomeLens", 1.6, 0.5, (-w * 0.28, 0, t + 5.0), M("IR_DomeLens", "#3A1A5A", roughness=0.15), rot=_deg((math.pi / 2, 0, 0)), verts=14, bevel=0.05)
    chip("IR_IC", 4.0, 2.6, 1.0, w * 0.05, d * 0.24, t, pins=8)
    if variant == "emitter":
        K.cyl("IR_Emit", 2.6, 4.4, (w * 0.3, 0, t + 2.2), M("IR_Emit", "#2A3550", roughness=0.1, coat=0.9, emission="#5A1A5A", emission_strength=0.3), verts=18, bevel=0.2)
    else:
        # little remote next to the module
        rw, rd = w * 0.34, d * 0.9
        K.box("IR_Remote", (rw, rd, 5.0), (w * 0.26, -d * 0.02, t + 2.5), M("IR_Remote", "#14161C", roughness=0.6), bevel=0.8)
        for k in range(9):
            row, col = k // 3, k % 3
            button_node(f"ANIM_Button_R{k}", w * 0.26 - rw * 0.28 + col * rw * 0.28, -d * 0.34 + row * d * 0.18, t + 5.0, r=1.0, h=0.9)
        K.cyl("IR_RemoteLed", 2.2, 1.4, (w * 0.26, d * 0.38, t + 5.6), M("IR_RemoteLed", "#3A1A5A", roughness=0.1), verts=16, bevel=0.1)
    _header_row(cfg, d / 2 - 1.8, t) if variant != "receiver" else header("IR_Hdr", header_xs(3, w, margin=4.0), d / 2 - 1.8, t, pin_h=max(4.0, h - t - 2.0))
    led_node("ANIM_LED_Red", -w * 0.44, -d / 2 + 3.0, t, "Red", "#EF4444", r=0.5, h=0.5)
    sense_node("ANIM_Sense", -w * 0.28, 0, t + 5.4, (4.5, 4.5, 1.2), "#A78BFA")


def build_pan_tilt(cfg):
    """Pan-tilt bracket kit with two servos."""
    w, tilt_h = cfg["bbox"][0], cfg["bbox"][2]
    d = cfg["bbox"][1]
    acr = M("PT_Acrylic", "#20242A", roughness=0.5, alpha=0.92)
    # base bracket + pan servo
    K.box("PT_Base", (w * 0.55, d * 0.6, 2.5), (0, -d * 0.28, 1.25), acr, bevel=0.3)
    K.box("PT_PanServo", (23, 12.5, 26), (0, -d * 0.28, 13), M("PT_Servo", "#1E5FC4", roughness=0.5), bevel=0.4)
    # U-bracket rising
    K.box("PT_Upright", (2.5, d * 0.5, tilt_h * 0.42), (-w * 0.28, d * 0.08, tilt_h * 0.24), acr, bevel=0.2)
    K.box("PT_Upright2", (2.5, d * 0.5, tilt_h * 0.42), (w * 0.28, d * 0.08, tilt_h * 0.24), acr, bevel=0.2)
    # tilt servo + top platform
    K.box("PT_TiltServo", (23, 12.5, 26), (0, d * 0.3, tilt_h * 0.6), M("PT_Servo2", "#1E5FC4", roughness=0.5), bevel=0.4)
    K.box("PT_Platform", (w * 0.62, d * 0.5, 2.0), (0, d * 0.3, tilt_h * 0.78), acr, bevel=0.3)
    for k in range(4):
        K.cyl(f"PT_Mount_{k}", 0.9, 6.0, (-w * 0.2 + (k % 2) * w * 0.4, d * 0.3 - d * 0.12 + (k // 2) * d * 0.24, tilt_h * 0.78), metal("PT_Bolt"), rot=_deg((0, math.pi / 2, 0)), verts=8, bevel=0.05)
    K.cyl("ANIM_Horn_Z_PT_Platform", 3.5, 0.6, (0, d * 0.3, tilt_h * 0.82), M("PT_Horn", "#F0F0EA", roughness=0.5), verts=22, bevel=0.2)
    sense_node("ANIM_Sense", 0, d * 0.3, tilt_h * 0.85, (w * 0.3, d * 0.3, 1.2), "#A78BFA")


def build_mecanum_wheel(cfg):
    """Mecanum wheel lying flat (axis Z): hub + 45-degree angled rollers."""
    w, d, h = cfg["bbox"]
    r = min(w, d) / 2 - 1
    hub_r = r * 0.28
    K.cyl("MW_Hub", hub_r, h * 0.9, (0, 0, h / 2), M("MW_Hub", "#14161C", roughness=0.55), verts=28, bevel=0.4)
    K.cyl("MW_HubPlate", r * 0.5, 1.4, (0, 0, h * 0.94), M("MW_Plate", "#B8BDC4", metallic=0.8, roughness=0.4), verts=28, bevel=0.3)
    n = 9
    for k in range(n):
        ang = k * 2 * math.pi / n
        rr = r * 0.76
        K.cyl(f"MW_Roller_{k}", r * 0.17, h * 0.62, (math.cos(ang) * rr, math.sin(ang) * rr, h / 2),
              M("MW_Roller", "#2A3038", roughness=0.45), rot=_deg((0, 0, ang + math.pi / 4)), verts=16, bevel=0.3)
    K.cyl("ANIM_Spin_Z_MW_Hub", 1.2, h * 1.04, (0, 0, h / 2), M("Spin_Mark7", "#D4A437"), verts=10, bevel=0.0)
    K.cyl("MW_Bore", hub_r * 0.4, h * 0.95, (0, 0, h / 2), dark("MW_Bore"), verts=14, bevel=0.1)
    sense_node("ANIM_Sense", 0, 0, h * 1.02, (r * 0.4, r * 0.4, 1.2), "#60A5FA")


def build_omni_wheel(cfg):
    """Omni wheel lying flat (axis Z): hub + radial rollers around the rim."""
    w, d, h = cfg["bbox"]
    r = min(w, d) / 2 - 1
    hub_r = r * 0.34
    K.cyl("OW_Hub", hub_r, h * 0.85, (0, 0, h / 2), M("OW_Hub", "#14161C", roughness=0.55), verts=26, bevel=0.4)
    K.cyl("OW_HubPlate", hub_r * 1.15, 1.2, (0, 0, h * 0.92), M("OW_Plate", "#B8BDC4", metallic=0.8, roughness=0.4), verts=24, bevel=0.25)
    n = 10
    for k in range(n):
        ang = k * 2 * math.pi / n
        rr = r * 0.74
        K.cyl(f"OW_Roller_{k}", r * 0.16, h * 0.8, (math.cos(ang) * rr, math.sin(ang) * rr, h / 2),
              M("OW_Roller", "#3A3F46", roughness=0.5), rot=_deg((0, 0, ang + math.pi / 2)), verts=14, bevel=0.2)
    K.cyl("ANIM_Spin_Z_OW_Hub", 1.2, h * 1.04, (0, 0, h / 2), M("Spin_Mark8", "#D4A437"), verts=10, bevel=0.0)
    sense_node("ANIM_Sense", 0, 0, h * 1.02, (r * 0.4, r * 0.4, 1.2), "#60A5FA")


def build_limit_switch(cfg):
    """Roller-lever micro limit switch."""
    w, d, h = cfg["bbox"]
    K.box("LS_Body", (w * 0.55, d * 0.7, h * 0.72), (-w * 0.1, 0, h * 0.36), M("LS_Plast", "#F0F0EC", roughness=0.55), bevel=0.4)
    K.box("LS_Top", (w * 0.5, d * 0.66, h * 0.2), (-w * 0.1, 0, h * 0.8), M("LS_Bakelite", "#8A5A28", roughness=0.6), bevel=0.15)
    # roller lever
    lever = K.box("LS_Lever", (w * 0.62, 1.6, 1.6), (w * 0.2, 0, h * 0.72), metal("LS_Lever"), rot=_deg((0, 0, -0.25)), bevel=0.08)
    K.cyl("LS_Roller", 2.2, 2.6, (w * 0.44, 0, h * 0.58), M("LS_Roller", "#D8D8D0", roughness=0.5), rot=_deg((0, math.pi / 2, 0)), verts=18, bevel=0.25)
    for k in range(3):  # solder tabs
        K.box(f"LS_Tab_{k}", (1.2, 0.8, h * 0.36), (-w * 0.28 + k * 1.8, -d / 2 + 2.0, h * 0.18), metal("LS_Tab"), bevel=0.02)
    for k in range(2):
        K.cyl(f"LS_Hole_{k}", 0.9, h * 0.74, (-w * 0.1 - 1.6 + k * 3.2, 0, h * 0.4), dark("LS_Hole"), rot=_deg((math.pi / 2, 0, 0)), verts=10, bevel=0.0)
    K.box("ANIM_Armature_LS_Lever", (3.0, 1.2, 0.8), (w * 0.16, 0, h * 0.74), M("LS_Move", "#8A6B3A", metallic=0.8), bevel=0.05)
    sense_node("ANIM_Sense", w * 0.44, 0, h * 0.62, (3.0, 3.0, 1.2), "#A78BFA")


def build_drone_frame(cfg):
    """F450 quad frame: stacked centre plates + four arms reaching the corners."""
    w, d, h = cfg["bbox"]
    reach = w * 0.69
    arm_l = w * 0.42
    for sz, cz in ((-1, h * 0.3), (1, h * 0.62)):
        K.box(f"F450_Plate_{sz}", (w * 0.3, w * 0.3, h * 0.16), (0, 0, cz), M("F450_Plate", "#14161C", roughness=0.5), bevel=0.6)
    for k in range(4):
        ang = k * math.pi / 2 + math.pi / 4
        cd = reach - arm_l / 2 + 1.0
        K.box(f"F450_Arm_{k}", (arm_l, 8.0, h * 0.18), (math.cos(ang) * cd, math.sin(ang) * cd, h * 0.42), M("F450_Arm", "#C0392B", roughness=0.5), rot=_deg((0, 0, ang)), bevel=0.4)
        K.cyl(f"F450_Mount_{k}", 4.5, 2.6, (math.cos(ang) * reach, math.sin(ang) * reach, h * 0.5), M("F450_Mount", "#14161C", roughness=0.55), verts=20, bevel=0.3)
        for m in range(2):
            ma = ang + (m - 0.5) * 0.5
            K.cyl(f"F450_MHole_{k}_{m}", 0.9, 3.4, (math.cos(ang) * reach + math.cos(ma) * 3.2, math.sin(ang) * reach + math.sin(ma) * 3.2, h * 0.5), dark("F450_Hole"), verts=10, bevel=0.0)
    for k in range(2):
        lx = -w * 0.12 + k * w * 0.24
        K.cyl(f"F450_Leg_{k}", 1.4, h * 0.55, (lx, -w * 0.2, h * 0.2), M("F450_Leg", "#C0392B", roughness=0.5), rot=_deg((0.35, 0, (1 if k else -1) * 0.25)), verts=12, bevel=0.1)
    sense_node("ANIM_Sense", 0, 0, h * 0.75, (w * 0.12, w * 0.12, 1.5), "#EF4444")


def build_propeller_pair(cfg):
    """Two crossed 2-blade props (CW + CCW pair) filling the target span."""
    w, d, h = cfg["bbox"]
    chord = d * 0.66
    for k, cx in enumerate((-w * 0.25, w * 0.25)):
        colr = "#14161C" if k == 0 else "#2A3038"
        K.cyl(f"PROP{[k]}_Hub", chord * 0.22, h * 0.8, (cx, 0, h * 0.5), M(f"PROP_Hub_{k}", colr, roughness=0.5), verts=22, bevel=0.5)
        for sdir in (1, -1):
            K.box(f"PROP{[k]}_Blade_{sdir}", (w * 0.25, chord, h * 0.28), (cx + sdir * w * 0.125, 0, h * 0.5),
                  M(f"PROP_Bl_{k}", colr, roughness=0.45), rot=_deg((0, 0, -0.06 if sdir > 0 else 3.08)), bevel=0.5)
        K.cyl(f"ANIM_Spin_Z_PROP{[k]}_Hub", 1.0, h * 0.85, (cx, 0, h * 0.5), M("Spin_MarkP", "#D4A437"), verts=10, bevel=0.0)
    label("10x4.5", 1.5, 0, 0, h * 0.98, "#C8C8C8", bold=True)
    sense_node("ANIM_Sense", 0, 0, h * 1.02, (w * 0.12, 2.0, 1.0), "#EF4444")


def build_bearing_608(cfg):
    """608ZZ ball bearing: outer/inner races + seals."""
    w, d, h = cfg["bbox"]
    R = min(w, d) / 2 - 0.5
    K.ring("BR_Outer", R, R * 0.62, h, (0, 0, h / 2), M("BR_Steel", "#C8CDD4", metallic=0.95, roughness=0.25), verts=44)
    K.cyl("BR_Inner", R * 0.58, h * 1.02, (0, 0, h / 2), M("BR_Inner", "#B8BDC4", metallic=0.95, roughness=0.3), verts=36, bevel=0.1)
    for sz in (-1, 1):  # orange seals
        K.ring(f"BR_Seal_{sz}", R * 0.6, R * 0.3, 0.5, (0, 0, h / 2 + sz * (h / 2 - 0.2)), M("BR_Seal", "#D2691E", roughness=0.6), verts=36)
    K.cyl("ANIM_Spin_Z_BR_Inner", R * 0.16, h * 1.06, (0, 0, h / 2), M("Spin_MarkB", "#D4A437"), verts=10, bevel=0.0)
    sense_node("ANIM_Sense", 0, 0, h * 1.05, (R * 0.6, R * 0.6, 1.0), "#60A5FA")


def build_gt2_pulley(cfg):
    """GT2 20T timing pulley: toothed cylinder + flanges + grub screws."""
    w, d, h = cfg["bbox"]
    R = min(w, d) / 2 - 0.5
    K.cyl("GT_Teeth", R, h * 0.62, (0, 0, h / 2), M("GT_Teeth", "#B8BDC4", metallic=0.9, roughness=0.35), verts=20, bevel=0.15)
    # teeth ridges
    for k in range(20):
        ang = k * math.pi / 10
        K.box(f"GT_Tooth_{k}", (0.6, 1.2, h * 0.6), (math.cos(ang) * (R - 0.4), math.sin(ang) * (R - 0.4), h / 2), M("GT_Ridge", "#A8ADB4", metallic=0.9, roughness=0.3), rot=_deg((0, 0, ang)), bevel=0.0)
    for sz in (-1, 1):
        K.ring(f"GT_Flange_{sz}", R + 0.7, R - 0.3, 1.0, (0, 0, h / 2 + sz * (h * 0.31 - 0.5)), M("GT_Flange", "#9AA3AC", metallic=0.9, roughness=0.3), verts=30)
    K.cyl("GT_Bore", R * 0.35, h * 1.02, (0, 0, h / 2), dark("GT_Bore"), verts=16, bevel=0.1)
    for k in range(2):
        K.cyl(f"GT_Grub_{k}", 0.7, 1.4, (R - 1.0, 0, h * (0.35 + k * 0.3)), metal("GT_Grub"), rot=_deg((0, math.pi / 2, 0)), verts=8, bevel=0.02)
    K.cyl("ANIM_Spin_Z_GT_Teeth", R * 0.12, h * 1.04, (0, 0, h / 2), M("Spin_MarkG", "#D4A437"), verts=10, bevel=0.0)
    sense_node("ANIM_Sense", 0, 0, h * 1.05, (R * 0.5, R * 0.5, 1.0), "#60A5FA")


def build_l_bracket(cfg):
    """N20 motor L-mount bracket."""
    w, d, h = cfg["bbox"]
    alu = M("LB_Alu", "#9AA3AC", metallic=0.85, roughness=0.35)
    K.box("LB_Vertical", (w, 1.6, h), (-w / 2 + 0.8, 0, h / 2), alu, bevel=0.15)
    K.box("LB_Horizontal", (w, d, 1.6), (0, -d / 2 + 0.8, 0.8), alu, bevel=0.15)
    for k in range(2):  # clamp screws
        K.cyl(f"LB_Screw_{k}", 0.8, 2.0, (0, d * 0.2, h * 0.3 + k * h * 0.4), metal("LB_Screw"), rot=_deg((0, math.pi / 2, 0)), verts=8, bevel=0.02)
    for k in range(2):  # base mount holes
        K.cyl(f"LB_Hole_{k}", 0.9, 2.0, (-w * 0.3 + k * w * 0.6, -d / 2 + 2.5, 0.8), dark("LB_Hole"), rot=_deg((math.pi / 2, 0, 0)), verts=10, bevel=0.0)
    sense_node("ANIM_Sense", 0, 0, h * 1.05, (w * 0.3, d * 0.3, 1.0), "#60A5FA")


def build_dip_module(cfg):
    """Carrier board with DIP chip(s): shift register / optocoupler quad."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    n = cfg.get("chips", 1)
    for k in range(n):
        cx = -w / 2 + w / n * (k + 0.5)
        chip(f"DIP_{k}", w / n * 0.62, d * 0.34, 4.0, cx, -d * 0.08, t, label_text=cfg.get("marking", "IC"), pins=16)
        # DIP legs both sides
        for sy in (-1, 1):
            for p in range(8):
                K.box(f"DIP_Leg_{k}_{sy}_{p}", (0.5, 0.9, 2.4), (cx - w / n * 0.26 + p * w / n * 0.075, sy * (d * 0.08 + 1.4), t + 1.2), metal("DIP_Leg"), bevel=0.02)
    _header_row(cfg, d / 2 - 1.8, t)
    led_node("ANIM_LED_Green", -w / 2 + 3.2, -d / 2 + 3.2, t, "Green", "#22C55E", r=0.5, h=0.5)
    sense_node("ANIM_Sense", 0, 0, t + 4.5, (w * 0.3, d * 0.25, 1.2), "#A78BFA")


def build_usb_c_breakout(cfg):
    """USB-C receptacle breakout: tiny PCB + connector + pins."""
    w, d, h = cfg["bbox"]
    t = 1.2
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    K.box("USBC_Shell", (w * 0.4, d * 0.5, h - t - 1.0), (-w * 0.22, 0, t + (h - t) / 2 - 0.2), metal("USBC_Shell"), bevel=0.4)
    K.box("USBC_Tongue", (w * 0.16, d * 0.2, 1.2), (-w * 0.22 - w * 0.14, 0, t + (h - t) / 2), dark("USBC_Tongue"), bevel=0.05)
    for k in range(8):
        K.cyl(f"USBC_Pin_{k}", 0.5, 3.0, (w * 0.16 + k * w * 0.075, -d / 2 + 2.0, 0.0), gold("USBC_Pin"), rot=_deg((math.pi / 2, 0, 0)), verts=8, bevel=0.02)
    chip("USBC_CC", 1.6, 1.2, 0.5, w * 0.3, d * 0.3, t, pins=4)
    label("CC1 CC2" if False else cfg.get("marking", "5V GND"), 0.6, 0, d * 0.34, t + 0.06)
    sense_node("ANIM_Sense", -w * 0.22, 0, h - 0.6, (w * 0.15, d * 0.3, 1.0), "#F59E0B")


def build_oled_module(cfg):
    """Generic OLED carrier: PCB + black glass + I2C header."""
    w, d, h = cfg["bbox"]
    t = 1.4
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    gw, gd = w * 0.86, d * 0.6
    K.box("OLED_Glass", (gw, gd, 2.2), (0, -d * 0.06, t + 1.1), M("OLED_Glass", "#0A0E14", roughness=0.3), bevel=0.15)
    screen_plane("ANIM_Screen", gw * 0.92, gd * 0.86, 0, -d * 0.06, t + 2.3, color="#0D1420")
    chip("OLED_Driver", 3.0, 2.4, 0.6, w * 0.3, d * 0.34, t, label_text=cfg.get("marking", "SSD"), pins=8)
    _header_row(cfg, d / 2 - 1.7, t)
    led_node("ANIM_LED_Green", -w / 2 + 2.5, d * 0.36, t, "Green", "#22C55E", r=0.45, h=0.45)
    sense_node("ANIM_Sense", 0, -d * 0.06, t + 2.6, (gw * 0.6, gd * 0.6, 1.0), "#60A5FA")


def build_epaper_module(cfg):
    """E-paper module: PCB + white e-ink plane + FPC tail."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    ew, ed = w * 0.9, d * 0.78
    K.box("EP_Frame", (ew, ed, 1.6), (0, 0, t + 0.8), M("EP_Frame", "#B8BCC2", roughness=0.5), bevel=0.3)
    K.box("EP_Paper", (ew * 0.94, ed * 0.94, 0.5), (0, 0, t + 1.9), M("EP_Paper", "#E8E8E4", roughness=0.6), bevel=0.05)
    # faint printed marks to read as e-ink content
    for k in range(4):
        K.box(f"EP_Mark_{k}", (ew * 0.3, ed * 0.045, 0.08), (-ew * 0.25, -ed * 0.28 + k * ed * 0.16, t + 2.2), M("EP_Ink", "#1A1A1A", roughness=0.7), bevel=0.0)
    chip("EP_Driver", 4.0, 3.0, 1.0, w * 0.36, -d * 0.38, t, label_text=cfg.get("marking", "EPD"), pins=8)
    _header_row(cfg, d / 2 - 1.8, t)
    sense_node("ANIM_Sense", 0, 0, t + 2.3, (ew * 0.5, ed * 0.5, 1.0), "#E8E8E4")


def build_matrix_panel(cfg):
    """HUB75 / 4-in-1 matrix panel: big PCB + RGB dot grid + data header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, "#14161C")
    K.ring("MX_Border", min(w, d) / 2 - 3, min(w, d) / 2 - 5, t, (0, 0, t / 2), silk(), verts=4)
    cols = cfg.get("cols", 32)
    rows = cfg.get("rows", 8)
    pitch = min(w * 0.92 / cols, d * 0.8 / rows)
    for gx in range(cols):
        for gy in range(rows):
            led_node(f"ANIM_Screen_Px_{gx}_{gy}", -((cols - 1) / 2 - gx) * pitch, ((rows - 1) / 2 - gy) * pitch, t, "Red", "#E23B3B", r=pitch * 0.32, h=pitch * 0.55)
    K.box("MX_HUB", (w * 0.16, d * 0.14, 8.0), (0, -d / 2 + 3.5, t + 4.0), dark("MX_HUB"), bevel=0.4)
    for k in range(2):
        K.cyl(f"MX_Jack_{k}", 1.6, 2.0, (-w * 0.1 + k * w * 0.2, -d / 2 + 3.5, t + 8.2), metal("MX_Jack"), rot=_deg((math.pi / 2, 0, 0)), verts=12, bevel=0.15)
    for k in range(4):
        K.cyl(f"MX_Hole_{k}", 1.6, t + 0.2, (-w / 2 + 3.5 + (k % 2) * (w - 7.0), -d / 2 + 3.5 + (k // 2) * (d - 7.0), t / 2), dark("MX_Hole"), verts=12)
    label(cfg.get("marking", "HUB75"), 1.8, 0, d * 0.42, t + 0.08, "#C8C8C8", bold=True)


def build_led_ring(cfg):
    """Addressable RGB ring: round PCB + LED dots."""
    w, d, h = cfg["bbox"]
    t = 1.6
    R = min(w, d) / 2 - 1.5
    K.cyl("LR_PCB", R, t, (0, 0, t / 2), pcb_mat(cfg.get("color", "#14161C")), verts=44, bevel=0.3)
    K.cyl("LR_Center", R * 0.44, t + 0.2, (0, 0, t / 2), dark("LR_Hole"), verts=36)
    n = cfg.get("leds", 16)
    for k in range(n):
        ang = k * 2 * math.pi / n
        lr = R * 0.75
        led_node(f"ANIM_Screen_Px_{k}", math.cos(ang) * lr, math.sin(ang) * lr, t, "White", "#F2F4F8", r=R * 0.09, h=R * 0.12)
    for k in range(3):
        ang = k * 2 * math.pi / 3 + 0.5
        K.cyl(f"LR_Hole_{k}", 0.9, t + 0.3, (math.cos(ang) * R * 0.92, math.sin(ang) * R * 0.92, t / 2), dark("LR_Mount"), verts=10)
    label(cfg.get("marking", "WS2812"), 1.1, 0, 0, t + 0.06, "#C8C8C8", bold=True)


def build_led_bar_graph(cfg):
    """10-segment LED bar graph module."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    for k in range(10):
        cx = -w * 0.42 + k * w * 0.093
        colr = "#22C55E" if k < 5 else "#E23B3B"
        K.box(f"BG_LED_{k}", (w * 0.07, d * 0.4, h - t - 1.5), (cx, -d * 0.08, t + (h - t) / 2 - 0.5), M(f"BG_L_{k}", colr, roughness=0.25, emission=colr, emission_strength=0.4), bevel=0.1)
    _header_row(cfg, d / 2 - 1.6, t)
    label(cfg.get("marking", "VU"), 1.2, 0, -d / 2 + 2.0, t + 0.08, bold=True)
    sense_node("ANIM_Sense", 0, -d * 0.08, t + (h - t) / 2, (w * 0.5, d * 0.4, 1.0), "#22C55E")


def build_tft_round(cfg):
    """Round IPS display: round PCB + round glass."""
    w, d, h = cfg["bbox"]
    t = 1.4
    R = min(w, d) / 2 - 1
    K.cyl("RT_PCB", R, t, (0, 0, t / 2), pcb_mat(cfg.get("color", PCB_BLACK)), verts=48, bevel=0.3)
    K.cyl("RT_Bezel", R * 0.92, 1.8, (0, 0, t + 0.9), dark("RT_Bezel"), verts=48, bevel=0.6)
    K.cyl("ANIM_Screen", R * 0.84, 0.6, (0, 0, t + 2.2), M("RT_Screen", "#0A0F18", roughness=0.2), verts=44, bevel=0.1)
    xs = header_xs(4, R * 1.7, margin=2.5)
    header("RT_Hdr", xs, -R + 1.5, t, pin_h=max(4.0, h - t - 2.0))
    label(cfg.get("marking", "GC9A01"), 1.0, 0, R - 3.5, t + 0.08, "#C8C8C8", bold=True)


def build_nextion_display(cfg):
    """Nextion HMI: black PCB + bezel + touch glass + UART header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, "#14161C")
    K.box("NX_Bezel", (w * 0.94, d * 0.9, 2.0), (0, 0, t + 1.0), M("NX_Bezel", "#1A1E24", roughness=0.5), bevel=0.8)
    screen_plane("ANIM_Screen", w * 0.82, d * 0.76, 0, 0, t + 2.1, color="#101418")
    chip("NX_IC", 4.0, 3.0, 1.0, w * 0.36, -d * 0.4, t, label_text=cfg.get("marking", "NX"), pins=8)
    xs = header_xs(4, w, margin=6.0)
    header("NX_Hdr", xs, -d / 2 + 2.5, t, pin_h=max(4.5, h - t - 2.5))
    for i, pid in enumerate(["5V", "GND", "TX", "RX"]):
        label(pid, 0.95, xs[i], -d / 2 + 4.5, t + 0.08, name=f"NXL_{i}")


def build_lcd_graphic(cfg):
    """Monochrome graphic LCD (ST7920 / PCD8544): board + green-grey glass."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    gw, gd = w * 0.78, d * 0.52
    K.box("GL_Frame", (gw + 6, gd + 6, 3.4), (0, d * 0.06, t + 1.7), M("GL_Frame", "#2A4A3A", roughness=0.5), bevel=0.3)
    screen_plane("ANIM_Screen", gw, gd, 0, d * 0.06, t + 3.5, color="#7A9A6A")
    trim_pot("GL_Contrast", w / 2 - 5.0, -d / 2 + 4.5, t, size=4.6)
    chip("GL_IC", 5.0, 4.0, 1.0, -w * 0.38, -d * 0.36, t, label_text=cfg.get("marking", "ST7920"), pins=20)
    _header_row(cfg, d / 2 - 1.8, t)
    sense_node("ANIM_Sense", 0, d * 0.06, t + 3.8, (gw * 0.5, gd * 0.5, 1.0), "#7A9A6A")


def build_alpha_display(cfg):
    """14-segment alphanumeric display with HT16K33 backpack."""
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb(cfg, w, d, t, cfg.get("color", PCB_BLUE))
    silk_border(w, d, t)
    n = cfg.get("digits", 4)
    dw = w * 0.8 / n
    for k in range(n):
        cx = -w * 0.4 + dw * (k + 0.5)
        K.box(f"AL_Digit_{k}", (dw * 0.72, d * 0.44, h - t - 2.5), (cx, 0, t + (h - t) / 2 - 0.8), M(f"AL_Seg_{k}", "#C03028", roughness=0.3, emission="#C03028", emission_strength=0.25), bevel=0.3)
        for s in range(3):  # segment notches
            K.box(f"AL_Seg_{k}_{s}", (dw * 0.5, 0.8, h - t - 3.0), (cx, -d * 0.12 + s * d * 0.12, t + (h - t) / 2 - 0.6), dark("AL_Dark"), bevel=0.0)
    chip("HT16K33", 4.2, 3.0, 1.0, 0, d * 0.38, t, label_text="HT16K33", pins=28)
    _header_row(cfg, d / 2 - 1.7, t)
    sense_node("ANIM_Sense", 0, 0, t + (h - t) / 2, (w * 0.6, d * 0.3, 1.2), "#C03028")


# ───────────────────────────── wave-3 dispatch ────────────────────────────────
BUILDERS.update({
    "ndir_co2": build_ndir_co2,
    "dust_sensor": build_dust_sensor,
    "probe_board": build_probe_board,
    "cyl_sensor": build_cyl_sensor,
    "sharp_ir": build_sharp_ir,
    "radar_module": build_radar_module,
    "bio_board": build_bio_board,
    "rtc_module": build_rtc_module,
    "thermal_camera": build_thermal_camera,
    "lidar_module": build_lidar_module,
    "rplidar": build_rplidar,
    "tcs3200": build_tcs3200,
    "as5600": build_as5600,
    "anemometer": build_anemometer,
    "rain_gauge": build_rain_gauge,
    "mpx5010": build_mpx5010,
    "keypad_4x4": build_keypad_4x4,
    "ttp229": build_ttp229,
    "flat_sensor": build_flat_sensor,
    "load_cell": build_load_cell,
    "pi_camera": build_pi_camera,
    "clamp_meter": build_clamp_meter,
    "terminal_board": build_terminal_board,
    "motor_dc": build_motor_dc,
    "bldc_motor": build_bldc_motor,
    "esc_module": build_esc_module,
    "relay_multi": build_relay_multi,
    "ssr_relay": build_ssr_relay,
    "pump_peristaltic": build_pump_peristaltic,
    "air_pump": build_air_pump,
    "fan_40mm": build_fan_40mm,
    "peltier": build_peltier,
    "solenoid_valve": build_solenoid_valve,
    "laser_module": build_laser_module,
    "speaker_mini": build_speaker_mini,
    "slide_pot": build_slide_pot,
    "vibration_coin": build_vibration_coin,
    "linear_actuator": build_linear_actuator,
    "cell_sensor_board": build_cell_sensor_board,
    "ir_temp_can": build_ir_temp_can,
    "board_stm32pill": build_board_stm32pill,
    "board_microbit": build_board_microbit,
    "board_teensy": build_board_teensy,
    "board_supermini": build_board_supermini,
    "board_sbc_nano": build_board_sbc_nano,
    "board_sbc_ai": build_board_sbc_ai,
    "board_feather": build_board_feather,
    "board_enclosed": build_board_enclosed,
    "board_digispark": build_board_digispark,
    "board_nucleo": build_board_nucleo,
    "battery_18650": build_battery_18650,
    "battery_holder_18650": build_battery_holder_18650,
    "coin_cell_holder": build_coin_cell_holder,
    "powerbank_module": build_powerbank_module,
    "bms_board": build_bms_board,
    "mini_module": build_mini_module,
    "wall_adapter": build_wall_adapter,
    "dps_bench": build_dps_bench,
    "ethernet_module": build_ethernet_module,
    "gps_module": build_gps_module,
    "xbee_module": build_xbee_module,
    "rf433_pair": build_rf433_pair,
    "ir_pair": build_ir_pair,
    "pan_tilt": build_pan_tilt,
    "mecanum_wheel": build_mecanum_wheel,
    "omni_wheel": build_omni_wheel,
    "limit_switch": build_limit_switch,
    "drone_frame": build_drone_frame,
    "propeller_pair": build_propeller_pair,
    "bearing_608": build_bearing_608,
    "gt2_pulley": build_gt2_pulley,
    "l_bracket": build_l_bracket,
    "dip_module": build_dip_module,
    "usb_c_breakout": build_usb_c_breakout,
    "oled_module": build_oled_module,
    "epaper_module": build_epaper_module,
    "matrix_panel": build_matrix_panel,
    "led_ring": build_led_ring,
    "led_bar_graph": build_led_bar_graph,
    "tft_round": build_tft_round,
    "nextion_display": build_nextion_display,
    "lcd_graphic": build_lcd_graphic,
    "alpha_display": build_alpha_display,
})
