"""Batch-08 local fixes applied after iot_kit.build(cfg) and before finalize().

Fixes applied here (see per-part qa.md for the defect log):
  * sensor boards / IR sensor: pin labels were covered by the LM393 chip or
    jammed together, markings were hidden under the sensor head, the status LED
    overlapped a corner mounting ring, and ANIM_Sense overlapped a mounting ring.
  * rotary encoder / joystick: header pins were 18-20 mm tall (towering over the
    part), knobs/sticks were undersized and the LED overlapped a mounting ring.
  * potentiometer: body was oversized and swallowed the 3 legs, which were
    barely visible; rebuilt with proper proportions, bushing/nut/shaft and
    clearly visible legs.
"""
from __future__ import annotations

import math

import bpy
import blender_kit as K
import iot_kit as I

T = 1.6


def _remove(prefixes):
    col = bpy.data.collections[K.MODEL_COLLECTION]
    for o in list(col.objects):
        if any(o.name == p or o.name.startswith(p) for p in prefixes):
            if o in K._MODEL_OBJECTS:
                K._MODEL_OBJECTS.remove(o)
            bpy.data.objects.remove(o, do_unlink=True)


def _normalize():
    """Re-centre X/Y and put base on Z=0 after tweaks added/removed objects."""
    objs = [o for o in bpy.data.collections[K.MODEL_COLLECTION].objects if o.type == "MESH"]
    if not objs:
        return
    bpy.context.view_layer.update()
    mn, mx = K._scene_bbox(objs)
    dx, dy, dz = -(mn.x + mx.x) / 2, -(mn.y + mx.y) / 2, -mn.z
    for o in objs:
        o.location.x += dx
        o.location.y += dy
        o.location.z += dz
    bpy.context.view_layer.update()


def _labels(xs, y, z, size, ids, name_prefix="PinLabel"):
    for i, pid in enumerate(ids):
        I.label(pid, size, xs[i], y, z, name=f"{name_prefix}_{i}")


def _knurl(name, radius, z_center, height, count, material, thickness=0.45, width=1.1):
    objs = []
    for i in range(count):
        ang = 2 * math.pi * i / count
        x = math.cos(ang) * radius
        y = math.sin(ang) * radius
        objs.append(
            K.box(
                f"{name}_{i}",
                (thickness, width, height),
                (x, y, z_center),
                material,
                bevel=0.08,
                rot=(0, 0, math.degrees(ang)),
            )
        )
    return objs


# ───────────────────────────── 1. IR obstacle sensor ─────────────────────────────

def _ir(cfg):
    w, d, h = cfg["bbox"]
    _remove(["IR_Eye", "IR_Lens", "Trimpot", "LM393", "PinLabel", "ANIM_LED_Green", "ANIM_Sense", "Text_IR AVOID"])

    # Closer emitter/photodiode pair on the front-left (real YL-63 style layout)
    for i, (dx, matc, lensc) in enumerate([
        (-6.0, "#14141A", "#3A1A4A"),   # IR emitter
        (-0.5, "#24242C", "#2B1B38"),   # photodiode
    ]):
        K.cyl(f"IR_Eye_{i}", 2.2, 5.2, (dx, -2.6, T + 2.6), I.M(f"IR_{i}", matc, roughness=0.25, coat=0.4), verts=24, bevel=0.35)
        K.cyl(f"IR_Lens_{i}", 1.5, 0.45, (dx, -2.6, T + 5.3), I.M(f"IR_Lens_{i}", lensc, roughness=0.15), verts=20, bevel=0.1)

    I.trim_pot("Trimpot", 10.8, 0.2, T, size=4.4)
    I.chip("LM393", 4.2, 3.0, 1.3, 5.6, 0.8, T, label_text="LM393", pins=8)

    xs = I.header_xs(3, w, margin=4.0)
    _labels(xs, 3.0, T + 0.08, 1.0, cfg.get("pin_labels", ["VCC", "GND", "OUT"]))

    I.label(cfg.get("marking", "IR AVOID"), 1.6, 5.2, -5.0, T + 0.08, bold=True, name="Text_IR AVOID")
    I.led_node("ANIM_LED_Green", 10.5, -4.9, T, "Green", "#22C55E", r=0.7, h=0.7)

    # glowing collar around the IR emitter as the sense indicator
    K.ring(
        "ANIM_Sense", 2.6, 2.25, 0.55, (-6.0, -2.6, T + 0.35),
        I.M("ANIM_Sense_Mat_IR", "#22D3EE", roughness=0.4), verts=28,
    )


