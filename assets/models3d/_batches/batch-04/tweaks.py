"""Local per-model fixes for batch-04 (applied after iot_kit.build, before finalize)."""
import bpy
import blender_kit as K
import iot_kit as I


def _remove(name):
    obj = bpy.data.objects.get(name)
    if obj is None:
        return
    if obj in K._MODEL_OBJECTS:
        K._MODEL_OBJECTS.remove(obj)
    bpy.data.objects.remove(obj, do_unlink=True)


def _remove_prefix(prefix):
    for obj in list(bpy.data.objects):
        if obj.name.startswith(prefix):
            if obj in K._MODEL_OBJECTS:
                K._MODEL_OBJECTS.remove(obj)
            bpy.data.objects.remove(obj, do_unlink=True)


def _board_center():
    pcb = bpy.data.objects.get("PCB")
    if pcb is None:
        return 0.0, 0.0
    return pcb.location.x / K.MM, pcb.location.y / K.MM


def apply(cfg):
    pid = cfg["id"]
    if pid == "caster-wheel":
        _apply_caster(cfg)
    elif pid == "esp8266-nodemcu-v3":
        _apply_nodemcu(cfg)
    elif pid == "mpu6050-imu":
        _apply_gy521(cfg)
    elif pid == "hc-sr501-pir":
        _apply_pir(cfg)
    elif pid == "raspberry-pi-5":
        _apply_pi5(cfg)
    elif pid == "bmp280-barometer":
        _apply_bmp280(cfg)


# ───────────────────────────── caster ─────────────────────────────

def _apply_caster(cfg):
    _remove_prefix("Caster_")
    # 30 x 30 x 20 mounting plate + stem + socket + 15.6 mm ball
    plate = K.box("Caster_Plate", (30.0, 30.0, 2.6), (0, 0, 18.7), I.metal("Caster_Metal"), bevel=0.7)
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.hole(plate, sx * 11.5, sy * 11.5, 1.8, z_center=18.7, depth=5.0, verts=20)
    K.box("Caster_Plate_Rib_X", (22.0, 1.2, 0.5), (0, 0, 17.2), I.steel("Caster_Collar"), bevel=0.15)
    K.box("Caster_Plate_Rib_Y", (1.2, 22.0, 0.5), (0, 0, 17.2), I.steel("Caster_Collar"), bevel=0.15)
    K.cyl("Caster_Boss", 5.2, 3.2, (0, 0, 16.0), I.steel("Caster_Collar"), verts=28, bevel=0.4)
    K.cyl("Caster_Stem", 3.4, 4.4, (0, 0, 14.0), I.metal("Caster_Metal"), verts=24, bevel=0.3)
    K.ring("Caster_Socket", 7.7, 6.0, 2.4, (0, 0, 12.0), I.steel("Caster_Collar"), verts=32)
    K.sphere("Caster_Ball", 7.8, (0, 0, 7.8), I.M("Caster_Ball", "#2A2D33", roughness=0.3, coat=0.4),
             segments=28, rings=16)


# ───────────────────────────── NodeMCU ─────────────────────────────

