"""Local QA fixes for batch-09 (applied after iot_kit.build, before finalize).

Fixes recorded in each part's qa.md:
  ws2812b-led-strip   : pixel 0 collided with 5V/DIN/GND pads; labels/pads moved
                        to a dedicated left end-zone, pixel pitch evened out,
                        WS2812B silk marking added, taller 5050 packages.
  rgb-led-module      : dome was oversized/off-centre and clipped the header,
                        pins had no R/G/B/GND labels, missing series resistors;
                        rebuilt with labelled 4-pin header, 5 mm clear LED,
                        R/G/B emissive dies and three SMD resistors.
  active-buzzer-5v    : body was only 10.1 mm wide (target 12) and ACTIVE text
                        floated in front of the shell; widened to 11.8 mm,
                        text re-seated on the front tangent, pins lengthened.
  28byj-48-stepper    : connector was buried inside the body with only 2 of 5
                        pins visible, tabs read as detached blocks, gear was a
                        static cube; rebuilt with proper mounting ears + holes,
                        protruding 5-pin connector with 5 sockets, spinning
                        white gear + D-shaft (ANIM_Spin_Z_*), 28BYJ-48 marking.
  uln2003-stepper-driver: power LED sat inside the top-right mounting hole and
                        the white connector had 5 bare pins poking out of a
                        plain block; LED moved + PWR silk, connector rebuilt
                        as a 5-socket JST shroud with MOTOR silk.
  drv8833-motor-driver: green LED sat inside a mounting hole, header bases
                        clipped the hole rings, pins made the board 7.8 mm
                        tall (target 6), and the DRV8833 silk label was hidden
                        under the front header; mounting holes removed, headers
                        slimmed to 5.9 mm, LED moved, label relocated.
"""
import math

import bpy
import blender_kit as K
import iot_kit as I


def _all_model_objs():
    return list(bpy.data.collections[K.MODEL_COLLECTION].objects)


def _delete_where(pred):
    for o in _all_model_objs():
        if pred(o.name):
            bpy.data.objects.remove(o, do_unlink=True)


def _delete_all():
    for o in _all_model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    K._MODEL_OBJECTS.clear()


# ───────────────────────────── ws2812b-led-strip ─────────────────────────────

def _ws2812b(cfg):
    _delete_all()
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb_m = I.pcb_mat("#17191D")
    K.box("Strip_PCB", (w, d, t), (0, 0, t / 2), pcb_m, bevel=0.4)
    # subtle white silkscreen edges
    for sy in (-1, 1):
        K.box(f"Strip_Silk_{sy}", (w - 3.0, 0.22, 0.06), (0, sy * (d / 2 - 0.75), t + 0.03), I.silk(), bevel=0.0)
    # cut line separating the input pads from the pixel chain
    K.box("Strip_CutLine", (0.28, d - 2.0, 0.06), (-35.5, 0, t + 0.03), I.silk(), bevel=0.0)

    # 3 solder pads + readable labels at the left end
    for i, (x, pid) in enumerate([(-47.4, "5V"), (-44.0, "DIN"), (-40.6, "GND")]):
        K.box(f"Strip_Pad_{i}", (2.7, 3.4, 0.20), (x, -2.9, t + 0.10), I.gold("Strip_Pad"), bevel=0.1)
        I.label(pid, 1.0, x, 0.9, t + 0.05, "#F5F5F0", name=f"PinLabel_{i}", bold=True, extrude=0.04)
    # direction arrow between pads and cut line
    K.box("Strip_Arrow_Shaft", (1.8, 0.30, 0.06), (-38.1, -2.9, t + 0.03), I.silk(), bevel=0.0)
    K.box("Strip_Arrow_Head1", (0.7, 0.30, 0.06), (-37.4, -2.6, t + 0.03), I.silk(), bevel=0.0, rot=(0, 0, -45))
    K.box("Strip_Arrow_Head2", (0.7, 0.30, 0.06), (-37.4, -3.2, t + 0.03), I.silk(), bevel=0.0, rot=(0, 0, 45))

    # 8 WS2812B 5050 pixels, evenly spaced clear of the pad zone
    n = cfg.get("pixels", 8)
    cols = ["#EF4444", "#F59E0B", "#22C55E", "#06B6D4", "#3B82F6", "#8B5CF6", "#EC4899", "#FFFFFF"]
    x0, x1 = -30.0, 40.0
    for i in range(n):
        x = x0 + i * (x1 - x0) / max(1, n - 1)
        K.box(f"Pixel_Base_{i}", (5.2, 5.2, 2.0), (x, 0, t + 1.0), I.white("Pixel_White"), bevel=0.45)
        # small white package chamfer / corner marker
        K.box(f"Pixel_Notch_{i}", (0.9, 0.9, 0.35), (x - 1.85, -1.85, t + 2.02), I.M("Pixel_Notch", "#D8D8D2", roughness=0.6), bevel=0.1)
        col = cols[i % 8]
        m = I.M(f"ANIM_LED_RGB_{i}", col, roughness=0.2, emission=col, emission_strength=0.6, coat=0.5)
        K.box(f"ANIM_LED_RGB_{i}", (3.4, 3.4, 1.8), (x, 0, t + 2.0 + 0.9), m, bevel=0.4)

    # silkscreen marking on the free right end
    I.label("WS2812B", 1.35, 44.8, 0, t + 0.05, "#F5F5F0", rot=(0, 0, 90), name="Text_WS2812B", bold=True, extrude=0.04)
    # short gold output pads at the right end (daisy-chain)
    for i, y in enumerate((-2.2, 0.0, 2.2)):
        K.box(f"Strip_OutPad_{i}", (2.0, 1.6, 0.18), (48.3, y, t + 0.09), I.gold("Strip_Pad"), bevel=0.08)


