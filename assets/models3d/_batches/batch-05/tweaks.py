"""Per-model geometry fixes for batch-05 (applied after iot_kit.build)."""
import math

import bpy

import blender_kit as K
import iot_kit as I


def _cleanup_model_list():
    keep = []
    for o in K._MODEL_OBJECTS:
        try:
            if o.name in bpy.data.objects:
                keep.append(o)
        except Exception:
            pass
    K._MODEL_OBJECTS[:] = keep


def _del_prefix(*prefixes):
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        if any(o.name == p or o.name.startswith(p) for p in prefixes):
            if o in K._MODEL_OBJECTS:
                K._MODEL_OBJECTS.remove(o)
            bpy.data.objects.remove(o, do_unlink=True)
    _cleanup_model_list()


def _del_all():
    _del_prefix("")


def _sense_frame(name, cx, cy, outer, strip, z, height, color):
    """Four thin bars forming a glowing outline (joined into one ANIM_Sense node)."""
    mat = I.M("ANIM_Sense_Mat", color, roughness=0.45)
    half = outer / 2 - strip / 2
    parts = [
        K.box(f"{name}_t", (outer, strip, height), (cx, cy + half, z + height / 2), mat, bevel=0.06),
        K.box(f"{name}_b", (outer, strip, height), (cx, cy - half, z + height / 2), mat, bevel=0.06),
        K.box(f"{name}_l", (strip, outer - 2 * strip, height), (cx - half, cy, z + height / 2), mat, bevel=0.06),
        K.box(f"{name}_r", (strip, outer - 2 * strip, height), (cx + half, cy, z + height / 2), mat, bevel=0.06),
    ]
    K.join(name, parts)
    _cleanup_model_list()


def _shorten_header_pins(prefix, t, base_h, old_h, new_h):
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        if o.name.startswith(prefix):
            o.scale.z *= new_h / old_h
            o.location.z = (t + base_h + new_h / 2) * K.MM


def tweak_bme280(cfg):
    t = 1.6
    # The solid ANIM_Sense cube completely buried the metal lid + vent hole.
    _del_prefix("ANIM_Sense")
    _sense_frame("ANIM_Sense", 0, 0, 6.2, 0.34, t, 0.38, "#60A5FA")
    # Slightly shorter exposed pins keep overall height comfortably in tolerance.
    _shorten_header_pins("Header_Pin_", t, 2.2, 4.5, 3.6)


