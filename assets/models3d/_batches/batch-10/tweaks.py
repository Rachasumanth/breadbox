"""Per-batch geometry fixes for batch-10 (applied after iot_kit.build, before finalize)."""
import math

import bpy

import blender_kit as K
import iot_kit as I

MM = K.MM


# ───────────────────────────── helpers ─────────────────────────────


def _del(name):
    o = bpy.data.objects.get(name)
    if o is not None:
        if o in K._MODEL_OBJECTS:
            K._MODEL_OBJECTS.remove(o)
        bpy.data.objects.remove(o, do_unlink=True)


def _del_prefix(prefix):
    for o in list(bpy.data.objects):
        if o.name.startswith(prefix):
            if o in K._MODEL_OBJECTS:
                K._MODEL_OBJECTS.remove(o)
            bpy.data.objects.remove(o, do_unlink=True)


def _move(name, x=None, y=None, z=None):
    o = bpy.data.objects.get(name)
    if o is None:
        return
    if x is not None:
        o.location.x = x * MM
    if y is not None:
        o.location.y = y * MM
    if z is not None:
        o.location.z = z * MM


def _wire(name, pts, radius=0.55, color="#D22B2B"):
    """Polyline wire with correct cylinder orientation (kit wire() has an Euler-axis bug)."""
    m = I.M(f"Wire_{color}", color, roughness=0.55)
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        dx, dy, dz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        length = math.sqrt(dx * dx + dy * dy + dz * dz)
        if length < 0.01:
            continue
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
        rx = math.degrees(math.acos(max(-1.0, min(1.0, dz / length))))
        rz = math.degrees(math.atan2(dx, -dy))
        K.cyl(f"{name}_{i}", radius, length, mid, m, rot=(0, rx, rz), verts=10, bevel=0.05)


def _normalize():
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


# ───────────────────────────── per-model tweaks ─────────────────────────────


def _fix_l9110s(cfg):
    t = 1.6
    # board label was buried under the front header
    _del("Text_L9110S")
    I.label("L9110S", 1.35, 0, 3.85, t + 0.08, "#F5F5F0", extrude=0.04, name="Text_L9110S")
    I.label("2-CH MOTOR DRIVER", 0.8, 0, -3.85, t + 0.08, "#F5F5F0", extrude=0.03, name="Text_L9110S_Sub")
    # chip marks said L9110 instead of L9110S
    for i, x in enumerate((-cfg["bbox"][0] * 0.20, cfg["bbox"][0] * 0.20)):
        _del(f"L9110_{i}_Mark")
        I.label("L9110S", 1.0, x, 0, t + 1.5 + 0.04, "#C9CCD0", extrude=0.03, name=f"L9110_{i}_Mark")
    # power LED overlapped the corner mounting-hole ring
    _del("ANIM_LED_Green")
    I.led_node("ANIM_LED_Green", 11.4, 0.0, t, "Green", "#22C55E", r=0.6, h=0.6)