# ───────────────────────────── 2/3. sensor_board variants ─────────────────────────────

def _sensor_board(cfg):
    w, d, h = cfg["bbox"]
    variant = cfg["variant"]
    _remove(["LM393", "PinLabel", "ANIM_Sense", "Trimpot"])

    if variant == "flame":
        _remove(["Text_FLAME"])
        I.chip("LM393", 4.2, 3.0, 1.3, 0.6, 0.0, T, label_text="LM393", pins=8)
        xs = I.header_xs(4, w, margin=3.2)
        _labels(xs, 3.05, T + 0.08, 0.92, cfg.get("pin_labels", ["VCC", "GND", "DO", "AO"]))
        # trimpot pulled in from the corner mounting ring
        I.trim_pot("Trimpot", 9.8, -2.2, T, size=4.4)
        I.label(cfg.get("marking", "FLAME"), 1.7, 1.5, -4.7, T + 0.08, bold=True, name="Text_FLAME")
        # sense frame around the flame LED base (flame-orange)
        K.box(
            "ANIM_Sense", (5.6, 5.6, 0.4), (-5.76, -1.0, T + 0.2),
            I.M("ANIM_Sense_Mat_Flame", "#FB923C", roughness=0.4), bevel=0.35,
        )
    elif variant == "sound":
        _remove(["Text_SOUND", "Mic_Capsule", "Mic_Top"])
        I.chip("LM393", 4.2, 3.0, 1.3, 2.2, 0.0, T, label_text="LM393", pins=8)
        xs = I.header_xs(4, w, margin=3.2)
        _labels(xs, 3.05, T + 0.08, 0.92, cfg.get("pin_labels", ["VCC", "GND", "DO", "AO"]))
        I.trim_pot("Trimpot", 9.8, -2.2, T, size=4.4)
        # microphone moved 0.2 mm forward so the sense collar clears the VCC label
        K.cyl("Mic_Capsule", 3.3, 4.2, (-3.84, -1.4, T + 2.1), I.metal("Mic_Metal"), verts=28, bevel=0.25)
        K.cyl("Mic_Top", 2.5, 0.3, (-3.84, -1.4, T + 4.3), I.dark("Mic_Dark"), verts=24, bevel=0.05)
        I.label(cfg.get("marking", "SOUND"), 1.5, 4.2, -4.9, T + 0.08, bold=True, name="Text_SOUND")
        # glowing collar around the electret microphone capsule
        K.ring(
            "ANIM_Sense", 4.15, 3.35, 0.55, (-3.84, -1.4, T + 0.3),
            I.M("ANIM_Sense_Mat_Sound", "#38BDF8", roughness=0.4), verts=28,
        )
    _normalize()


# ───────────────────────────── 4. rotary encoder module ─────────────────────────────