# ───────────────────────────── rgb-led-module ─────────────────────────────

def _rgb_module(cfg):
    _delete_all()
    w, d, h = cfg["bbox"]
    t = 1.6
    I.pcb(cfg, w, d, t, "#17191D", holes=False)
    I.silk_border(w, d, t)

    # 4-pin header R / G / B / GND along the back edge
    xs = [-3.81, -1.27, 1.27, 3.81]
    y = 5.25
    base_h, pin_h = 2.0, 4.35
    for i, x in enumerate(xs):
        K.box(f"Header_Base_{i}", (2.2, 2.2, base_h), (x, y, t + base_h / 2), I.black(), bevel=0.18)
        K.cyl(f"Header_Pin_{i}", 0.30, pin_h, (x, y, t + base_h + pin_h / 2), I.metal(), verts=10, bevel=0.03)
    for i, (x, pid) in enumerate(zip(xs, ["R", "G", "B", "GND"])):
        I.label(pid, 0.85 if len(pid) == 1 else 0.70, x, 3.15, t + 0.05, "#F5F5F0", name=f"PinLabel_{i}", bold=True, extrude=0.04)

    # three SMD series resistors flanking the LED
    for i, (rx, ry) in enumerate([(-5.4, -2.4), (-5.4, 0.6), (5.4, -1.0)]):
        K.box(f"Res_Body_{i}", (1.25, 2.3, 0.5), (rx, ry, t + 0.25), I.black("SMD_Resistor"), bevel=0.08)
        for sy in (-1, 1):
            K.box(f"Res_Cap_{i}_{sy}", (1.28, 0.45, 0.52), (rx, ry + sy * 0.95, t + 0.25), I.metal("SMD_Cap"), bevel=0.04)

    # 5 mm RGB LED: white package base, clear body + dome, R/G/B emissive dies
    lx, ly = 0.0, -1.4
    K.box("RGB_Package", (3.2, 3.2, 1.2), (lx, ly, t + 0.6), I.white("LED_Package"), bevel=0.28)
    clear = I.M("RGB_Dome_Clear", "#E8EEF8", roughness=0.08, alpha=0.30, coat=0.8)
    K.cyl("RGB_Lens_Body", 2.45, 1.8, (lx, ly, t + 1.2 + 0.9), clear, verts=32, bevel=0.15)
    K.sphere("RGB_Dome", 2.45, (lx, ly, t + 1.2 + 1.8), clear, scale=(1, 1, 0.80), segments=28, rings=14)
    for name, dx, col in [("R", -1.25, "#EF4444"), ("G", 0.0, "#22C55E"), ("B", 1.25, "#3B82F6")]:
        I.led_node(f"ANIM_LED_{name}", dx, ly, t + 1.2, name, col, r=0.72, h=0.95)
    I.label("RGB", 1.25, 0, -5.45, t + 0.05, "#F5F5F0", name="Text_RGB", bold=True, extrude=0.05)


# ───────────────────────────── active-buzzer-5v ─────────────────────────────