def _fix_a4988(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # trimpot collided with the bottom-right header pin
    _del_prefix("Trim")
    I.trim_pot("Trim", 6.9, 0.0, t, color=I.BLUE_TERM, size=3.6)
    # LED sat on the corner hole ring / header
    _del("ANIM_LED_Red")
    I.led_node("ANIM_LED_Red", -7.3, 0.0, t, "Red", "#EF4444", r=0.5, h=0.5)
    # heatsink floated 0.5 mm above chip; rebuild with proper fins seated on chip top (z=2.9)
    _del_prefix("Heatsink_")
    _del("A4988_Mark")  # fully hidden under heatsink
    steel = I.steel("Heatsink")
    K.box("Heatsink_Base", (6.0, 6.0, 1.0), (0, 0, 3.4), steel, bevel=0.2)
    for k in range(7):
        K.box(f"Heatsink_Fin_{k}", (0.42, 5.6, 3.6), (-2.4 + k * 0.8, 0, 5.7), steel, bevel=0.1)
    # board label was under the bottom header
    _move("Text_A4988", x=0, y=3.75)
    I.label("STEPSTICK", 0.75, 0, -3.75, t + 0.08, "#F5F5F0", extrude=0.03, name="Text_StepStick")


def _fix_nema17(cfg):
    w, d, h = cfg["bbox"]
    # buried connector -> real 4-pin JST on the right side face near the rear, with pigtail wires
    _del_prefix("NEMA_Connector")
    housing = I.white("JST_White")
    K.box("NEMA17_Connector", (2.0, 8.4, 5.0), (21.45, 6.0, 8.0), housing, bevel=0.35)
    for i in range(4):
        y = 3.9 + i * 1.4
        K.box(f"NEMA17_Connector_Hole_{i}", (0.14, 1.05, 1.15), (22.47, y, 8.0), I.dark("Connector_Dark"), bevel=0.0)
        K.box(f"NEMA17_Connector_Pin_{i}", (0.16, 0.5, 0.55), (22.52, y, 8.0), I.metal(), bevel=0.0)
    wire_cols = ["#D22B2B", "#2563EB", "#22A65A", "#1B1B1F"]
    for i, col in enumerate(wire_cols):
        y0 = 3.9 + i * 1.4
        pts = [
            (21.6, y0, 5.55),
            (21.9, y0, 4.2),
            (22.1, y0 + 0.2, 2.4),
            (22.05, y0 + 0.45, 1.0),
            (21.7, y0 + 0.8, 0.55),
        ]
        _wire(f"NEMA17_Wire_{i}", pts, radius=0.42, color=col)
    # body end-cap seams
    seam = I.M("NEMA_Seam", "#0C0D0F", roughness=0.5)
    for k, z in enumerate((5.2, 30.2)):
        K.box(f"NEMA17_Seam_{k}", (41.26, 41.26, 0.5), (0, 0, z), seam, bevel=0.1)
    # rating label on the front face
    K.box("NEMA17_Label", (13.5, 0.35, 5.4), (-4.0, -20.72, 15.0),
          I.M("Label_White", "#ECECE6", roughness=0.6), bevel=0.25)
    ink = I.M("Ink_Dark", "#17191D", roughness=0.6)
    K.text("NEMA17_Label_Text", "NEMA 17", 2.0, (-4.0, -20.93, 15.75), ink, rot=(90, 0, 0), extrude=0.03, bold=True)
    K.text("NEMA17_Label_Sub", "1.8\u00b0 1.5A", 1.0, (-4.0, -20.93, 13.35), ink, rot=(90, 0, 0), extrude=0.03)
    # D-flat / keyway strip so shaft rotation is visible when ANIM_Spin_Z animates
    K.box("ANIM_Spin_Z_Shaft_Flat", (1.7, 0.32, 10.5), (0, -2.48, 44.8),
          I.M("NEMA_Shaft_Flat", "#60666C", metallic=0.8, roughness=0.35), bevel=0.1)


def _fix_solenoid(cfg):
    w, d, h = cfg["bbox"]
    # iot_kit.build() already centred the model; work out its offset from the barrel.
    barrel = bpy.data.objects.get("Solenoid_Barrel")
    mn, mx = K._scene_bbox([barrel])
    off = (
        (mn.x + mx.x) * 0.5 / MM - (-w * 0.12),
        (mn.y + mx.y) * 0.5 / MM - 0.0,
        (mn.z + mx.z) * 0.5 / MM - (h * 0.55),
    )

    def P(x, y, z):
        return (x + off[0], y + off[1], z + off[2])

    cz = h * 0.55
    # kit wire() produced mis-oriented segments that blew out the bbox
    _del_prefix("Solenoid_Wire_R")
    _del_prefix("Solenoid_Wire_B")
    # flat latch bar -> cylindrical plunger with collar and slot
    _del("ANIM_Armature_Latch")
    latch_m = I.metal("Solenoid_Latch")
    K.cyl("ANIM_Armature_Latch", 2.1, 14.5, P(19.25, 0, cz), latch_m, rot=(0, 90, 0), verts=24, bevel=0.35)
    K.cyl("ANIM_Armature_Collar", 2.85, 1.8, P(12.9, 0, cz), I.steel("Solenoid_Collar"), rot=(0, 90, 0), verts=24, bevel=0.3)
    K.box("ANIM_Armature_Notch", (3.2, 0.5, 0.9), P(21.2, -2.05, cz),
          I.M("Solenoid_Notch", "#5A6068", metallic=0.8, roughness=0.4), bevel=0.1)
    # steel rear cap, front flange, wire grommet
    K.cyl("Solenoid_RearCap", 9.4, 2.6, P(-19.6, 0, cz), I.steel("Solenoid_Rear"), rot=(0, 90, 0), verts=28, bevel=0.4)
    K.cyl("Solenoid_FrontFlange", 7.4, 1.6, P(8.8, 0, cz), I.steel("Solenoid_Flange"), rot=(0, 90, 0), verts=28, bevel=0.3)
    K.cyl("Solenoid_Grommet", 2.0, 1.6, P(-21.3, 0, cz), I.black("Rubber_Black"), rot=(0, 90, 0), verts=20, bevel=0.3)
    # larger mount plate
    _del("Solenoid_Mount")
    K.box("Solenoid_Mount", (18.0, 18.0, 3.0), P(-9.0, 0, 1.5), I.steel("Solenoid_Mount"), bevel=0.5)
    # red/black lead wires with correct orientation, resting along the base
    red_pts = [
        P(-22.2, 0.9, cz),
        P(-22.7, 1.5, 10.0),
        P(-23.1, 2.3, 6.8),
        P(-23.4, 3.1, 3.8),
        P(-22.9, 3.8, 1.9),
        P(-21.2, 4.5, 0.95),
        P(-19.2, 5.0, 0.55),
    ]
    blk_pts = [
        P(-22.2, -0.9, cz),
        P(-22.8, -1.6, 10.0),
        P(-23.2, -2.5, 6.8),
        P(-23.5, -3.4, 3.8),
        P(-22.8, -4.3, 1.9),
        P(-21.0, -4.9, 0.95),
        P(-18.8, -5.4, 0.55),
    ]
    _wire("Solenoid_Wire_R", red_pts, radius=0.55, color="#D22B2B")
    _wire("Solenoid_Wire_B", blk_pts, radius=0.55, color="#1B1B1F")


def _fix_pca9685(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # single-pin row -> real 3-row (GND/VCC/PWM) 16-column servo header
    _del_prefix("PWM_Base_")
    _del_prefix("PWM_Pin_")
    rows = [(4.6, "PWM"), (7.14, "VCC"), (9.68, "GND")]
    for r, (y, _) in enumerate(rows):
        K.box(f"PWM_RowBase_{r}", (38.8, 2.35, 2.1), (0, y, t + 1.05), I.black(), bevel=0.18)
    for r, (y, _) in enumerate(rows):
        for c in range(16):
            x = -18.0 + c * 2.4
            K.box(f"PWM_Pin_{r}_{c}", (0.62, 0.62, 5.6), (x, y, t + 2.1 + 2.8), I.metal(), bevel=0.0)
    # row labels on the left edge
    for y, txt in rows:
        I.label(txt, 0.85, -22.4, y, t + 0.08, "#F5F5F0", extrude=0.03, name=f"Text_PWM_{txt}")
    # 6-pin input header labels
    xs = I.header_xs(6, w * 0.35, margin=2.0, spacing=2.4)
    for i, pid in enumerate(["GND", "OE", "SCL", "SDA", "VCC", "V+"]):
        I.label(pid, 0.8, xs[i], -8.35, t + 0.08, "#F5F5F0", extrude=0.03, name=f"Text_In_{i}")
    # board title was buried under the 6-pin header; shorter title keeps the GLB under 700 KB
    _del("Text_PCA9685 16")
    I.label("16-CH PWM", 1.4, 8.5, -5.3, t + 0.08, "#F5F5F0", extrude=0.04, name="Text_PCA9685_Title")
    # LED overlapped the top-right mounting-hole ring
    _del("ANIM_LED_Green")
    I.led_node("ANIM_LED_Green", 10.0, -10.0, t, "Green", "#22C55E", r=0.55, h=0.6)
    # small decoupling caps beside the chip
    cap_m = I.M("MLCC_Tan", "#C9A66B", roughness=0.5)
    K.box("MLCC_0", (2.0, 1.2, 0.8), (-8.0, 1.3, t + 0.4), cap_m, bevel=0.15)
    K.box("MLCC_1", (2.0, 1.2, 0.8), (-8.0, -1.3, t + 0.4), cap_m, bevel=0.15)


def _fix_tm1637(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # rebuild bezel / screen / digits: the dark ANIM_Screen plane used to cover the static digits,
    # and the bezel hid the pin labels and overlapped the header bases.
    _del("Display_Bezel")
    _del_prefix("Seg_")
    _del_prefix("Colon_")
    _del("ANIM_Screen")
    K.box("Display_Bezel", (21.6, 6.8, 2.8), (0, 0.45, t + 1.4),
          I.M("Bezel_Dark2", "#1F2226", roughness=0.5), bevel=0.45)
    # screen plane sits on the bezel top (4.42); static segments sit just above it (4.45..4.65)
    I.screen_plane("ANIM_Screen", 20.4, 5.6, 0, 0.45, 4.42, color="#140405")
    seg_mat = I.M("Seg_Red_Glow", "#FF2A1F", roughness=0.25, emission="#FF2A1F", emission_strength=1.5, coat=0.2)
    digit_map = {
        "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc",
    }
    seg_defs = {
        "a": (0.0, 2.55, 2.2, 0.5),
        "g": (0.0, 0.0, 2.2, 0.5),
        "d": (0.0, -2.55, 2.2, 0.5),
        "f": (-1.45, 1.28, 0.5, 1.95),
        "b": (1.45, 1.28, 0.5, 1.95),
        "e": (-1.45, -1.28, 0.5, 1.95),
        "c": (1.45, -1.28, 0.5, 1.95),
    }
    scale = 0.80
    yc = 0.45
    zc = 4.55
    chars = ["1", "2", ":", "3", "4"]
    centers = [-7.4, -2.65, 0.0, 2.65, 7.4]
    for i, (ch, cx) in enumerate(zip(chars, centers)):
        if ch == ":":
            for yy in (yc + 1.05, yc - 1.05):
                K.box(f"ANIM_Screen_Colon_{i}_{yy}", (0.6, 0.6, 0.2), (cx, yy, zc), seg_mat, bevel=0.08)
            continue
        for seg in digit_map[ch]:
            dx, dy, sw, sh = seg_defs[seg]
            K.box(
                f"ANIM_Screen_Seg_{i}_{seg}",
                (sw * scale, sh * scale, 0.2),
                (cx + dx * scale, yc + dy * scale, zc),
                seg_mat,
                bevel=0.07,
            )
    # move hidden pin labels into the clear front silkscreen strip
    for i in range(4):
        _move(f"PinLabel_{i}", y=-3.55)
    _move("Text_TM1637", x=0, y=-5.6)


def apply(cfg):
    pid = cfg["id"]
    if pid == "l9110s-motor-driver":
        _fix_l9110s(cfg)
    elif pid == "a4988-stepper-driver":
        _fix_a4988(cfg)
    elif pid == "nema17-stepper":
        _fix_nema17(cfg)
    elif pid == "solenoid-lock-12v":
        _fix_solenoid(cfg)
    elif pid == "pca9685-servo-driver":
        _fix_pca9685(cfg)
    elif pid == "tm1637-7seg-display":
        _fix_tm1637(cfg)
    _normalize()
