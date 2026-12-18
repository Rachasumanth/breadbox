"""Per-batch model fixes for batch-01 (applied after iot_kit.build, before finalize)."""
from __future__ import annotations

import math

import bpy

import blender_kit as K
import iot_kit as I


def _model_objs():
    return list(bpy.data.collections[K.MODEL_COLLECTION].objects)


def _delete(pred):
    for o in _model_objs():
        if pred(o.name):
            bpy.data.objects.remove(o, do_unlink=True)


def _delete_prefixes(prefixes):
    _delete(lambda n: any(n == p or n.startswith(p) for p in prefixes))


def _find(prefix):
    for o in _model_objs():
        if o.name == prefix or o.name.startswith(prefix):
            return o
    return None


def _move(prefixes, dx=0.0, dy=0.0, dz=0.0):
    for o in _model_objs():
        if any(o.name == p or o.name.startswith(p) for p in prefixes):
            o.location.x += dx * K.MM
            o.location.y += dy * K.MM
            o.location.z += dz * K.MM


def _decimate(obj, ratio):
    if obj is None:
        return
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    mod = obj.modifiers.new("dec", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    bpy.ops.object.modifier_apply(modifier=mod.name)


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


# ───────────────────────────── per-part fixes ─────────────────────────────


def _fix_nano(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Tactile reset button: square black housing + silver plunger (was a tall plain cylinder).
    _delete_prefixes(["Reset"])
    K.box("Reset_Base", (4.2, 4.2, 1.2), (-w * 0.28, -3.0, t + 0.6), I.black("Reset_Base"), bevel=0.3)
    K.cyl("Reset_Cap", 1.45, 1.4, (-w * 0.28, -3.0, t + 1.2 + 0.7), I.steel("Reset_Cap"), verts=20, bevel=0.25)
    # Dark opening on the Mini-USB shell (-X face).
    usb = _find("USB_Mini")
    if usb is not None:
        ux = usb.location.x / K.MM
        K.box("USB_Mini_Opening", (0.16, d * 0.28, 2.4), (ux - w * 0.14 / 2 - 0.02, 0, t + 2.5),
              I.dark("USB_Opening"), bevel=0.05)
    # Power (red) + TX (yellow) status LEDs next to USB / crystal.
    I.led_node("ANIM_LED_Red", -14.6, 5.0, t, "Red", "#EF4444", r=0.45, h=0.45)
    I.led_node("ANIM_LED_Yellow", -13.0, 5.0, t, "Yellow", "#FACC15", r=0.45, h=0.45)


def _fix_pico(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Rebuild the 2x20 headers with low-poly pins + non-overlapping bases (cuts ~8k tris / ~350 KB).
    _delete_prefixes(["Header_-1_", "Header_1_"])
    xs = I.header_xs(20, w, margin=3.5, spacing=2.2)
    y = d / 2 - 1.4
    pin_h = max(4.5, h - t - 2.0)
    pm = I.metal()
    plastic = I.black()
    for side in (-1, 1):
        for i, x in enumerate(xs):
            K.box(f"Header_{side}_Base_{i}", (2.2, 2.2, 1.8), (x, side * y, t + 0.9), plastic, bevel=0.12)
            K.cyl(f"Header_{side}_Pin_{i}", 0.30, pin_h, (x, side * y, t + 1.8 + pin_h / 2), pm, verts=6, bevel=0.0)
    # Replace the 17-char marking (4.8k tris) with a crisp shorter marking; decimate the chip mark.
    _delete_prefixes(["Text_Raspberry"])
    K.text("Mark_PiPico", "Pi Pico", 2.0, (2.3, -4.9, t + 0.08),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.04, bold=True)
    _decimate(_find("RP2040_Mark"), 0.45)
    # BOOTSEL: real Pico has it between USB and RP2040, not on the silkscreen label.
    # Rename base so only the cap moves on press (ANIM_Button prefix binds both otherwise).
    base = _find("ANIM_Button_BOOTSEL_Base")
    if base is not None:
        base.name = "Button_BOOTSEL_Base"
    _move(["ANIM_Button_BOOTSEL", "Button_BOOTSEL_Base"], dx=-7.2, dy=0.4)
    # Dark opening on the micro-USB shell (-X face).
    usb = _find("USB_Micro")
    if usb is not None:
        ux = usb.location.x / K.MM
        K.box("USB_Micro_Opening", (0.16, d * 0.26, 2.2), (ux - w * 0.13 / 2 - 0.02, 0, t + 2.3),
              I.dark("USB_Opening"), bevel=0.05)


def _fix_tb6612(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Rebuild headers slightly inboard with smaller bases so corner mounting holes stay clear.
    _delete_prefixes(["Header_-1_", "Header_1_"])
    xs = I.header_xs(7, w, margin=0.0, spacing=2.1)
    pin_h = max(4.0, h - t - 2.0)
    side_names = {
        1: ["AO1", "AO2", "BO1", "BO2", "VM", "GND", "VCC"],
        -1: ["PWMA", "AIN1", "AIN2", "STBY", "BIN1", "BIN2", "PWMB"],
    }
    pm = I.metal()
    plastic = I.black()
    for side in (-1, 1):
        for i, x in enumerate(xs):
            K.box(f"Header_{side}_Base_{i}", (2.1, 2.1, 2.2), (x, side * 7.3, t + 1.1), plastic, bevel=0.12)
            K.cyl(f"Header_{side}_Pin_{i}", 0.32, pin_h, (x, side * 7.3, t + 2.2 + pin_h / 2), pm, verts=8, bevel=0.0)
        for i, pid in enumerate(side_names[side]):
            I.label(pid, 0.62, xs[i], side * 5.55, t + 0.08, name=f"PinLabel_{side}_{i}")
    for o in _model_objs():
        if o.name.startswith("PinLabel_"):
            _decimate(o, 0.85)
        elif o.name.startswith("TB6612_Pin_"):
            _decimate(o, 0.5)
    # Smaller mounting holes at the corners, clear of headers.
    _delete_prefixes(["PCB_Hole_", "PCB_Ring_"])
    for sx in (-1, 1):
        for sy in (-1, 1):
            hx, hy = sx * 8.7, sy * 8.7
            K.cyl(f"PCB_Hole_{sx}_{sy}", 0.95, 0.06, (hx, hy, t + 0.02), I.dark("Hole_Dark"), verts=16, bevel=0.0)
            K.ring(f"PCB_Ring_{sx}_{sy}", 1.25, 0.95, 0.10, (hx, hy, t + 0.04), I.gold("Hole_Gold"), verts=18)
    # Move the hidden marking out from under the front header row.
    mark = _find("Text_TB6612FNG")
    if mark is not None:
        mark.location.y = 4.5 * K.MM
    # Move the power LED out from under the top-right header.
    led = _find("ANIM_LED_Red")
    if led is not None:
        led.location.x = 7.4 * K.MM
        led.location.y = 4.6 * K.MM


def _fix_buzzer(cfg):
    w, d, h = cfg["bbox"]
    # Rebuild with 11.6 mm diameter (target 12), smoother cylinders, flush side marking.
    _delete_prefixes(["ANIM_Vibrate_Body", "Buzzer_Top", "Buzzer_Hole", "Buzzer_Pin_", "Text_PIEZO", "Plus_"])
    r = 5.8
    body_h = h - 2.6
    K.cyl("ANIM_Vibrate_Body", r, body_h, (0, 0, 2.0 + body_h / 2), I.black("Buzzer_Black"), verts=48, bevel=0.5)
    K.cyl("ANIM_Vibrate_Top", r * 0.82, 0.4, (0, 0, h - 0.2), I.dark("Buzzer_Top"), verts=40, bevel=0.1)
    K.cyl("ANIM_Vibrate_Hole", r * 0.24, 0.2, (0, 0, h + 0.04), I.dark("Buzzer_Hole"), verts=24, bevel=0.0)
    for i, x in enumerate((-r * 0.45, r * 0.45)):
        K.cyl(f"Buzzer_Pin_{i}", 0.35, 3.5, (x, 0, 1.75), I.metal(), verts=8, bevel=0.04)
    I.label("PIEZO", 1.1, 0, -r + 0.02, h * 0.45, "#E5E7EB", rot=(90, 0, 0), extrude=0.03)
    # Polarity "+" mark on the top face.
    plus_m = I.M("Ink_#E5E7EB", "#E5E7EB", roughness=0.6)
    K.box("Plus_H", (1.5, 0.3, 0.08), (2.6, -2.6, h - 0.02), plus_m, bevel=0.0)
    K.box("Plus_V", (0.3, 1.5, 0.08), (2.6, -2.6, h - 0.02), plus_m, bevel=0.0)


def _fix_pump(cfg):
    w, d, h = cfg["bbox"]
    # Rebuild the pump to physically plausible proportions and make the impeller/sense visible.
    _delete(lambda n: True)
    cz = 13.5
    r_body = 11.0
    blue = I.M("Pump_Blue", "#2E6FB7", roughness=0.4, coat=0.2)
    darkm = I.M("Pump_Intake", "#0E1014", roughness=0.45)
    nozzle_m = I.M("Pump_Nozzle", "#D7DCE2", roughness=0.35)
    imp_m = I.white("Pump_Impeller")
    base_m = I.black("Pump_Base")
    sense_m = I.M("ANIM_Sense_Mat", "#38BDF8", roughness=0.45)

    K.cyl("Pump_Body", r_body, 26.5, (-1.8, 0, cz), blue, rot=(0, 90, 0), verts=40, bevel=0.7)
    K.cyl("Pump_Nozzle", 3.4, 8.8, (15.0, 0, 15.0), nozzle_m, rot=(0, 90, 0), verts=28, bevel=0.35)
    # Open intake ring so the spinning impeller is visible from the inlet side.
    K.ring("Pump_Intake", 7.8, 5.8, 3.4, (-17.0, 0, cz), darkm, rot=(0, 90, 0), verts=36)
    K.cyl("ANIM_Spin_X_Impeller", 5.4, 1.4, (-17.5, 0, cz), imp_m, rot=(0, 90, 0), verts=28, bevel=0.2)
    for k in range(4):
        ang = k * math.pi / 2
        K.box(
            f"ANIM_Spin_X_Blade_{k}",
            (1.0, 4.4, 2.2),
            (-17.8, math.cos(ang) * 3.4, cz + math.sin(ang) * 3.4),
            imp_m,
            bevel=0.2,
            rot=(math.degrees(ang), 0, 0),
        )
    K.cyl("Pump_Base", 11.9, 3.0, (-1.5, 0, 1.5), base_m, verts=36, bevel=0.35)
    # Emissive sense band around the body (replaces the box that poked out as two strips).
    K.ring("ANIM_Sense", 11.12, 10.78, 2.8, (4.8, 0, cz), sense_m, rot=(0, 90, 0), verts=40)
    # 2-wire lead + Dupont connector routed to the visible front side.
    I.wire("Pump_Wire_R", [(-9.0, -6.9, 5.0), (-11.2, -9.6, 1.4), (-8.3, -12.2, 2.6)], 0.55, "#D22B2B")
    I.wire("Pump_Wire_B", [(-8.2, -7.6, 4.6), (-10.2, -10.0, 1.2), (-5.7, -12.2, 2.6)], 0.55, "#1B1B1F")
    I.dupont("Pump_Connector", -7.0, -12.0, 0, n=2, color=I.BLACK)


def _fix_ir(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Smaller corner mounting holes (frees room for the trimpot and LED).
    _delete_prefixes(["PCB_Hole_", "PCB_Ring_"])
    for sx in (-1, 1):
        for sy in (-1, 1):
            hx, hy = sx * 14.6, sy * 3.7
            K.cyl(f"PCB_Hole_{sx}_{sy}", 0.9, 0.06, (hx, hy, t + 0.02), I.dark("Hole_Dark"), verts=16, bevel=0.0)
            K.ring(f"PCB_Ring_{sx}_{sy}", 1.25, 0.9, 0.10, (hx, hy, t + 0.04), I.gold("Hole_Gold"), verts=18)
    # Move LM393 toward the front so the VCC/GND/OUT labels are not buried under it.
    _move(["LM393"], dy=-0.8)
    _move(["PinLabel_0", "PinLabel_1", "PinLabel_2"], dy=0.25)
    for nm in ("PinLabel_0", "PinLabel_1", "PinLabel_2"):
        o = _find(nm)
        if o is not None:
            o.scale = (0.85, 0.85, 1.0)
    # Trimpot was colliding with the OUT header base: scale to 4.0 mm and move into the clear end zone.
    s = 0.91
    old_x, old_y, base_z = 11.6, 1.0, t
    new_x, new_y = 12.0, -0.1
    for o in _model_objs():
        if o.name in ("Trimpot", "Trimpot_Screw", "Trimpot_Slot"):
            px, py, pz = o.location.x / K.MM, o.location.y / K.MM, o.location.z / K.MM
            o.location.x = (new_x + s * (px - old_x)) * K.MM
            o.location.y = (new_y + s * (py - old_y)) * K.MM
            o.location.z = (base_z + s * (pz - base_z)) * K.MM
            o.scale = (s, s, s)
    # LED was sitting on the corner hole ring; move it to the clear front-right area.
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = 11.8 * K.MM
        led.location.y = -3.9 * K.MM
    # Marking: move slightly back from the front edge, keep it clear of chip and sense bar.
    mark = _find("Text_IR LINE")
    if mark is not None:
        mark.location.y = -2.9 * K.MM
    # Sense: thin emissive strip along the front edge instead of a block covering the marking.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (6.5, 0.65, 0.2), (0, -4.55, t + 0.1),
          I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), bevel=0.15)


FIXERS = {
    "arduino-nano-v3": _fix_nano,
    "raspberry-pi-pico": _fix_pico,
    "tb6612fng-module": _fix_tb6612,
    "piezo-buzzer": _fix_buzzer,
    "pump-5v-mini": _fix_pump,
    "ir-line-sensor": _fix_ir,
}


def apply(cfg):
    fn = FIXERS.get(cfg["id"])
    if fn is not None:
        fn(cfg)
        _recenter()
