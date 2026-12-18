"""Batch-07 local model fixes (applied after iot_kit.build, before finalize)."""
import math

import bpy

import blender_kit as K
import iot_kit as I


def _objs():
    return [o for o in bpy.data.collections[K.MODEL_COLLECTION].objects if o.type == "MESH"]


def _del(pred):
    for o in list(_objs()):
        if pred(o.name):
            bpy.data.objects.remove(o, do_unlink=True)


def _recenter():
    objs = _objs()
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


def _move(name, x=None, y=None, z=None):
    o = bpy.data.objects.get(name)
    if o is None:
        return
    if x is not None:
        o.location.x = x * K.MM
    if y is not None:
        o.location.y = y * K.MM
    if z is not None:
        o.location.z = z * K.MM


def _header_2x4(xs, ys, z, base_h=2.0, pin_h=2.4, base_size=2.52):
    plastic, pm = I.black(), I.metal()
    for r, x in enumerate(xs):
        for c, y in enumerate(ys):
            K.box(f"Header_Base_{r}_{c}", (base_size, base_size, base_h), (x, y, z + base_h / 2), plastic, bevel=0.15)
            K.cyl(f"Header_Pin_{r}_{c}", 0.32, pin_h, (x, y, z + base_h + pin_h / 2), pm, verts=8, bevel=0.03)


# ───────────────────────────── nRF24L01+ ─────────────────────────────