def _buzzer(cfg):
    _delete_all()
    w, d, h = cfg["bbox"]
    r = 5.88  # 11.76 mm diameter, target 12 mm
    body_bottom = 2.4
    body_top = 9.55
    K.cyl("ANIM_Vibrate_Body", r, body_top - body_bottom, (0, 0, (body_bottom + body_top) / 2),
          I.black("Buzzer_Black"), verts=40, bevel=0.45)
    K.cyl("Buzzer_Top", r * 0.82, 0.38, (0, 0, body_top + 0.19), I.dark("Buzzer_Top"), verts=36, bevel=0.10)
    K.ring("Buzzer_Ring", r * 0.72, r * 0.66, 0.10, (0, 0, body_top + 0.40), I.dark("Buzzer_Hole"), verts=36)
    K.cyl("Buzzer_Hole", r * 0.22, 0.10, (0, 0, body_top + 0.42), I.dark("Buzzer_Hole"), verts=24, bevel=0.0)
    for i, x in enumerate((-r * 0.44, r * 0.44)):
        K.cyl(f"Buzzer_Pin_{i}", 0.35, 3.9, (x, 0, 1.95), I.metal(), verts=10, bevel=0.04)
    # marking seated on the front tangent of the shell
    I.label("ACTIVE", 1.25, 0, -(r - 0.04), 6.0, "#F1F1EC", rot=(90, 0, 0), extrude=0.10, name="Text_ACTIVE", bold=True)


# ───────────────────────────── 28byj-48-stepper ─────────────────────────────

def _stepper_28byj(cfg):
    _delete_all()
    w, d, h = cfg["bbox"]
    blue = I.M("Stepper_Blue", "#2E7BD6", roughness=0.4, coat=0.2)
    seam = I.M("Stepper_Seam", "#1F5FB0", roughness=0.5)
    steel = I.steel("Stepper_Steel")
    wht = I.white("Stepper_Shaft")

    body_r = 13.6
    body_h = 19.5
    K.cyl("Stepper_Body", body_r, body_h, (0, 0, body_h / 2), blue, verts=48, bevel=0.9)
    K.ring("Stepper_Band", body_r + 0.10, body_r - 0.15, 0.55, (0, 0, 12.2), seam, verts=48)
    K.ring("Stepper_BottomLip", body_r + 0.15, body_r - 0.6, 1.3, (0, 0, 0.65), seam, verts=48)
    K.cyl("Stepper_Top", 13.3, 2.0, (0, 0, body_h + 1.0), steel, verts=48, bevel=0.45)
    I.label("28BYJ-48", 1.5, 0, -9.3, body_h + 2.04, "#2A2F36", name="Text_28BYJ", bold=True, extrude=0.03)

    # mounting ears at +/-X (span exactly 33 mm)
    for sx in (-1, 1):
        tx = sx * 14.25
        K.box(f"Stepper_Tab_{sx}", (4.5, 9.0, 3.4), (tx, 0, 1.7), blue, bevel=0.5)
        K.cyl(f"Stepper_TabHole_{sx}", 1.25, 0.12, (sx * 14.9, 0, 3.42), I.dark("Hole_Dark"), verts=24, bevel=0.0)
        K.ring(f"Stepper_TabRing_{sx}", 1.58, 1.25, 0.14, (sx * 14.9, 0, 3.45), I.steel("Stepper_HoleRing"), verts=24)
        # small gusset joining ear to shell
        K.box(f"Stepper_Gusset_{sx}", (2.0, 6.0, 3.0), (sx * 12.6, 0, 3.2), blue, bevel=0.4)

    # white gear (12 teeth) + shaft, all spinning around Z
    gear_z = body_h + 2.0 + 1.1
    K.cyl("ANIM_Spin_Z_Gear", 3.55, 2.2, (0, 0, gear_z), wht, verts=28, bevel=0.35)
    for k in range(12):
        a = k * (360.0 / 12)
        rad = math.radians(a)
        K.box(f"ANIM_Spin_Z_Tooth_{k}", (1.1, 1.55, 2.2),
              (math.cos(rad) * 3.85, math.sin(rad) * 3.85, gear_z), wht,
              bevel=0.22, rot=(0, 0, a))
    K.cyl("ANIM_Spin_Z_GearHub", 2.1, 0.6, (0, 0, gear_z + 1.35), wht, verts=24, bevel=0.2)
    shaft_z0 = gear_z + 1.1
    K.cyl("ANIM_Spin_Z_Shaft", 1.7, h - shaft_z0, (0, 0, (shaft_z0 + h) / 2), wht, verts=24, bevel=0.30)

    # 5-pin white connector on a boss at the front (-Y), 5 sockets visible on top
    K.box("Stepper_ConnBoss", (10.5, 3.2, 5.0), (0, -11.7, 8.6), blue, bevel=0.5)
    K.box("Stepper_Connector", (12.6, 3.6, 5.0), (0, -13.2, 8.6), I.white("JST_White"), bevel=0.45)
    for i in range(5):
        x = -5.08 + i * 2.54
        K.box(f"Stepper_ConnSlot_{i}", (1.45, 1.45, 0.25), (x, -13.75, 11.08), I.dark("JST_Slot"), bevel=0.08)
        K.cyl(f"Stepper_ConnPin_{i}", 0.26, 0.55, (x, -13.75, 11.12), I.metal(), verts=10, bevel=0.03)
    K.box("Stepper_ConnLatch", (4.2, 0.55, 0.9), (0, -14.95, 10.4), I.white("JST_White"), bevel=0.15)