def tweak_rc522(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _del_prefix("PCB_Hole_", "PCB_Ring_", "Ant_", "Crystal", "MFRC522", "ANIM_Sense")
    # Mounting holes moved inside the coil so the innermost antenna turn no longer cuts them.
    hole_r, inset = 1.2, 6.5
    for sx in (-1, 1):
        for sy in (-1, 1):
            hx, hy = sx * (w / 2 - inset), sy * (d / 2 - inset)
            K.cyl(f"PCB_Hole_{sx}_{sy}", hole_r, 0.06, (hx, hy, t + 0.02), I.dark("Hole_Dark"), verts=16, bevel=0.0)
            K.ring(f"PCB_Ring_{sx}_{sy}", hole_r + 0.5, hole_r, 0.10, (hx, hy, t + 0.04), I.gold("Hole_Gold"), verts=18)
    # Four square gold antenna turns, clear of the corner holes and silk border.
    for k, off in enumerate((1.7, 2.6, 3.5, 4.4)):
        m = I.gold("RFID_Antenna")
        K.box(f"Ant_Top_{k}", (w - 2 * off, 0.35, 0.08), (0, d / 2 - off, t + 0.05), m, bevel=0.0)
        K.box(f"Ant_Bot_{k}", (w - 2 * off, 0.35, 0.08), (0, -d / 2 + off, t + 0.05), m, bevel=0.0)
        K.box(f"Ant_L_{k}", (0.35, d - 2 * off, 0.08), (-w / 2 + off, 0, t + 0.05), m, bevel=0.0)
        K.box(f"Ant_R_{k}", (0.35, d - 2 * off, 0.08), (w / 2 - off, 0, t + 0.05), m, bevel=0.0)
    # Rectangular SMD crystal instead of a coin-shaped disc.
    K.box("RFID_Crystal", (4.2, 2.4, 1.4), (-7.0, 5.0, t + 0.7), I.metal("Crystal_Metal"), bevel=0.5)
    # MFRC522 chip is now visible; the sense node is a thin frame around its footprint.
    I.chip("MFRC522", 6.0, 6.0, 1.3, 0, 1.5, t, pins=16)
    I.label("MFRC522", 0.95, 0, 1.5, t + 1.34, "#D0D0D0", extrude=0.03, name="MFRC522_Mark", bold=True)
    _sense_frame("ANIM_Sense", 0, 1.5, 6.9, 0.3, t, 0.35, "#F59E0B")
    # 8-pin header silkscreen labels.
    xs = I.header_xs(8, w, margin=4.0, spacing=2.4)
    for i, pid in enumerate(["SDA", "SCK", "MOSI", "MISO", "IRQ", "GND", "RST", "3V3"]):
        I.label(pid, 0.7, xs[i], d / 2 - 2.0 - 2.35, t + 0.08, name=f"PinLabel_{i}")
    # A few SMD passives for board realism.
    smd = I.M("SMD_Dark", "#2A2A2E", roughness=0.5)
    tan = I.M("SMD_Tan", "#C9A26B", roughness=0.6)
    K.box("SMD_R1", (1.8, 0.9, 0.45), (-7.0, -2.0, t + 0.22), smd, bevel=0.1)
    K.box("SMD_R2", (1.8, 0.9, 0.45), (-7.0, -4.0, t + 0.22), smd, bevel=0.1)
    K.box("SMD_C1", (1.4, 1.0, 0.5), (6.0, 5.0, t + 0.25), tan, bevel=0.1)
    K.box("SMD_C2", (1.4, 1.0, 0.5), (6.0, -2.5, t + 0.25), tan, bevel=0.1)
    _shorten_header_pins("Header_Pin_", t, 2.2, 4.5, 3.6)


def tweak_ds18b20(cfg):
    w, d, h = cfg["bbox"]
    _del_all()
    az = 3.2  # probe axis height (collar touches Z=0, pins top at 7.95)
    # Stainless probe: tube + rounded closed tip, spanning X = -23 .. +6.5
    K.cyl("DS18B20_Probe", 3.0, 27.46, (-7.23, 0, az), I.steel("Probe_Steel"), rot=(0, 90, 0), verts=32, bevel=0.25)
    K.sphere("DS18B20_Tip", 3.0, (-20.96, 0, az), I.steel("Probe_Steel"), scale=(0.68, 1, 1), segments=28, rings=14)
    # Black heat-shrink collar + short strain-relief sleeve
    K.cyl("DS18B20_Collar", 3.2, 3.0, (8.0, 0, az), I.black("Probe_Collar"), rot=(0, 90, 0), verts=28, bevel=0.3)
    K.cyl("DS18B20_Sleeve", 2.1, 2.6, (10.8, 0, az), I.black("Probe_Collar"), rot=(0, 90, 0), verts=20, bevel=0.25)
    # 3-wire cable fanning out to the Dupont pin positions (Y = +2.54, 0, -2.54)
    wires = [("R", "#D22B2B", 1.45, 2.54), ("B", "#1B1B1F", 0.0, 0.0), ("Y", "#F2C230", -1.45, -2.54)]
    for tag, col, y0, y1 in wires:
        pts = [
            (9.6, y0, az),
            (12.0, y0, 3.05),
            (15.5, y1 * 0.85, 2.75),
            (19.0, y1, 2.6),
            (20.7, y1, 2.6),
        ]
        I.wire(f"Probe_Wire_{tag}", pts, 0.45, col)
    # 3-pin Dupont connector at the +X end (20.4 .. 23.0), pins top at 7.95
    I.dupont("Probe_Connector", 21.7, 0, 0, n=3, color="#1A1B1F", rot_z=90)
    # Slim pulsing band on the probe (replaces the blue slab lying on top of the tube)
    K.ring("ANIM_Sense", 3.12, 2.86, 0.9, (4.2, 0, az), I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.45), rot=(0, 90, 0), verts=32)