def _nrf24(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _del(lambda n: n.startswith("Header_") or n.startswith("Ant_") or n == "NRF24_Mark"
         or n.startswith("PCB_Hole") or n.startswith("PCB_Ring"))
    # Single 2x4 header at the -X end (opposite the meander antenna)
    xs = [-w / 2 + 2.27, -w / 2 + 4.81]
    ys = [-3.81, -1.27, 1.27, 3.81]
    _header_2x4(xs, ys, t, base_h=2.0, pin_h=2.4)
    # Crystal clear of the header block
    _move("Crystal", x=-6.0, y=0.5)
    # Serpentine PCB meander antenna at +X
    gm = I.gold("Antenna")
    z = t + 0.09
    x0, dx, n = 8.4, 1.15, 5
    ylo, yhi = -5.2, 5.2
    for k in range(n):
        x = x0 + k * dx
        K.box(f"Ant_Bar_{k}", (0.35, yhi - ylo, 0.14), (x, 0, z), gm, bevel=0.0)
        if k < n - 1:
            yc = yhi if k % 2 == 0 else ylo
            K.box(f"Ant_Link_{k}", (dx + 0.35, 0.35, 0.14), (x + dx / 2, yc, z), gm, bevel=0.0)
    # Feed trace from chip to antenna (clear of the silk label)
    K.box("Ant_Feed", (5.9, 0.35, 0.14), (5.45, 0.5, z), gm, bevel=0.0)
    # Chip marking that fits inside the 5 mm package
    I.label("nRF24L01+", 0.68, 0, 0.5, t + 1.24, "#E5E7EB", extrude=0.03, name="NRF24_Mark", bold=True)
    # Move status LED clear of the meander antenna
    _move("ANIM_LED_Green", x=12.2, y=6.0)
    _recenter()


# ───────────────────────────── LoRa Ra-02 ─────────────────────────────


def _lora(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _del(lambda n: n.startswith("Header_") or n.startswith("LoRa_") or n.startswith("Text_Ra")
         or n.startswith("Text_SX1278") or n == "UFL" or n.startswith("PCB_Hole") or n.startswith("PCB_Ring"))
    # Single 2x4 header at the -X end
    xs = [-w / 2 + 2.27, -w / 2 + 4.81]
    ys = [-3.81, -1.27, 1.27, 3.81]
    _header_2x4(xs, ys, t, base_h=2.0, pin_h=3.0)
    # Silver shield shifted right to leave room for the header
    K.box("LoRa_Shield", (15.6, 11.2, 3.2), (2.2, 0.2, t + 1.6), I.metal("LoRa_Shield"), bevel=0.4)
    I.label("Ra-02", 1.8, 2.2, 1.7, t + 3.24, "#20242A", bold=True, name="Text_Ra-02")
    I.label("SX1278 433MHz", 0.95, 2.2, -1.3, t + 3.24, "#20242A", name="Text_SX1278")
    # U.FL connector top-right, wire antenna curves up within bbox
    K.cyl("UFL", 1.5, 1.6, (11.8, 3.6, t + 0.8), I.gold("UFL"), verts=18, bevel=0.2)
    K.cyl("UFL_Core", 0.55, 0.3, (11.8, 3.6, t + 1.7), I.dark("UFL_Dark"), verts=14, bevel=0.0)
    I.wire("LoRa_Antenna", [(11.8, 3.6, t + 1.6), (13.4, 5.2, 7.6), (12.3, 7.6, 11.3), (10.8, 7.6, 12.4)],
           0.5, "#1B1B1F")
    _move("ANIM_LED_Green", x=12.6, y=-6.8)
    _recenter()


# ───────────────────────────── ESP32-CAM ─────────────────────────────


def _esp32cam(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Clearer camera lens: brighter blue glass + silver bezel ring
    lens = bpy.data.objects.get("Cam_Glass")
    if lens is not None:
        lens.data.materials.clear()
        lens.data.materials.append(I.M("Cam_Glass_Lens", "#2E4E86", roughness=0.08, coat=0.9))
    K.ring("Cam_Bezel", 4.65, 3.12, 0.45, (-w * 0.12, 0, t + 12.02), I.metal("Lens_Bezel"), verts=32)
    K.cyl("Cam_Barrel", 4.5, 1.2, (-w * 0.12, 0, t + 7.4), I.dark("Cam_Barrel"), verts=28, bevel=0.25)
    I.label("OV2640", 0.8, -w * 0.12, 5.1, t + 7.04, "#BFC5CC", bold=True, name="Label_OV2640")
    # ESP32-S shield marking
    I.label("ESP32-S", 0.95, w * 0.18, 1.0, t + 3.04, "#20242A", bold=True, name="Label_ESP32S")
    # microSD slot openings (top slit + front slot)
    I.M("SD_Slit", "#0B0C0F", roughness=0.6)
    K.box("SD_Slit_Top", (7.2, 0.9, 0.12), (w * 0.20, -d * 0.385, t + 2.06), I.M("SD_Slit", "#0B0C0F"), bevel=0.05)
    K.box("SD_Slit_Front", (7.2, 0.12, 0.9), (w * 0.20, -d * 0.34 - d * 0.08 - 0.02, t + 1.0), I.M("SD_Slit", "#0B0C0F"), bevel=0.05)
    # Move board label clear of SD slot
    _move("Text_ESP32-CAM", x=-4.5)
    _recenter()


# ───────────────────────────── ESP32-S3 DevKitC-1 ─────────────────────────────


def _esp32s3(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _del(lambda n: n.startswith("Header_") or n.startswith("Text_ESP32-S3-W"))
    # Low-profile 2x22 headers: continuous plastic strips + merged pins per row
    spacing = 2.45
    xs = [-(21 * spacing) / 2 + i * spacing for i in range(22)]
    base_h, pin_h = 1.9, 8.0
    plastic, pm = I.black(), I.metal()
    for side in (-1, 1):
        y = side * (d / 2 - 1.45)
        K.box(f"Header_Strip_{side}", (52.8, 2.3, base_h), (0, y, t + base_h / 2), plastic, bevel=0.15)
        pins = []
        for i, x in enumerate(xs):
            pins.append(K.cyl(f"Header_PinTmp_{side}_{i}", 0.32, pin_h,
                              (x, y, t + base_h + pin_h / 2), pm, verts=6, bevel=0.0))
        K.join(f"Header_Pins_{side}", pins)
    # USB-C openings + pull connectors slightly inside board edge
    for i, y in enumerate((-d * 0.16, d * 0.16)):
        _move(f"USB_C_{i}", x=-w / 2 + 2.5)
        K.box(f"USB_C_Slot_{i}", (0.14, 4.4, 1.8), (-w / 2 + 2.5 - w * 0.13 / 2 - 0.04, y, t + 2.3),
              I.dark("USB_C_Dark"), bevel=0.5)
    # BOOT / RST labels
    I.label("BOOT", 0.8, -w * 0.30, 3.2, t + 0.08, name="Label_BOOT", bold=True)
    I.label("RST", 0.8, -w * 0.18, 3.2, t + 0.08, name="Label_RST", bold=True)
    # Larger shield marking
    I.label("ESP32-S3-WROOM-1", 1.1, w * 0.08, 0, t + 3.24, "#20242A", bold=True, name="Label_WROOM")
    # Addressable RGB LED (WS2812) next to status LEDs
    K.box("RGB_LED_Pkg", (2.2, 2.2, 1.0), (w * 0.17, d * 0.36, t + 0.5), I.white("WS2812_Pkg"), bevel=0.25)
    K.box("ANIM_LED_RGB_0", (1.4, 1.4, 0.7), (w * 0.17, d * 0.36, t + 1.3),
          I.M("ANIM_LED_RGB_0", "#EC4899", roughness=0.2, emission="#EC4899", emission_strength=0.5, coat=0.4),
          bevel=0.2)
    I.label("RGB", 0.6, w * 0.17, d * 0.36 + 1.9, t + 0.08, name="Label_RGB")
    _recenter()


# ───────────────────────────── MG996R servo ─────────────────────────────


def _mg996r(cfg):
    w, d, h = cfg["bbox"]
    _del(lambda n: True)
    blue = I.M("Servo_Blue", "#1C4E9C", roughness=0.35, coat=0.35)
    seam_m = I.M("Servo_Seam", "#123F8A", roughness=0.5)
    white = I.white("Servo_Horn")
    body_w, body_d, body_h = 22.5, 19.6, 27.0
    z0 = 0.0
    K.box("Servo_Body", (body_w, body_d, body_h), (0, 0, z0 + body_h / 2), blue, bevel=1.4)
    K.box("Servo_Seam", (body_w + 0.25, body_d + 0.25, 0.5), (0, 0, z0 + body_h * 0.42), seam_m, bevel=0.2)
    # Mounting tabs reach the 45 mm width
    tab_w = (w - body_w) / 2
    tab_z = z0 + body_h * 0.78
    for sx in (-1, 1):
        tx = sx * (body_w / 2 + tab_w / 2)
        K.box(f"Servo_Tab_{sx}", (tab_w, body_d * 0.92, 2.6), (tx, 0, tab_z), blue, bevel=0.6)
        K.cyl(f"Servo_TabHole_{sx}", 1.8, 2.8, (tx, 0, tab_z), I.dark("Hole_Dark"), verts=20, bevel=0.0)
    # Top gear boss
    boss_top = z0 + body_h + 3.0
    K.cyl("Servo_Boss", 5.2, 3.0, (0, 0.6, z0 + body_h + 1.5), blue, verts=28, bevel=0.4)
    # Top cover screws
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.cyl(f"Servo_Screw_{sx}_{sy}", 0.8, 0.5,
                  (sx * body_w * 0.34, sy * body_d * 0.30, z0 + body_h + 0.25),
                  I.metal("Screw_Silver"), verts=12, bevel=0.1)
    # 4-arm horn (all ANIM_Horn_* nodes rotate together around the hub)
    horn_z = boss_top + 1.05  # arm centre
    hub_z = boss_top + 1.1
    K.cyl("ANIM_Horn_Hub", 3.3, 2.2, (0, 0.6, hub_z), white, verts=24, bevel=0.4)
    arm_len = 13.0
    for k in range(4):
        ang = k * 90 + 45
        rad = math.radians(ang)
        ax, ay = math.sin(rad), math.cos(rad)
        K.box(f"ANIM_Horn_Arm_{k}", (3.6, arm_len, 1.5),
              (ax * arm_len * 0.5, 0.6 + ay * arm_len * 0.5, horn_z), white, bevel=0.55, rot=(0, 0, -ang))
        K.cyl(f"ANIM_Horn_Hole_{k}", 1.05, 0.3,
              (ax * arm_len * 0.78, 0.6 + ay * arm_len * 0.78, horn_z + 0.76),
              I.dark("Horn_Hole"), verts=14, bevel=0.0)
    K.cyl("ANIM_Horn_Screw", 1.15, 0.5, (0, 0.6, boss_top + 2.45), I.metal("Horn_Screw"), verts=18, bevel=0.1)
    K.box("ANIM_Horn_ScrewSlot", (1.6, 0.25, 0.12), (0, 0.6, boss_top + 2.72),
          I.dark("Screw_Slot"), bevel=0.0, rot=(0, 0, 25))
    # Front marking
    I.label("MG996R", body_w * 0.18, 0, -body_d / 2 - 0.06, z0 + body_h * 0.66,
            "#F0F0EA", rot=(90, 0, 0), extrude=0.04, name="Text_MG996R", bold=True)
    # 3-wire lead with grommet and 3-pin connector, kept inside bbox
    K.box("Servo_Grommet", (4.6, 1.0, 3.2), (6.2, body_d / 2 + 0.1, 5.6), I.black("Grommet"), bevel=0.25)
    I.wire("Servo_Lead_Brown", [(5.2, body_d / 2 + 0.4, 6.2), (11.0, 13.5, 4.6), (14.6, 18.0, 3.4)],
           0.55, "#6B4226")
    I.wire("Servo_Lead_Red", [(6.2, body_d / 2 + 0.4, 5.6), (12.0, 14.5, 3.8), (14.6, 20.2, 2.6)],
           0.55, "#D22B2B")
    I.wire("Servo_Lead_Orange", [(7.2, body_d / 2 + 0.4, 5.0), (13.0, 15.5, 3.0), (14.6, 22.4, 1.8)],
           0.55, "#F47A20")
    I.dupont("Servo_Connector", 16.0, 20.4, 0, n=3, color=I.BLACK, rot_z=90)
    _recenter()


# ───────────────────────────── TTP223 touch module ─────────────────────────────


def _ttp223(cfg):
    w, d, h = cfg["bbox"]
    _del(lambda n: True)
    t = 1.6
    K.box("PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat(I.PCB_BLUE), bevel=0.45)
    I.silk_border(w, d, t)
    # Small corner mounting holes
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.cyl(f"PCB_Hole_{sx}_{sy}", 0.75, 0.06, (sx * 8.6, sy * 6.6, t + 0.02),
                  I.dark("Hole_Dark"), verts=14, bevel=0.0)
    # 3-pin header (VCC/GND/OUT) along the top-right edge
    xs = [1.2, 3.7, 6.2]
    y = 6.1
    base_h, pin_h = 1.8, 3.4
    plastic, pm = I.black(), I.metal()
    for i, x in enumerate(xs):
        K.box(f"Header_Base_{i}", (2.46, 2.46, base_h), (x, y, t + base_h / 2), plastic, bevel=0.15)
        K.cyl(f"Header_Pin_{i}", 0.32, pin_h, (x, y, t + base_h + pin_h / 2), pm, verts=8, bevel=0.03)
    for i, pid in enumerate(["VCC", "GND", "OUT"]):
        I.label(pid, 0.75, xs[i], y - 2.0, t + 0.08, name=f"PinLabel_{i}", bold=True)
    # Gold touch pad doubles as the ANIM_Sense node
    K.box("ANIM_Sense_Pad", (9.6, 9.6, 0.35), (-2.6, -1.8, t + 0.2), I.gold("Touch_Copper"), bevel=0.3)
    K.box("Touch_Pad_Inner", (6.8, 6.8, 0.12), (-2.6, -1.8, t + 0.43),
          I.M("Touch_Ink", "#B8862B", metallic=0.7, roughness=0.4), bevel=0.2)
    # TTP223 SOT-23-6 controller clear of header and pad
    I.chip("TTP223", 3.4, 2.4, 1.2, 5.0, 0.2, t, label_text="TTP223", pins=6)
    # Markings on free PCB area bottom-right
    I.label("TTP223", 1.05, 4.8, -4.5, t + 0.08, name="Mark_TTP223", bold=True)
    I.label("TOUCH", 0.7, 4.8, -5.9, t + 0.08, "#DCE7F8", name="Mark_TOUCH")
    # Status LED
    I.led_node("ANIM_LED_Green", 7.3, -2.9, t, "Green", "#22C55E", r=0.75, h=0.8)
    _recenter()


def apply(cfg):
    pid = cfg["id"]
    if pid == "nrf24l01-module":
        _nrf24(cfg)
    elif pid == "lora-sx1278-module":
        _lora(cfg)
    elif pid == "esp32-cam":
        _esp32cam(cfg)
    elif pid == "esp32-s3-devkitc-1":
        _esp32s3(cfg)
    elif pid == "mg996r-servo":
        _mg996r(cfg)
    elif pid == "ttp223-touch":
        _ttp223(cfg)