# ───────────────────────────── uln2003-stepper-driver ─────────────────────────────

def _uln2003(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_where(lambda n: n == "ANIM_LED_Red" or n == "Stepper_Out" or n.startswith("Stepper_Out_Pin_"))

    # power LED moved clear of the top-right mounting hole
    I.led_node("ANIM_LED_Red", 11.6, 10.9, t, "Red", "#EF4444", r=0.62, h=0.62)
    I.label("PWR", 0.82, 11.6, 8.9, t + 0.05, "#F5F5F0", name="Text_PWR", bold=True, extrude=0.04)

    # white 5-pin JST stepper output connector with real sockets
    cx, cy = 9.6, -2.2
    K.box("Stepper_Out", (11.6, 5.2, 4.4), (cx, cy, t + 2.2), I.white("JST_White"), bevel=0.5)
    K.box("Stepper_Out_Latch", (3.4, 0.7, 1.3), (cx, cy - 2.75, t + 3.7), I.white("JST_White"), bevel=0.18)
    for i in range(5):
        x = cx - 4.4 + i * 2.2
        K.box(f"Stepper_Out_Slot_{i}", (1.5, 1.5, 0.25), (x, cy, t + 4.42), I.dark("JST_Slot"), bevel=0.08)
        K.cyl(f"Stepper_Out_Pin_{i}", 0.26, 0.55, (x, cy, t + 4.48), I.metal(), verts=10, bevel=0.03)
    I.label("MOTOR", 1.15, cx, -6.1, t + 0.05, "#F5F5F0", name="Text_MOTOR", bold=True, extrude=0.04)


# ───────────────────────────── drv8833-motor-driver ─────────────────────────────

def _drv8833(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_where(lambda n: (
        n.startswith("PCB_Hole_") or n.startswith("PCB_Ring_")
        or n.startswith("Header_1_") or n.startswith("Header_-1_")
        or n == "ANIM_LED_Green" or n == "Text_DRV8833"
    ))

    # slim 2 x 6 headers that stay inside the 6 mm height target
    xs = I.header_xs(6, w, margin=2.8, spacing=2.4)
    base_h, pin_h = 1.8, 2.5
    for side in (-1, 1):
        y = side * (d / 2 - 1.5)
        for i, x in enumerate(xs):
            K.box(f"Header_{side}_Base_{i}", (2.2, 2.2, base_h), (x, y, t + base_h / 2), I.black(), bevel=0.16)
            K.cyl(f"Header_{side}_Pin_{i}", 0.30, pin_h, (x, y, t + base_h + pin_h / 2), I.metal(), verts=10, bevel=0.03)

    # status LED tucked between the header and chip, clear of board corners
    I.led_node("ANIM_LED_Green", 8.25, 3.35, t, "Green", "#22C55E", r=0.55, h=0.55)
    I.label("PWR", 0.72, 8.0, 1.75, t + 0.05, "#F5F5F0", name="Text_PWR", bold=True, extrude=0.04)
    # silk marking visible between the front header and the chip pins
    I.label("DRV8833", 1.0, 0, -3.95, t + 0.05, "#F5F5F0", name="Text_DRV8833_Silk", bold=True, extrude=0.04)


def apply(cfg):
    pid = cfg.get("id")
    if pid == "ws2812b-led-strip":
        _ws2812b(cfg)
    elif pid == "rgb-led-module":
        _rgb_module(cfg)
    elif pid == "active-buzzer-5v":
        _buzzer(cfg)
    elif pid == "28byj-48-stepper":
        _stepper_28byj(cfg)
    elif pid == "uln2003-stepper-driver":
        _uln2003(cfg)
    elif pid == "drv8833-motor-driver":
        _drv8833(cfg)