def _rotary(cfg):
    w, d, h = cfg["bbox"]
    _remove([
        "Header", "PinLabel", "Encoder_Body", "ANIM_Horn_Knob", "ANIM_LED_Green",
    ])

    # short 5-pin header at the back
    xs = I.header_xs(5, w, margin=3.0)
    I.header("Header", xs, d / 2 - 1.8, T, pin_h=5.0, base_h=2.2)
    _labels(xs, d / 2 - 3.7, T + 0.08, 0.85, ["GND", "VCC", "SW", "DT", "CLK"])

    cy = -1.2
    # metal encoder body + side mounting ears
    K.box("Encoder_Body", (12.0, 11.0, 11.5), (0, cy, T + 5.75), I.steel("Encoder_Metal"), bevel=0.8)
    for sx in (-1, 1):
        K.box(f"Encoder_Ear_{sx}", (2.2, 6.0, 7.0), (sx * 6.1, cy, T + 3.5), I.steel("Encoder_Metal"), bevel=0.4)
    K.box("Encoder_FrontTab", (7.0, 1.2, 4.0), (0, cy - 5.6, T + 3.0), I.dark("Encoder_Dark"), bevel=0.3)

    # threaded bushing + thread rings + shaft
    K.cyl("Encoder_Bushing", 3.6, 2.8, (0, cy, T + 12.9), I.metal("Encoder_Bushing"), verts=28, bevel=0.25)
    for k, z in enumerate((T + 12.0, T + 13.3, T + 14.1)):
        K.ring(f"Encoder_Thread_{k}", 3.85, 3.55, 0.3, (0, cy, z), I.metal("Encoder_Bushing"), verts=28)
    K.cyl("Encoder_Shaft", 2.4, 4.2, (0, cy, T + 14.9), I.steel("Encoder_Shaft"), verts=20, bevel=0.2)

    # knob (knurled grip + white pointer line), joined into ANIM_Horn_Knob
    kz = T + 18.4  # 16.5..23.5 mm
    knob_mat = I.black("Encoder_Knob")
    knob = K.cyl("Knob_Main", 5.2, 7.0, (0, cy, kz), knob_mat, verts=36, bevel=0.6)
    ridge_objs = []
    for i in range(18):
        ang = 2 * math.pi * i / 18
        ridge_objs.append(
            K.box(
                f"Knob_Ridge_{i}", (0.45, 1.15, 5.8),
                (math.cos(ang) * 5.12, cy + math.sin(ang) * 5.12, kz),
                knob_mat, bevel=0.08, rot=(0, 0, math.degrees(ang)),
            )
        )
    line = K.box("Knob_Line", (0.7, 2.8, 0.22), (0, cy + 1.5, T + 21.95), I.white("Encoder_Line"), bevel=0.08)
    K.join("ANIM_Horn_Knob", [knob, line, *ridge_objs])

    # status LED clear of the mounting rings
    I.led_node("ANIM_LED_Green", 10.8, -3.6, T, "Green", "#22C55E", r=0.6, h=0.6)
    _normalize()


# ───────────────────────────── 5. joystick module ─────────────────────────────

def _joystick(cfg):
    w, d, h = cfg["bbox"]
    _remove([
        "Header", "PinLabel", "Joy_Base", "Joy_Gimbal", "ANIM_Horn_Stick",
        "ANIM_Horn_Cap", "ANIM_LED_Green", "Text_KY-023",
    ])

    xs = I.header_xs(5, w, margin=3.0)
    I.header("Header", xs, d / 2 - 1.8, T, pin_h=5.0, base_h=2.2)
    _labels(xs, d / 2 - 3.7, T + 0.08, 0.85, ["GND", "5V", "VRX", "VRY", "SW"])

    cy = -0.5
    # black joystick housing + side potentiometers + tactile switch
    K.box("Joy_Base", (23.0, 23.0, 7.0), (0, cy, T + 3.5), I.black("Joy_Base"), bevel=1.0)
    for sx in (-1, 1):
        K.box(f"Joy_Pot_{sx}", (3.2, 12.0, 8.0), (sx * 11.7, cy, T + 4.0), I.steel("Joy_Pot"), bevel=0.5)
        K.cyl(f"Joy_PotShaft_{sx}", 1.2, 1.8, (sx * 13.5, cy, T + 4.0), I.metal("Joy_PotShaft"), rot=(0, 90, 0), verts=16, bevel=0.15)
    K.box("Joy_SwitchBase", (4.4, 3.4, 2.6), (-12.2, -10.6, T + 1.3), I.black("Joy_Switch"), bevel=0.3)
    K.box("Joy_SwitchCap", (2.2, 1.8, 0.9), (-12.2, -10.6, T + 3.05), I.metal("Joy_SwitchCap"), bevel=0.2)

    # gimbal + shaft + thumb cap
    K.cyl("Joy_Gimbal", 4.2, 2.2, (0, cy, T + 7.6), I.steel("Joy_Gimbal"), verts=28, bevel=0.4)
    K.cyl("ANIM_Horn_Stick", 1.8, 7.5, (0, cy, T + 11.9), I.black("Joy_Stick"), verts=20, bevel=0.35)

    cap_mat = I.black("Joy_Cap")
    cap = K.cyl("Cap_Main", 5.8, 4.4, (0, cy, T + 17.4), cap_mat, verts=32, bevel=1.0)
    rim = K.ring("Cap_Rim", 5.75, 4.55, 0.55, (0, cy, T + 19.75), cap_mat, verts=32)
    dish = K.cyl("Cap_Dish", 4.4, 0.25, (0, cy, T + 19.62), I.dark("Joy_CapDish"), verts=28, bevel=0.05)
    K.join("ANIM_Horn_Cap", [cap, rim, dish])

    I.led_node("ANIM_LED_Green", 15.5, -10.5, T, "Green", "#22C55E", r=0.6, h=0.6)
    I.label("KY-023", 1.4, 0.5, -16.4, T + 0.08, bold=True, name="Text_KY-023")
    _normalize()


