"""Per-batch model fixes for batch-12 (applied after iot_kit.build, before finalize)."""
from __future__ import annotations

import math

import bpy

import blender_kit as K
import iot_kit as I


def _clear():
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)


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


def _sense_mat(color="#38BDF8"):
    return I.M("ANIM_Sense_Mat", color, roughness=0.42,
               emission=color, emission_strength=0.22)


def _frame(name, cx, cy, w, d, z, color="#38BDF8", bar=0.28, thick=0.14):
    """Thin emissive rectangular outline (4 bars) centred at cx, cy."""
    m = _sense_mat(color)
    hw, hd = w / 2, d / 2
    K.box(f"{name}_T", (w + bar, bar, thick), (cx, cy + hd, z + thick / 2), m, bevel=0.05)
    K.box(f"{name}_B", (w + bar, bar, thick), (cx, cy - hd, z + thick / 2), m, bevel=0.05)
    K.box(f"{name}_L", (bar, d - bar, thick), (cx - hw, cy, z + thick / 2), m, bevel=0.05)
    K.box(f"{name}_R", (bar, d - bar, thick), (cx + hw, cy, z + thick / 2), m, bevel=0.05)


# ───────────────────────────── acs712-current ─────────────────────────────
def _acs712(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 30 x 18 x 12
    t = 1.6
    I.pcb(cfg, w, d, t, I.PCB_BLUE)
    I.silk_border(w, d, t)

    # Blue screw terminals at both ends with outward wire entries
    I.screw_terminal("Term_L", -w / 2 + 5.0, 0, t, poles=1, color=I.BLUE_TERM,
                     height=9.0, depth=8.0, width=8.0, entry_side="-x")
    I.screw_terminal("Term_R", w / 2 - 5.0, 0, t, poles=1, color=I.BLUE_TERM,
                     height=9.0, depth=8.0, width=8.0, entry_side="+x")

    # ACS712 SOIC-8 chip with readable top marking
    I.chip("ACS712", 6.0, 5.0, 1.4, 0, 1.0, t, label_text="ACS712", pins=8)
    I.label("20A", 0.85, 0, -0.35, t + 1.44, "#C9CCD0")

    # 3-pin signal header at the back edge, exact 12 mm height
    xs = I.header_xs(3, 9.0, margin=1.0, spacing=2.54)
    I.header("Header", xs, d / 2 - 1.8, t, pin_h=8.2, base_h=2.2)
    for i, pid in enumerate(["VCC", "GND", "OUT"]):
        I.label(pid, 0.9, xs[i], 4.95, t + 0.08, name=f"PinLabel_{i}")

    # Subtle pulsing outline around the chip (keeps chip + label visible)
    _frame("ANIM_Sense_Chip", 0, 1.0, 6.9, 5.9, t, "#F97316", bar=0.30, thick=0.14)

    I.label("ACS712 20A", 1.4, 0, -d / 2 + 2.2, t + 0.08)
    I.led_node("ANIM_LED_Green", 9.0, -6.4, t, "Green", "#22C55E", r=0.65, h=0.65)

    # Small SMD passives for board realism
    K.box("SMD_Cap", (1.4, 0.9, 0.5), (-3.8, -4.2, t + 0.25),
          I.M("SMD_Ceramic", "#B08A5A", roughness=0.5), bevel=0.1)
    K.box("SMD_Res", (1.2, 0.7, 0.4), (3.8, -4.2, t + 0.2),
          I.black("Resistor_Black"), bevel=0.1)
    _recenter()


# ───────────────────────────── water-level-sensor ─────────────────────────────
def _water(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 60 x 20 x 8
    t = 1.6
    I.pcb(cfg, w, d, t, I.PCB_BLUE)
    I.silk_border(w, d, t)

    gold = I.gold("WL_Gold")
    # Interdigitated gold comb traces: top bus feeds even fingers, bottom bus feeds odd fingers
    n = 12
    xs = [-19.25 + i * (38.5 / (n - 1)) for i in range(n)]
    top_bus_y = 4.3
    bot_bus_y = -6.3
    K.box("WL_Bus_Top", (39.4, 0.6, 0.14), (0, top_bus_y, t + 0.07), gold, bevel=0.06)
    K.box("WL_Bus_Bot", (39.4, 0.6, 0.14), (0, bot_bus_y, t + 0.07), gold, bevel=0.06)
    for i, x in enumerate(xs):
        if i % 2 == 0:
            # finger hanging down from top bus
            y0, y1 = bot_bus_y + 0.5, top_bus_y
        else:
            # finger rising up from bottom bus
            y0, y1 = bot_bus_y, top_bus_y - 0.5
        length = y1 - y0
        K.box(f"WL_Trace_{i}", (1.15, length, 0.14), (x, (y0 + y1) / 2, t + 0.07),
              gold, bevel=0.07)

    # 3-pin header at the back edge, exact 8 mm height
    xs_h = I.header_xs(3, 9.0, margin=1.0, spacing=2.54)
    I.header("Header", xs_h, d / 2 - 1.8, t, pin_h=4.2, base_h=2.2)
    for i, pid in enumerate(["VCC", "GND", "S"]):
        I.label(pid, 0.85, xs_h[i], 6.45, t + 0.08, name=f"PinLabel_{i}")

    # Pulsing outline around the exposed trace field
    _frame("ANIM_Sense_Frame", 0, -1.0, 40.4, 11.6, t, "#38BDF8", bar=0.30, thick=0.14)

    I.label("WATER LEVEL", 1.3, 0, -8.1, t + 0.08, bold=True)
    I.led_node("ANIM_LED_Blue", 22.5, -6.6, t, "Blue", "#3B82F6", r=0.65, h=0.65)
    _recenter()


# ───────────────────────────── lm35-temperature ─────────────────────────────
def _lm35(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 8 x 6 x 10
    black = I.black("LM35_Black")

    # TO-92 D-shaped body: flat front face (-Y), full-width rounded back (+Y)
    body_h = 6.6
    z0 = 3.4
    zc = z0 + body_h / 2
    K.cyl("LM35_Round", 3.0, body_h, (0, 0.0, zc), black, verts=40, bevel=0.45)
    K.box("LM35_Front", (6.0, 2.4, body_h), (0, -1.8, zc), black, bevel=0.45)

    # 3 metal legs emerging from the bottom of the body
    for i, x in enumerate((-2.0, 0.0, 2.0)):
        K.cyl(f"LM35_Leg_{i}", 0.32, 3.6, (x, 0.0, 1.8), I.metal(), verts=10, bevel=0.04)

    # Marking on the flat face + subtle pulsing sense strip underneath
    I.label("LM35", 1.45, 0, -3.04, 7.55, "#D8D8D8", rot=(90, 0, 0),
            extrude=0.05, bold=True)
    K.box("ANIM_Sense_Bar", (3.6, 0.14, 0.42), (0, -3.05, 5.35),
          _sense_mat("#F97316"), bevel=0.06)
    _recenter()


# ───────────────────────────── mq-135-air-quality ─────────────────────────────
def _mq135(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 32 x 22 x 16
    t = 1.6
    I.pcb(cfg, w, d, t, I.PCB_BLUE)
    I.silk_border(w, d, t)

    cx, cy = -5.5, -2.0
    can_r = 7.6
    can_h = 13.4
    z_bot = t
    z_top = z_bot + can_h  # 15.0

    # Metal mesh cylinder can
    K.cyl("MQ_Can", can_r, can_h, (cx, cy, z_bot + can_h / 2),
          I.steel("MQ_Mesh"), verts=40, bevel=0.25)
    # Bottom crimp band + horizontal mesh rings
    K.ring("MQ_BaseBand", 7.95, 7.35, 1.0, (cx, cy, z_bot + 0.5),
           I.metal("MQ_Band"), verts=40)
    for k, zz in enumerate((z_bot + 1.9, z_bot + 4.7, z_bot + 7.5, z_bot + 10.3, z_bot + 12.6)):
        K.ring(f"MQ_Band_{k}", 7.72, 7.45, 0.28, (cx, cy, zz),
               I.metal("MQ_Band"), verts=40)
    # Vertical mesh wires around the can
    wire_m = I.M("MQ_Wire", "#6B7077", metallic=0.8, roughness=0.4)
    for k in range(24):
        a = 2 * 3.14159265 * k / 24
        K.box(f"MQ_Wire_{k}", (0.24, 0.24, can_h - 1.6),
              (cx + 7.55 * math.cos(a), cy + 7.55 * math.sin(a),
               z_bot + can_h / 2),
              wire_m, bevel=0.04, rot=(0, 0, math.degrees(a)))
    # Top rim + dark mesh top with concentric rings and radial spokes
    K.ring("MQ_TopRim", 7.78, 6.85, 0.45, (cx, cy, z_top - 0.05),
           I.metal("MQ_Rim"), verts=40)
    K.cyl("MQ_Top", 6.9, 0.30, (cx, cy, z_top + 0.05),
          I.M("MQ_TopDark", "#30343A", metallic=0.4, roughness=0.45), verts=36, bevel=0.1)
    for k, r in enumerate((5.2, 3.5, 1.8)):
        K.ring(f"MQ_TopMesh_{k}", r, r - 0.22, 0.10, (cx, cy, z_top + 0.24),
               I.metal("MQ_Rim"), verts=32)
    for k in range(8):
        a = 3.14159265 * k / 8
        L = 2 * 6.6
        K.box(f"MQ_TopSpoke_{k}", (L, 0.16, 0.10),
              (cx, cy, z_top + 0.24),
              I.metal("MQ_Rim"), bevel=0.03, rot=(0, 0, math.degrees(a)))
    # 6 sensor pins at the front bottom of the can
    for k in range(6):
        K.box(f"MQ_Pin_{k}", (0.45, 0.45, 2.0),
              (cx - 3.0 + k * 1.2, cy - 7.55, z_bot + 1.0),
              I.metal(), bevel=0.05)

    # LM393 comparator
    I.chip("LM393", 4.2, 3.0, 1.3, 9.8, -5.0, t, label_text="LM393", pins=8)
    # Blue trimpot clear of the top-right mounting hole
    I.trim_pot("Trimpot", 11.3, 3.5, t, size=4.4)
    # 4-pin header at the back edge with labels clear of the can
    xs = I.header_xs(4, w, margin=3.0)
    I.header("Header", xs, d / 2 - 1.8, t, pin_h=8.0, base_h=2.2)
    for i, pid in enumerate(["VCC", "GND", "DO", "AO"]):
        I.label(pid, 0.95, xs[i], 6.7, t + 0.08, name=f"PinLabel_{i}")

    I.label("MQ-135", 1.7, 6.8, -8.9, t + 0.08, bold=True)
    I.led_node("ANIM_LED_Green", 13.2, -0.4, t, "Green", "#22C55E", r=0.65, h=0.65)

    # SMD passives
    K.box("SMD_Cap", (1.4, 0.9, 0.5), (6.0, -5.2, t + 0.25),
          I.M("SMD_Ceramic", "#B08A5A", roughness=0.5), bevel=0.1)
    K.box("SMD_Res", (1.2, 0.7, 0.4), (5.3, -1.6, t + 0.2),
          I.black("Resistor_Black"), bevel=0.1)
    _recenter()


# ───────────────────────────── hall-sensor-a3144 ─────────────────────────────
def _hall(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 20 x 14 x 8
    t = 1.6
    I.pcb(cfg, w, d, t, I.PCB_BLUE)
    I.silk_border(w, d, t)

    # 3-pin header at back edge, exact 8 mm height
    xs = [-2.54, 0.0, 2.54]
    I.header("Header", xs, d / 2 - 2.1, t, pin_h=4.2, base_h=2.2)
    for i, pid in enumerate(["VCC", "GND", "OUT"]):
        I.label(pid, 0.8, xs[i], 2.95, t + 0.08, name=f"PinLabel_{i}")

    # TO-92 hall sensor: flat front face (-Y), rounded back (+Y)
    by = -2.0
    body_h = 5.4
    z0 = t + 0.8
    zc = z0 + body_h / 2
    black = I.black("Hall_Black")
    K.box("Hall_TO92_Front", (4.4, 1.6, body_h), (0, by - 0.8, zc), black, bevel=0.35)
    K.cyl("Hall_TO92_Round", 1.6, body_h, (0, by, zc), black, verts=28, bevel=0.4)
    # 3 legs going down into the PCB
    for i, x in enumerate((-1.4, 0.0, 1.4)):
        K.cyl(f"Hall_Leg_{i}", 0.26, 0.95, (x, by, t + 0.475), I.metal(), verts=8, bevel=0.03)
    # Marking on flat face
    I.label("A3144", 0.95, 0, by - 1.66, 5.45, "#D8D8D8", rot=(90, 0, 0),
            extrude=0.04, bold=True)
    # Subtle pulsing outline around the sensor footprint
    _frame("ANIM_Sense_Frame", 0, -1.95, 5.4, 4.3, t, "#38BDF8", bar=0.28, thick=0.14)

    I.label("A3144", 1.25, 0, -5.2, t + 0.08, bold=True)
    I.led_node("ANIM_LED_Green", 5.1, 2.1, t, "Green", "#22C55E", r=0.6, h=0.6)
    _recenter()


# ───────────────────────────── pulse-heart-sensor ─────────────────────────────
def _pulse(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 14 x 22 x 8
    t = 1.6
    I.pcb(cfg, w, d, t, I.PCB_RED, holes=False)
    I.silk_border(w, d, t)

    # Two mounting holes at the top end only (bottom end carries the 6-pin header)
    for sx in (-1, 1):
        hx, hy = sx * 4.8, 8.3
        K.cyl(f"PCB_Hole_{sx}", 1.25, 0.06, (hx, hy, t + 0.02),
              I.dark("Hole_Dark"), verts=16, bevel=0.0)
        K.ring(f"PCB_Ring_{sx}", 1.75, 1.25, 0.10, (hx, hy, t + 0.04),
               I.gold("Hole_Gold"), verts=18)

    # 6-pin header at the front edge, exact 8 mm height
    xs = [-5.0, -3.0, -1.0, 1.0, 3.0, 5.0]
    I.header("Header", xs, -9.2, t, pin_h=4.4, base_h=2.0, base_size=1.95, pin_r=0.3)
    for i, pid in enumerate(["VIN", "GND", "SCL", "SDA", "INT", "IRD"]):
        I.label(pid, 0.66, xs[i], -7.35, t + 0.08, name=f"PinLabel_{i}")

    # MAX30102 IC + label (label clear of chip pins and window frame)
    I.chip("MAX30102_IC", 3.7, 3.7, 1.3, 0, -3.75, t, pins=14)
    I.label("MAX30102", 0.85, 0, -0.42, t + 0.08, bold=True)

    # Optical window assembly: dark base + glossy black glass
    K.box("MAX30102_Base", (6.8, 5.4, 0.6), (0, 3.2, t + 0.3),
          I.dark("Pulse_Base"), bevel=0.25)
    K.box("MAX30102_Window", (6.2, 4.8, 1.8), (0, 3.2, t + 0.6 + 0.9),
          I.M("Pulse_Glass", "#141821", roughness=0.12, coat=0.85), bevel=0.5)
    glass_top = t + 0.6 + 1.8  # 4.0
    # Red / IR LEDs + photodiode on the glass
    K.cyl("ANIM_Sense_Red", 0.78, 0.16, (-1.6, 3.2, glass_top + 0.02),
          I.M("Pulse_LED_R", "#E11D48", roughness=0.2, emission="#E11D48",
              emission_strength=0.7), verts=20, bevel=0.04)
    K.cyl("ANIM_Sense_IR", 0.78, 0.16, (1.6, 3.2, glass_top + 0.02),
          I.M("Pulse_LED_IR", "#7C3AED", roughness=0.2, emission="#7C3AED",
              emission_strength=0.7), verts=20, bevel=0.04)
    K.cyl("Pulse_Photodiode", 0.6, 0.14, (0, 3.2, glass_top + 0.01),
          I.M("Pulse_PD", "#2A2F3A", roughness=0.25, coat=0.5), verts=18, bevel=0.03)

    # Subtle pulsing outline around the window footprint
    _frame("ANIM_Sense_Frame", 0, 3.2, 7.0, 5.6, t, "#FB7185", bar=0.30, thick=0.14)

    # SMD passives
    K.box("SMD_Cap", (1.3, 0.8, 0.5), (-4.2, -4.6, t + 0.25),
          I.M("SMD_Ceramic", "#B08A5A", roughness=0.5), bevel=0.1)
    K.box("SMD_Res", (1.2, 0.7, 0.4), (4.2, -4.6, t + 0.2),
          I.black("Resistor_Black"), bevel=0.1)
    _recenter()


_HANDLERS = {
    "acs712-current": _acs712,
    "water-level-sensor": _water,
    "lm35-temperature": _lm35,
    "mq-135-air-quality": _mq135,
    "hall-sensor-a3144": _hall,
    "pulse-heart-sensor": _pulse,
}


def apply(cfg):
    fn = _HANDLERS.get(cfg["id"])
    if fn is not None:
        fn(cfg)