def tweak_neo6m(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _del_prefix("ANIM_Sense", "GPS_Antenna", "NEO6M", "ANIM_LED_Red", "Text_GY")
    # Ceramic patch antenna (cream ceramic body + gold patch), pulled clear of the header
    K.box("GPS_Antenna", (13.0, 13.0, 4.2), (0, 1.5, t + 2.1), I.M("GPS_Ceramic", "#D7D2C2", roughness=0.55), bevel=0.6)
    K.box("GPS_Antenna_Top", (11.2, 11.2, 0.25), (0, 1.5, t + 4.32), I.gold("GPS_Patch"), bevel=0.3)
    K.box("GPS_Antenna_Pin", (1.1, 1.1, 0.22), (-4.0, -1.8, t + 4.4), I.gold("GPS_Pin"), bevel=0.08)
    # Sense node: thin glowing plate under the antenna, visible as a rim around its base
    I.sense_node("ANIM_Sense", 0, 1.5, t, (13.6, 13.6, 0.3), "#34D399")
    # NEO-6M chip moved off the antenna corner and clear of the mounting hole
    I.chip("NEO6M", 4.8, 4.8, 1.2, 4.4, -8.8, t, label_text="NEO-6M", pins=16)
    # Status LED clear of the corner hole and antenna
    I.led_node("ANIM_LED_Red", -6.5, 8.9, t, "Red", "#EF4444", r=0.6, h=0.6)
    I.label("GY-NEO6MV2", 1.05, -2.8, -10.1, t + 0.08, name="Mark_GY")


def tweak_mq2(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _del_prefix("MQ_", "LM393", "Trimpot", "ANIM_LED_Green", "Text_MQ-2")
    cx, cy = -3.8, -1.2
    # Black bakelite base + metal mesh can
    K.cyl("MQ_Base", 7.0, 1.6, (cx, cy, t + 0.8), I.black("MQ_Base"), verts=36, bevel=0.3)
    K.ring("ANIM_Sense", 7.3, 7.02, 0.25, (cx, cy, t + 0.125), I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.45), verts=36)
    K.cyl("MQ_Can", 6.7, 9.2, (cx, cy, t + 1.6 + 4.6), I.steel("MQ_Mesh"), verts=36, bevel=0.3)
    for k in range(5):
        K.ring(f"MQ_Band_{k}", 6.84, 6.56, 0.32, (cx, cy, 4.4 + k * 1.85), I.metal("MQ_Band"), verts=36)
    # Vertical mesh wires over the can so it reads as a woven metal-mesh cylinder
    rib_m = I.M("MQ_Rib", "#7A8088", metallic=0.85, roughness=0.4)
    for k in range(16):
        ang = 2 * math.pi * k / 16
        K.box(
            f"MQ_Rib_{k}",
            (0.28, 0.28, 8.6),
            (cx + 6.74 * math.cos(ang), cy + 6.74 * math.sin(ang), 7.8),
            rib_m,
            bevel=0.0,
            rot=(0, 0, math.degrees(ang)),
        )
    K.cyl("MQ_Top", 6.35, 0.5, (cx, cy, 12.62), I.dark("MQ_Dark"), verts=32, bevel=0.15)
    K.ring("MQ_TopRim", 6.9, 6.1, 0.4, (cx, cy, 12.42), I.metal("MQ_Rim"), verts=36)
    # LM393 comparator and trimpot relocated clear of corner holes / can / labels
    I.chip("LM393", 4.2, 3.0, 1.3, 8.2, -5.0, t, label_text="LM393", pins=8)
    I.trim_pot("Trimpot", 11.0, 1.6, t, size=4.2)
    I.led_node("ANIM_LED_Green", 8.8, -8.8, t, "Green", "#22C55E", r=0.65, h=0.65)
    I.label("MQ-2", 1.2, 0.4, -9.35, t + 0.08, name="Mark_MQ2", bold=True)
    # Small SMD passives between can and comparator/trimpot
    K.box("MQ_R1", (1.8, 0.9, 0.45), (8.2, -1.8, t + 0.22), I.M("MQ_SMD", "#2A2A2E", roughness=0.5), bevel=0.1)
    K.box("MQ_C1", (1.4, 1.0, 0.5), (5.5, 2.0, t + 0.25), I.M("MQ_SMD_Tan", "#C9A26B", roughness=0.6), bevel=0.1)


def tweak_mega(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _del_prefix("USB_B", "Barrel_Jack", "ATmega2560", "ATmega16U2", "Header_", "ANIM_LED_", "Crystal")
    # USB-B shell flush with left board edge, with dark socket opening on -X face
    K.box("USB_B", (13.95, 12.0, 10.5), (-43.475, 10.0, t + 5.25), I.metal("USB_B"), bevel=0.5)
    K.box("USB_B_Opening", (0.2, 8.2, 4.6), (-50.4, 10.0, t + 5.25), I.dark("USB_Dark"), bevel=0.1)
    # Barrel jack flush with left edge, hollow ring + centre pin on -X face
    K.box("Barrel_Jack", (10.8, 11.0, 9.5), (-44.9, -12.0, t + 4.75), I.black("Barrel_Black"), bevel=0.6)
    K.ring("Barrel_Socket", 2.7, 1.5, 0.3, (-50.35, -12.0, t + 4.75), I.dark("Barrel_Dark"), rot=(0, 90, 0), verts=24)
    K.cyl("Barrel_Pin", 0.75, 0.3, (-50.3, -12.0, t + 4.75), I.metal("Barrel_Pin"), rot=(0, 90, 0), verts=12, bevel=0.0)
    # ATmega16U2 + crystal
    I.chip("ATmega16U2", 5.5, 4.6, 1.3, -31.0, -1.0, t, label_text="16U2", pins=16)
    K.box("Crystal", (5.0, 2.2, 1.8), (-22.5, 3.0, t + 0.9), I.metal("Crystal"), bevel=0.4)
    # Big 40-pin DIP ATmega2560 in a socket
    K.box("MEGA_Socket", (51.5, 16.0, 2.4), (8.0, -1.0, t + 1.2), I.black("Socket_Black"), bevel=0.4)
    K.box("ATmega2560", (48.5, 13.6, 3.8), (8.0, -1.0, t + 2.4 + 1.9), I.M("Chip_DIP", "#22242A", roughness=0.45), bevel=0.5)
    K.cyl("DIP_Notch", 1.1, 0.14, (-15.6, -1.0, 7.82), I.dark("DIP_Dark"), verts=20, bevel=0.0)
    K.cyl("DIP_Pin1Dot", 0.4, 0.1, (-14.0, 4.2, 7.84), I.gold("DIP_Pin1"), verts=12, bevel=0.0)
    for side in (-1, 1):
        for i in range(20):
            px = 8.0 - 24.13 + i * 2.54
            py = -1.0 + side * 7.5
            K.box(f"DIP_Pin_{side}_{i}", (0.55, 1.4, 0.4), (px, py, t + 2.4 + 0.2), I.metal("Chip_Pin"), bevel=0.0)
    I.label("ATMEGA2560", 2.2, 8.0, -1.0, 7.84, "#C9CCD0", extrude=0.04, name="MEGA_DIP_Mark", bold=True)
    # Long 34-pin headers at proper 2.54 mm pitch, single plastic strip per side, top at 15.0 mm
    xs = [-41.91 + i * 2.54 for i in range(34)]
    for side in (-1, 1):
        y = side * (d / 2 - 2.0)
        K.box(f"Header_Strip_{side}", (86.4, 2.5, 2.4), (0, y, t + 1.2), I.black(), bevel=0.25)
        for i, x in enumerate(xs):
            K.cyl(f"Header_{side}_Pin_{i}", 0.32, 11.0, (x, y, t + 2.4 + 5.5), I.metal(), verts=8, bevel=0.0)
    # Four status LEDs with silk labels
    for cname, col, x, tag in [
        ("Green", "#22C55E", -35.0, "ON"),
        ("Yellow", "#F2C230", -30.5, "L"),
        ("Red", "#EF4444", -26.0, "TX"),
        ("Blue", "#3B82F6", -21.5, "RX"),
    ]:
        I.led_node(f"ANIM_LED_{cname}", x, -19.8, t, cname, col, r=0.7, h=0.7)
        I.label(tag, 0.65, x, -21.5, t + 0.08, name=f"LED_Label_{cname}")
    # A couple of electrolytic caps and SMD parts for board detail
    cap_m = I.M("Cap_Can", "#2A2A2E", metallic=0.6, roughness=0.35)
    K.cyl("Mega_Cap1", 1.9, 3.8, (-23.5, 7.5, t + 1.9), cap_m, verts=20, bevel=0.25)
    K.cyl("Mega_Cap2", 1.7, 3.2, (-24.0, -8.0, t + 1.6), cap_m, verts=20, bevel=0.25)
    smd = I.M("Mega_SMD", "#2A2A2E", roughness=0.5)
    K.box("Mega_R1", (1.8, 0.9, 0.45), (-20.0, -9.0, t + 0.22), smd, bevel=0.1)
    K.box("Mega_R2", (1.8, 0.9, 0.45), (-19.5, 8.5, t + 0.22), smd, bevel=0.1)


def apply(cfg):
    pid = cfg.get("id")
    fn = {
        "bme280-environmental": tweak_bme280,
        "rc522-rfid": tweak_rc522,
        "ds18b20-temperature": tweak_ds18b20,
        "neo-6m-gps": tweak_neo6m,
        "mq-2-gas": tweak_mq2,
        "arduino-mega-2560": tweak_mega,
    }.get(pid)
    if fn is not None:
        fn(cfg)