def _apply_nodemcu(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    x0, y0 = _board_center()
    # FLASH / RST silkscreen labels under the two tactile buttons
    I.label("FLASH", 0.85, x0 - w * 0.34, y0 - 9.65, t + 0.08, name="Label_FLASH")
    I.label("RST", 0.85, x0 - w * 0.22, y0 - 9.65, t + 0.08, name="Label_RST")


# ───────────────────────────── GY-521 ─────────────────────────────

def _apply_gy521(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    x0, y0 = _board_center()
    # remove the axis cross that was z-fighting on top of the MPU6050 chip,
    # the LED sitting on the mounting-hole ring, and the clipped GY-521 label
    _remove("GY521_Axis")
    _remove("GY521_Axis2")
    _remove("ANIM_LED_Green")
    _remove("Text_GY-521")
    # axis cross on free PCB area beside the chip
    cx, cy = x0 + 3.2, y0 - 5.3
    K.box("GY521_Axis", (2.4, 0.18, 0.08), (cx, cy, t + 0.05), I.silk(), bevel=0.0)
    K.box("GY521_Axis2", (0.18, 2.4, 0.08), (cx, cy, t + 0.05), I.silk(), bevel=0.0)
    K.box("GY521_AxisArrowX", (0.6, 0.55, 0.08), (cx + 1.45, cy, t + 0.05), I.silk(), bevel=0.0, rot=(0, 0, 45))
    K.box("GY521_AxisArrowY", (0.55, 0.6, 0.08), (cx, cy + 1.45, t + 0.05), I.silk(), bevel=0.0, rot=(0, 0, 45))
    # readable GY-521 marking between the two lower mounting holes
    I.label("GY-521", 1.45, x0 - 1.8, y0 - 6.05, t + 0.08, name="Label_GY521", bold=True)
    # LED clear of the bottom-right hole ring
    I.led_node("ANIM_LED_Green", x0 + 6.4, y0 - 1.2, t, "Green", "#22C55E", r=0.65, h=0.65)


# ───────────────────────────── HC-SR501 PIR ─────────────────────────────

def _apply_pir(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    x0, y0 = _board_center()
    for pref in ("PIR_", "BISS0001", "Trimpot_", "Header_", "Text_", "PinLabel_", "ANIM_LED_Green"):
        _remove_prefix(pref)

    # Opaque, tall Fresnel dome reaching the 26 mm target height
    dome_mat = I.M("ANIM_Sense_Dome", "#F2F2EA", roughness=0.35)
    bsdf = dome_mat.node_tree.nodes.get("Principled BSDF") if dome_mat.use_nodes else None
    if bsdf is not None:
        bsdf.inputs["Alpha"].default_value = 1.0
    K.cyl("PIR_Dome_Base", 8.3, 1.4, (x0, y0 - 1.0, t + 0.7), I.white("PIR_White"), verts=36, bevel=0.2)
    K.sphere("ANIM_Sense_Dome", 8.0, (x0, y0 - 1.0, 13.8), dome_mat, scale=(1, 1, 1.525), segments=32, rings=18)
    for k, z in enumerate((6.5, 10.0, 13.5, 17.0, 20.5, 23.5)):
        frac = (z - 13.8) / 12.2
        r = 8.0 * max(0.0, 1.0 - frac * frac) ** 0.5
        K.ring(f"PIR_Rib_{k}", r + 0.16, r - 0.12, 0.22, (x0, y0 - 1.0, z), I.white("PIR_Rib"), verts=32)

    # BISS0001 IC at front-left, clear of the dome footprint
    I.chip("BISS0001", 5.0, 3.6, 1.4, x0 - 9.5, y0 - 7.5, t, pins=16)
    I.label("BISS0001", 0.8, x0 - 9.5, y0 - 7.5, t + 1.44, "#C9CCD0", extrude=0.03, name="Label_BISS0001")

    # two trimpots on the right, clear of mounting holes and dome
    I.trim_pot("Trimpot_A", x0 + 11.5, y0 - 4.6, t, size=4.4)
    I.trim_pot("Trimpot_B", x0 + 11.5, y0 + 0.4, t, size=4.4)

    # realistic 3-pin header at the back edge (short pins)
    xs = I.header_xs(3, w, margin=4.5)
    I.header("Header", [x0 + x for x in xs], y0 + d / 2 - 1.8, t, pin_h=5.5, base_h=2.2, base_size=2.5, pin_r=0.32)
    for i, pid in enumerate(["VCC", "OUT", "GND"]):
        I.label(pid, 0.68, x0 + xs[i], y0 + d / 2 - 3.85, t + 0.08, name=f"PinLabel_{i}")

    I.label("HC-SR501", 1.55, x0 + 0.2, y0 - 10.1, t + 0.08, name="Label_HCSR501", bold=True)
    I.led_node("ANIM_LED_Green", x0 - 12.5, y0 - 3.5, t, "Green", "#22C55E", r=0.75, h=0.75)


# ───────────────────────────── Raspberry Pi 5 ─────────────────────────────

def _apply_pi5(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    x0, y0 = _board_center()
    # Replace 40 individual beveled header bases + pins with two continuous
    # strips and low-poly pins (more realistic, much lighter GLB).
    _remove_prefix("GPIO_")
    xs = I.header_xs(20, w, margin=8.0, spacing=2.54)
    pin_h = max(6.0, h - t - 2.0)
    for r in range(2):
        ry = y0 + d / 2 - 2.6 - r * 2.54
        K.box(f"GPIO_Strip_{r}", (50.8, 2.5, 2.2), (x0, ry, t + 1.1), I.black(), bevel=0.18)
        for i, x in enumerate(xs):
            K.cyl(f"GPIO_Pin_{r}_{i}", 0.32, pin_h, (x0 + x, ry, t + 2.2 + pin_h / 2),
                  I.metal(), verts=8, bevel=0.0)

    # readable BCM2712 marking on the PCB beside the heatsink
    I.label("BCM2712", 1.6, x0 - 18.5, y0 + 1.0, t + 0.08, name="Label_BCM2712", bold=True)
    # Wi-Fi shield marking
    I.label("Wi-Fi", 1.0, x0 + w * 0.24, y0 + d * 0.24, t + 2.24, "#20242A", name="Label_WiFi")

    # move USB-C connector onto the front board edge
    _remove("USB_C")
    K.box("USB_C", (w * 0.10, d * 0.10, 3.4), (x0 + w * 0.36, y0 - d / 2 + 2.1, t + 1.7),
          I.metal("USB_Shell"), bevel=0.3)


# ───────────────────────────── BMP280 ─────────────────────────────

def _apply_bmp280(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    x0, y0 = _board_center()
    # the blue ANIM_Sense box was completely covering the metal sensor lid:
    # remove it, bind ANIM_Sense to the metal lid itself
    _remove("ANIM_Sense")
    lid = bpy.data.objects.get("Sensor_Can")
    if lid is not None:
        lid.name = "ANIM_Sense"
    # LED was sitting on the bottom-right mounting-hole ring
    _remove("ANIM_LED_Green")
    I.led_node("ANIM_LED_Green", x0 + 5.8, y0 - 2.0, t, "Green", "#22C55E", r=0.6, h=0.6)
    # shorten 4-pin header pins so overall height matches 6 mm target
    _remove_prefix("Header_Pin_")
    xs = I.header_xs(4, w, margin=3.2)
    y = y0 + d / 2 - 1.7
    for i, x in enumerate(xs):
        K.cyl(f"Header_Pin_{i}", 0.32, 2.2, (x0 + x, y, t + 2.2 + 1.1), I.metal(), verts=8, bevel=0.03)