# ───────────────────────────── 6. potentiometer 10k ─────────────────────────────

def _potentiometer(cfg):
    w, d, h = cfg["bbox"]
    _remove(["Pot_", "ANIM_Horn_Knob"])

    # three clearly visible flat metal legs on the front side (body raised 5.5 mm)
    for i, x in enumerate((-3.4, 0.0, 3.4)):
        K.box(f"Pot_Pin_{i}", (1.2, 0.6, 5.5), (x, -3.6, 2.75), I.metal("Pot_Pin_Metal"), bevel=0.1)

    # blue pot body (5.5..16.0 mm)
    K.cyl("Pot_Body", 4.8, 10.5, (0, 0, 10.75), I.M("Pot_Blue", "#1E5BC6", roughness=0.45, coat=0.15), verts=32, bevel=0.5)
    # metal bushing + hex nut + shaft
    K.cyl("Pot_Bushing", 2.4, 2.6, (0, 0, 17.3), I.metal("Pot_Bushing"), verts=24, bevel=0.25)
    K.cyl("Pot_Nut", 3.5, 0.9, (0, 0, 16.95), I.metal("Pot_Nut"), verts=6, bevel=0.12)
    K.cyl("Pot_Shaft", 1.7, 2.6, (0, 0, 18.6), I.steel("Pot_Shaft"), verts=18, bevel=0.15)

    # black knob with knurl + white pointer line + 10K marking, joined into ANIM_Horn_Knob
    knob_mat = I.black("Pot_Knob")
    knob = K.cyl("Knob_Main", 6.9, 4.2, (0, 0, 19.9), knob_mat, verts=36, bevel=0.7)
    ridges = _knurl("Knob_Ridge", 6.85, 19.9, 3.8, 20, knob_mat, thickness=0.4, width=1.1)
    line = K.box("Knob_Line", (0.8, 3.4, 0.22), (0, 2.6, 22.03), I.white("Pot_Line"), bevel=0.08)
    mark = I.label("10K", 1.2, 0, -2.7, 22.03, "#F5F5F0", extrude=0.04, name="Knob_Mark", bold=True)
    K.join("ANIM_Horn_Knob", [knob, line, mark, *ridges])
    _normalize()


def apply(cfg):
    pid = cfg["id"]
    if pid == "ir-obstacle-sensor":
        _ir(cfg)
    elif pid in ("flame-sensor", "sound-sensor-ky038"):
        _sensor_board(cfg)
    elif pid == "rotary-encoder-module":
        _rotary(cfg)
    elif pid == "joystick-module":
        _joystick(cfg)
    elif pid == "potentiometer-10k":
        _potentiometer(cfg)
