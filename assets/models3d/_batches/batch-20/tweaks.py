"""Batch-local model tweaks (owned by this batch's sub-agent).

`apply(cfg)` runs after iot_kit.build(cfg) — rename/replace/adjust objects for
specific model ids. `build_custom(cfg)` supplies full geometry when a model's
archetype is "custom". Keep everything inside `assets/models3d/_batches/batch-20/`.
"""
import math

import bpy

import blender_kit as K
import iot_kit as I


def _model_objs():
    return list(bpy.data.collections[K.MODEL_COLLECTION].objects)


def _delete_prefixes(prefixes):
    for o in _model_objs():
        if any(o.name == p or o.name.startswith(p) for p in prefixes):
            bpy.data.objects.remove(o, do_unlink=True)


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


def _fix_cn3065(cfg):
    w, d, h = cfg["bbox"]
    t = 1.2
    # Oversized black inductor slab hid the marking and dominated the board.
    _delete_prefixes(["Mini_Inductor", "ANIM_Sense", "Text_CN3065"])
    K.box("Mini_Inductor", (9.0, 8.0, 6.0), (-5.5, 0.0, t + 3.0), I.M("Mini_Ind", "#14161C", roughness=0.55), bevel=0.5)
    K.text("Mark_CN3065", "CN3065", 2.0, (8.5, -4.6, t + 0.28),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.04, bold=True)
    K.text("Label_Solar", "SOLAR IN", 0.85, (-15.0, 8.4, t + 0.28),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
    K.text("Label_Bat", "BAT OUT", 0.85, (15.5, -8.4, t + 0.28),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
    K.box("ANIM_Sense", (11.0, 0.6, 0.2), (6.0, -11.9, t + 0.32),
          I.M("ANIM_Sense_Mat", "#38BDF8", roughness=0.45), bevel=0.15)


def _fix_lipo(cfg):
    w, d, h = cfg["bbox"]
    # Pouch was 53.0 mm deep vs 56.4 target: stretch pouch/label in Y.
    pouch = _find("LiPo_Pouch")
    lbl = _find("LiPo_Label")
    if pouch is not None:
        pouch.scale.y *= d / 53.02
    if lbl is not None:
        lbl.scale.y *= d / 53.02
    # Wrong capacity text (2000mAh) and oversized sense slab covering the label.
    _delete_prefixes(["Text_2000mAh", "ANIM_Sense"])
    K.text("Mark_2500mAh", "2500mAh", 1.5, (-w * 0.06, -3.5, h * 0.84 + 0.18),
           I.M("Ink_#DCE7F8", "#DCE7F8", roughness=0.6), extrude=0.04)
    K.box("ANIM_Sense", (5.5, 9.0, 0.25), (w * 0.36, 0.0, h * 0.84 + 0.12),
          I.M("ANIM_Sense_Mat", "#38BDF8", roughness=0.45), bevel=0.1)


def _fix_wall_adapter(cfg):
    w, d, h = cfg["bbox"]
    _delete_prefixes(["WA_Body", "WA_Pin", "WA_Label", "WA_Cable", "WA_Barrel",
                      "WA_Tip", "ANIM_Sense", "Text_12V"])
    body_w, body_d, body_h = 90.0, 48.0, 30.0
    white = I.M("WA_White", "#F0F0EC", roughness=0.6)
    K.box("WA_Body", (body_w, body_d, body_h), (0, 0, body_h / 2), white, bevel=3.0)
    # Two flat mains prongs on +Y face (z=19), protruding 11.3 mm.
    for sx in (-1, 1):
        K.box(f"WA_Pin_{sx}", (6.3, 11.3, 1.6), (sx * 11.0, body_d / 2 + 11.3 / 2, 19.0),
              I.metal("WA_Pin"), bevel=0.3)
    # Cable exiting -Y face into a barrel plug (total depth 70.6 mm).
    I.wire("WA_Cable", [(0, -body_d / 2, 9.0), (0, -body_d / 2 - 3.0, 9.0), (0, -28.5, 9.0)],
           radius=1.5, color="#1A1A1A")
    K.cyl("WA_Barrel", 2.8, 6.0, (0, -31.5, 9.0), I.M("WA_Barrel", "#14161C", roughness=0.5),
          rot=(90, 0, 0), verts=20, bevel=0.4)
    K.cyl("WA_Tip", 0.9, 1.2, (0, -34.8, 9.0), I.metal("WA_Tip"), rot=(90, 0, 0), verts=12, bevel=0.05)
    K.text("Mark_12V2A", "12V 2A", 5.0, (0, 2.0, body_h + 0.08),
           I.M("Ink_#6B7280", "#6B7280", roughness=0.6), extrude=0.05, bold=True)
    K.text("Mark_Adapter", "AC/DC ADAPTER", 1.8, (0, -8.0, body_h + 0.08),
           I.M("Ink_#6B7280", "#6B7280", roughness=0.6), extrude=0.03)
    K.box("ANIM_Sense", (12.0, 0.8, 0.2), (0, -body_d / 2 + 3.0, body_h + 0.05),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.1)


def _fix_ams1117(cfg):
    w, d, h = cfg["bbox"]
    t = 1.2
    # Oversized black box + floating metal lid; marking hidden underneath.
    _delete_prefixes(["LDO_Pkg", "LDO_Tab", "ANIM_Sense", "Text_AMS1117"])
    pkg = I.M("LDO_Black", "#14161C", roughness=0.5)
    tabm = I.metal("LDO_Tab")
    # SOT-223 package: body, 3 gull-wing legs on -Y side, solder tab on +Y side.
    K.box("LDO_Pkg", (6.6, 3.6, 1.9), (-1.0, 0.5, t + 1.02), pkg, bevel=0.25)
    K.box("LDO_Tab", (3.2, 1.5, 0.35), (-1.0, 2.75, t + 0.31), tabm, bevel=0.08)
    for k in range(3):
        K.box(f"LDO_Leg_{k}", (0.75, 1.6, 0.35), (-2.2 + k * 1.2, -1.95, t + 0.31), tabm, bevel=0.06)
    K.text("Mark_AMS1117", "AMS1117", 1.6, (0, -4.4, t + 0.28),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.04, bold=True)
    # Replace the tiny solder dots with 3-pin headers on both edges.
    _delete_prefixes(["Mini_In_", "Mini_Out_"])
    xs = I.header_xs(3, w, margin=6.0, spacing=2.5)
    I.header("Header_In", xs, 8.0, t + 0.15, pin_h=5.5, base_h=2.0)
    I.header("Header_Out", xs, -8.0, t + 0.15, pin_h=5.5, base_h=2.0)
    for i, x in enumerate(xs):
        K.text(f"Label_In_{i}", ["IN", "GND", "OUT"][i], 0.8, (x, 6.0, t + 0.28),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
        K.text(f"Label_Out_{i}", ["IN", "GND", "OUT"][i], 0.8, (x, -6.1, t + 0.28),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
    K.box("ANIM_Sense", (0.5, 7.0, 0.18), (-11.2, 0.0, t + 0.28),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.08)


def _fix_dps5005(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Huge sense slab covered the screen; screen plane sat inside the bezel.
    _delete_prefixes(["ANIM_Sense", "DPS_In", "DPS_Out", "Text_DPS5005"])
    scr = _find("ANIM_Screen")
    if scr is not None:
        scr.location.z = (t + 3.78) * K.MM
    K.box("ANIM_Sense", (12.0, 0.7, 0.2), (-8.0, 14.0, t + 0.28),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.1)
    # Smaller terminals moved inboard so they stay on the PCB and clear the marking.
    I.screw_terminal("DPS_In", -w / 2 + 6.4, -d / 2 + 5.8, t, poles=2, height=8.5, depth=7.0, width=10.0)
    I.screw_terminal("DPS_Out", w / 2 - 6.4, -d / 2 + 5.8, t, poles=2, height=8.5, depth=7.0, width=10.0)
    K.text("Mark_DPS5005", "DPS5005", 1.6, (19.0, 9.4, t + 0.28),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.04, bold=True)
    K.text("Label_IN", "IN", 0.8, (-w / 2 + 6.4, -d / 2 + 1.6, t + 0.28),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
    K.text("Label_OUT", "OUT", 0.8, (w / 2 - 6.4, -d / 2 + 1.6, t + 0.28),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)


RES_BAND_FIXES = {
    # Correct 4-band E24 colour codes (bands 1-3 + gold tolerance).
    "resistor-330": ["#F47A20", "#F47A20", "#8B5A2B", "#D4A437"],   # orange orange brown gold
    "resistor-470": ["#F2C230", "#7C3AED", "#8B5A2B", "#D4A437"],   # yellow violet brown gold
    "resistor-4k7": ["#F2C230", "#7C3AED", "#D22B2B", "#D4A437"],   # yellow violet red gold
    "resistor-15k": ["#8B5A2B", "#22C55E", "#F47A20", "#D4A437"],   # brown green orange gold
    "resistor-47k": ["#F2C230", "#7C3AED", "#F47A20", "#D4A437"],   # yellow violet orange gold
    "resistor-100k": ["#8B5A2B", "#1A1A1A", "#F2C230", "#D4A437"],  # brown black yellow gold
}


def _fix_resistor_bands(cfg, colors):
    for i, col in enumerate(colors):
        o = _find(f"Band_{i}")
        if o is not None:
            o.data.materials.clear()
            o.data.materials.append(I.M(f"Band_{col}", col, roughness=0.5))


ELEC_MARKS = {
    "capacitor-10uf": ("10\u00b5F 25V", 1.0),
    "capacitor-47uf": ("47\u00b5F 25V", 1.2),
    "capacitor-100uf": ("100\u00b5F 25V", 1.4),
    "capacitor-220uf": ("220\u00b5F 25V", 1.7),
    "capacitor-1000uf": ("1000\u00b5F 16V", 2.6),
    "capacitor-2200uf": ("2200\u00b5F 16V", 3.4),
}


def _fix_electrolytic(cfg, mark, tsize):
    w, d, h = cfg["bbox"]
    r = min(w, d) * 0.42
    cz = h * 0.62
    # White polarity stripe was sunk inside the can; seat it on the surface.
    stripe = _find("Cap_Stripe")
    if stripe is not None:
        stripe.location.y = -(0.835 * r + 0.10) * K.MM
    K.text(f"Mark_{mark.split()[0]}", mark, tsize, (r * 0.30, -(r + 0.06), cz),
           I.M("Ink_#F1F1EC", "#F1F1EC", roughness=0.6), rot=(90, 0, 0), extrude=0.04, bold=True)


CERAMIC_MARKS = {
    "capacitor-22pf": "22",
    "capacitor-10nf": "104",
    "capacitor-1uf": "105",
}


def _fix_ceramic(cfg, mark):
    w, d, h = cfg["bbox"]
    K.text(f"Mark_{mark}", mark, 0.75, (0, -d / 2 - 0.04, h * 0.6),
           I.M("Ink_#3A2A18", "#3A2A18", roughness=0.65), rot=(90, 0, 0), extrude=0.03, bold=True)


DIODE_MARKS = {
    "diode-1n4148": "4148",
    "diode-zener-5v1": "5V1",
    "diode-1n5819": "5819",
}


def _fix_diode(cfg, mark):
    w, d, h = cfg["bbox"]
    r = min(d, h) * 0.38
    K.text(f"Mark_{mark}", mark, 0.5, (-w * 0.08, -(r + 0.03), h / 2),
           I.M("Ink_#C8C8C8", "#C8C8C8", roughness=0.55), rot=(90, 0, 0), extrude=0.025)


TO92_MARKS = {
    "transistor-2n2222": "2N2222",
    "transistor-s8550": "S8550",
}

TO220_MARKS = {
    "transistor-tip120": "TIP120",
    "mosfet-irlz44n": "IRLZ44N",
}


def _fix_to92_mark(cfg, mark):
    w, d, h = cfg["bbox"]
    _delete_prefixes(["Text_BC547", "Text_2N", "Text_S8550"])
    K.text(f"Mark_{mark}", mark, 0.58, (0, -d * 0.32 - 0.02, h * 0.60),
           I.M("Ink_#D0D0D0", "#D0D0D0", roughness=0.6), rot=(90, 0, 0), extrude=0.03, bold=True)


def _fix_to220(cfg, mark):
    w, d, h = cfg["bbox"]
    _delete_prefixes(["TO92_Body", "TO92_Leg", "Text_"])
    pkg = I.M("TO220_Black", "#16181C", roughness=0.5)
    tab = I.metal("TO220_Tab")
    # TO-220: plastic body, exposed metal heatsink tab with hole, 3 stout leads.
    K.box("TO220_Body", (8.2, 3.4, 7.8), (0, -0.6, 7.1), pkg, bevel=0.55)
    K.box("TO220_Tab", (8.2, 0.8, 12.2), (0, 1.2, 6.9), tab, bevel=0.12)
    K.cyl("TO220_Hole", 0.95, 1.2, (0, 1.2, 12.0), I.dark("TO220_Hole"), rot=(90, 0, 0), verts=20, bevel=0.0)
    for k, x in enumerate((-2.54, 0.0, 2.54)):
        K.box(f"TO220_Leg_{k}", (0.75, 0.5, 3.6), (x, -0.6, 1.8), tab, bevel=0.08)
    K.text(f"Mark_{mark}", mark, 1.25, (0, -2.34, 7.1),
           I.M("Ink_#D0D0D0", "#D0D0D0", roughness=0.6), rot=(90, 0, 0), extrude=0.03, bold=True)


def _fix_led(cfg):
    w, d, h = cfg["bbox"]
    color = cfg.get("color", "#e23b3b")
    cname = cfg.get("marking", "Red")
    # Lens builder hardcoded red for every colour; rim floated at Z=0.5 below the dome.
    mat = I.M(f"ANIM_LED_{cname}", color, roughness=0.2, emission=color, emission_strength=0.4, coat=0.6, alpha=0.9)
    rim_mat = I.M(f"LED_Rim_{cname}", color, roughness=0.45, coat=0.2)
    for nm in ("ANIM_LED_Dome", "ANIM_LED_Tip"):
        o = _find(nm)
        if o is not None:
            o.data.materials.clear()
            o.data.materials.append(mat)
    rim = _find("LED_Rim")
    if rim is not None:
        rim.data.materials.clear()
        rim.data.materials.append(rim_mat)
        rim.location.z = (h * 0.275 - 0.25) * K.MM
    for i, x in enumerate((-1.27, 1.27)):
        leg = _find(f"LED_Leg_{i}")
        if leg is not None:
            leg.location.x = x * K.MM


def _fix_lm7805(cfg):
    # Built as a giant black monolith on a tiny black PCB; rebuild as a bare TO-220 regulator.
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    pkg = I.M("TO220_Black", "#16181C", roughness=0.5)
    tab = I.metal("TO220_Tab")
    K.box("TO220_Body", (9.2, 3.6, 8.4), (0, -0.6, 7.6), pkg, bevel=0.55)
    K.box("TO220_Tab", (9.2, 0.8, 13.6), (0, 1.2, 7.2), tab, bevel=0.12)
    K.cyl("TO220_Hole", 1.0, 1.2, (0, 1.2, 12.9), I.dark("TO220_Hole"), rot=(90, 0, 0), verts=20, bevel=0.0)
    for k, x in enumerate((-2.54, 0.0, 2.54)):
        K.box(f"TO220_Leg_{k}", (0.8, 0.55, 3.8), (x, -0.6, 1.9), tab, bevel=0.08)
    K.text("Mark_LM7805", "LM7805", 1.45, (0, -2.43, 7.6),
           I.M("Ink_#D0D0D0", "#D0D0D0", roughness=0.6), rot=(90, 0, 0), extrude=0.03, bold=True)
    K.text("Mark_5V", "5V 1.5A", 0.85, (0, -2.43, 5.6),
           I.M("Ink_#D0D0D0", "#D0D0D0", roughness=0.6), rot=(90, 0, 0), extrude=0.03)


def _fix_dip_module(cfg, pin_labels):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Purple sense slab sat on top of the DIP chips, hiding the part marking.
    _delete_prefixes(["ANIM_Sense", "PinLabel_"])
    K.box("ANIM_Sense", (8.0, 0.6, 0.2), (0, -8.8, t + 0.28),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.1)
    n = len(pin_labels)
    xs = I.header_xs(n, w, margin=3.2)
    for i, pid in enumerate(pin_labels):
        K.text(f"PinLabel_{i}", pid, 0.7, (xs[i], d / 2 - 4.1, t + 0.28),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)


def _fix_pan_tilt(cfg):
    # Rebuild as a coherent 2-axis pan-tilt bracket (base + pan servo + U-bracket +
    # tilt servo + top platform) instead of floating plates and a hovering sense slab.
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    acr = I.M("PT_Acrylic", "#20242A", roughness=0.5, alpha=0.92)
    servo = I.M("PT_Servo", "#1E5FC4", roughness=0.5)
    horn = I.M("PT_Horn", "#F0F0EA", roughness=0.5)
    bolt = I.metal("PT_Bolt")
    # Base plate 58 x 66 x 3
    K.box("PT_Base", (58.0, 66.0, 3.0), (0, 0, 1.5), acr, bevel=0.4)
    # Pan servo (SG90: 23 x 12.5 x 22) with mounting flange
    K.box("PT_PanServo", (23.0, 12.5, 22.0), (0, 0, 14.0), servo, bevel=0.4)
    K.box("PT_PanFlange", (33.0, 12.5, 2.0), (0, 0, 22.8), servo, bevel=0.25)
    K.cyl("ANIM_Horn_Z_PT_Platform", 3.5, 1.6, (0, 0, 25.8), horn, verts=22, bevel=0.2)
    # U-bracket: bottom plate + two uprights
    K.box("PT_UBottom", (45.0, 46.0, 3.0), (0, 0, 28.0), acr, bevel=0.3)
    for sx in (-1, 1):
        K.box(f"PT_Upright_{sx}", (3.0, 46.0, 49.5), (sx * 21.0, 0, 54.25), acr, bevel=0.3)
    # Tilt servo between the uprights, shaft along X
    K.box("PT_TiltServo", (12.5, 22.5, 22.5), (0, 0, 68.0), servo, bevel=0.4)
    K.cyl("PT_TiltShaft", 2.6, 15.0, (13.75, 0, 68.0), servo, rot=(0, 90, 0), verts=18, bevel=0.2)
    K.cyl("PT_TiltPivot", 1.6, 3.4, (-21.0, 0, 68.0), bolt, rot=(0, 90, 0), verts=14, bevel=0.1)
    K.cyl("PT_TiltHorn", 4.0, 1.75, (0, 0, 80.1), horn, verts=20, bevel=0.2)
    # Top platform
    K.box("PT_Platform", (54.0, 50.0, 3.0), (0, 0, 82.5), acr, bevel=0.35)
    for k in range(4):
        K.cyl(f"PT_Bolt_{k}", 1.1, 0.8, (-18.0 + (k % 2) * 36.0, -17.0 + (k // 2) * 34.0, 84.2),
              bolt, verts=12, bevel=0.1)
    K.box("ANIM_Sense", (16.0, 1.8, 0.25), (0, -21.0, 84.1),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.1)


def _fix_mecanum(cfg):
    w, d, h = cfg["bbox"]
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    hub_m = I.M("MW_Hub", "#14161C", roughness=0.55)
    plate_m = I.M("MW_Plate", "#B8BDC4", metallic=0.8, roughness=0.4)
    roller_m = I.M("MW_Roller", "#2A3038", roughness=0.45)
    hh = 34.5
    R_out = 27.2
    rr = 22.4
    r_roll = R_out - rr
    # Hub drum + side plates + bore
    K.cyl("MW_Hub", 17.5, 28.9, (0, 0, 17.25), hub_m, verts=32, bevel=0.4)
    K.cyl("MW_HubPlate_Top", 19.0, 2.8, (0, 0, 33.1), plate_m, verts=32, bevel=0.3)
    K.cyl("MW_HubPlate_Bot", 19.0, 2.8, (0, 0, 1.4), plate_m, verts=32, bevel=0.3)
    K.cyl("MW_Bore", 3.0, hh + 0.2, (0, 0, hh / 2), I.dark("MW_Bore"), verts=16, bevel=0.1)
    # 8 angled rollers around the rim, tilted 45 degrees
    n = 8
    for k in range(n):
        ang = k * 2 * math.pi / n
        cx, cy = math.cos(ang) * rr, math.sin(ang) * rr
        K.cyl(f"MW_Roller_{k}", r_roll, 24.0, (cx, cy, hh / 2), roller_m,
              rot=(45, 0, math.degrees(ang)), verts=16, bevel=0.35)
    # Spin marker stripe + subtle sense strip on the top plate
    K.box("ANIM_Spin_Z_MW_Hub", (9.0, 1.2, 0.25), (5.5, 0, 34.6),
          I.M("Spin_Mark7", "#D4A437"), bevel=0.08)
    K.box("ANIM_Sense", (7.0, 1.0, 0.25), (0, -12.0, 34.6),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.08)


def _fix_omni(cfg):
    w, d, h = cfg["bbox"]
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    hub_m = I.M("OW_Hub", "#14161C", roughness=0.55)
    plate_m = I.M("OW_Plate", "#B8BDC4", metallic=0.8, roughness=0.4)
    roller_m = I.M("OW_Roller", "#3A3F46", roughness=0.5)
    hh = 28.1
    R_out = 21.0
    r_roll = 3.6
    rr = R_out - r_roll
    K.cyl("OW_Hub", 14.0, 23.3, (0, 0, 14.05), hub_m, verts=30, bevel=0.4)
    K.cyl("OW_HubPlate_Top", 15.8, 2.4, (0, 0, 26.9), plate_m, verts=32, bevel=0.3)
    K.cyl("OW_HubPlate_Bot", 15.8, 2.4, (0, 0, 1.2), plate_m, verts=32, bevel=0.3)
    K.cyl("OW_Bore", 3.2, hh + 0.2, (0, 0, hh / 2), I.dark("OW_Bore"), verts=16, bevel=0.1)
    # Double row of barrel rollers, staggered, axes tangential
    n = 8
    for row, (zc, phase) in enumerate(((8.8, 0.0), (19.2, math.pi / n))):
        for k in range(n):
            ang = k * 2 * math.pi / n + phase
            cx, cy = math.cos(ang) * rr, math.sin(ang) * rr
            K.cyl(f"OW_Roller_{row}_{k}", r_roll, 9.0, (cx, cy, zc), roller_m,
                  rot=(90, 0, math.degrees(ang)), verts=14, bevel=0.25)
    K.box("ANIM_Spin_Z_OW_Hub", (8.0, 1.1, 0.25), (4.8, 0, 28.2),
          I.M("Spin_Mark8", "#D4A437"), bevel=0.08)
    K.box("ANIM_Sense", (6.0, 1.0, 0.25), (0, -10.5, 28.2),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.08)


def _fix_limit_switch(cfg):
    w, d, h = cfg["bbox"]
    # Extend lever+roller for target length; flush the mounting holes; move solder
    # tabs to the bottom; replace the purple cube sitting on the roller.
    _move(["LS_Lever", "ANIM_Armature_LS_Lever"], dx=2.5)
    _delete_prefixes(["ANIM_Sense", "LS_Hole_", "LS_Tab_", "LS_Roller"])
    # Roller as a proper wheel at the lever tip (axis along Y, rolling along X).
    K.cyl("LS_Roller", 2.2, 2.6, (17.8, -1.5, h * 0.58), I.M("LS_Roller", "#D8D8D0", roughness=0.5),
          rot=(90, 0, 0), verts=18, bevel=0.25)
    body_d = d * 0.7
    for k in range(2):
        K.cyl(f"LS_Hole_{k}", 0.9, body_d + 0.02, (-w * 0.1 - 1.6 + k * 3.2, 0, h * 0.4),
              I.dark("LS_Hole"), rot=(90, 0, 0), verts=10, bevel=0.0)
    for k in range(3):
        K.box(f"LS_Tab_{k}", (1.6, 0.7, 2.4), (-w * 0.28 + k * 2.0, -d * 0.22, 0.2),
              I.metal("LS_Tab"), bevel=0.05)
    K.box("ANIM_Sense", (4.0, 0.7, 0.2), (10.5, 0, h * 0.72 + 0.88),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.08)


def _fix_drone_frame(cfg):
    w, d, h = cfg["bbox"]
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    plate_m = I.M("F450_Plate", "#14161C", roughness=0.5)
    arm_m = I.M("F450_Arm", "#C0392B", roughness=0.5)
    leg_m = I.M("F450_Leg", "#C0392B", roughness=0.5)
    reach = w * 0.69
    # Stack: legs 0..36, bottom plate 36..39.5, arms 39.5..46.5, top plate 46.5..50
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.cyl(f"F450_Leg_{sx}_{sy}", 2.2, 36.0, (sx * 30.0, sy * 30.0, 18.0), leg_m, verts=14, bevel=0.2)
            K.cyl(f"F450_Foot_{sx}_{sy}", 3.4, 1.6, (sx * 30.0, sy * 30.0, 0.8), plate_m, verts=14, bevel=0.2)
    K.box("F450_Plate_Bot", (84.0, 84.0, 3.5), (0, 0, 37.75), plate_m, bevel=0.6)
    K.box("F450_Plate_Top", (84.0, 84.0, 3.5), (0, 0, 48.25), plate_m, bevel=0.6)
    # 4 arms sandwiched between plates, reaching from inside plate corner to motor mount
    for k in range(4):
        ang = k * math.pi / 2 + math.pi / 4
        arm_l = 155.0
        r_mid = 40.0 + arm_l / 2  # inner end at r=40 (inside plate corner), outer at 195
        K.box(f"F450_Arm_{k}", (arm_l, 9.0, 7.0),
              (math.cos(ang) * r_mid, math.sin(ang) * r_mid, 43.0), arm_m,
              rot=(0, 0, math.degrees(ang)), bevel=0.5)
        mx, my = math.cos(ang) * reach, math.sin(ang) * reach
        K.cyl(f"F450_Mount_{k}", 3.6, 3.0, (mx, my, 48.0), plate_m, verts=18, bevel=0.3)
        K.cyl(f"F450_MHole_{k}", 1.4, 0.4, (mx, my, 49.6), I.dark("F450_Hole"), verts=12, bevel=0.0)
    K.box("ANIM_Sense", (26.0, 2.0, 0.3), (0, -38.0, 50.2),
          I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), bevel=0.1)


def _fix_propeller(cfg):
    w, d, h = cfg["bbox"]
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    hub_m = I.M("PROP_Hub", "#14161C", roughness=0.5)
    blade_m = I.M("PROP_Blade", "#1B1E24", roughness=0.42, coat=0.2)
    cx = 68.0          # hub centres +/-68 -> overall span 265 mm (target 266)
    half_span = 64.5
    for k, sx in enumerate((-1, 1)):
        x0 = sx * cx
        K.cyl(f"PROP{k}_Hub", 4.5, 11.0, (x0, 0, 5.5), hub_m, verts=22, bevel=0.5)
        # Three tapering, pitched blade sections per side for a propeller silhouette
        segs = ((4.5, 25.5, 22.5, 3.0), (25.5, 46.5, 19.5, 2.7), (46.5, half_span, 14.0, 2.4))
        for sdir in (-1, 1):
            ang = 3.4 * sdir
            for si, (r0, r1, chord, thick) in enumerate(segs):
                mid = (r0 + r1) / 2.0
                K.box(f"PROP{k}_Blade_{si}_{sdir}", (r1 - r0, chord, thick),
                      (x0 + sdir * mid, 0, 5.5), blade_m, rot=(10, 0, ang), bevel=0.8)
        K.box(f"ANIM_Spin_Z_PROP{k}_Hub", (4.0, 1.0, 0.25), (x0, 1.8, 11.1),
              I.M("Spin_MarkP", "#D4A437"), bevel=0.08)
        K.text(f"Mark_1045_{k}", "1045", 3.2, (x0 + sx * 15.0, -0.3, 8.85),
               I.M("Ink_#C8C8C8", "#C8C8C8", roughness=0.6), extrude=0.03, bold=True)
    K.box("ANIM_Sense", (3.0, 1.0, 0.22), (cx, -2.0, 11.1),
          I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), bevel=0.08)


def _fix_bearing(cfg):
    # Solid metal puck with blue slab on top; rebuild as annular 608ZZ with bore + seals.
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    steel = I.M("BR_Steel", "#C8CDD4", metallic=0.95, roughness=0.25)
    inner_m = I.M("BR_Inner", "#B8BDC4", metallic=0.95, roughness=0.3)
    seal = I.M("BR_Seal", "#D2691E", roughness=0.6)
    K.ring("BR_Outer", 10.5, 7.6, 8.6, (0, 0, 4.3), steel, verts=48)
    K.ring("BR_Inner", 5.6, 4.0, 8.4, (0, 0, 4.2), inner_m, verts=40)
    K.ring("BR_Bore", 4.0, 3.84, 8.45, (0, 0, 4.22), I.dark("BR_Bore"), verts=36)
    for sz in (-1, 1):
        zc = 4.3 + sz * 4.05
        K.ring(f"BR_Seal_{sz}", 7.55, 5.6, 0.5, (0, 0, zc), seal, verts=40)
    K.box("ANIM_Spin_Z_BR_Inner", (1.8, 0.6, 0.22), (4.8, 0, 8.52), I.M("Spin_MarkB", "#D4A437"), bevel=0.06)
    K.box("ANIM_Sense", (3.2, 0.7, 0.22), (0, -9.0, 8.62), I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.06)


def _fix_gt2_pulley(cfg):
    # Teeth were buried inside the drum, bore cylinder poked out like a chimney,
    # and a sense slab capped it. Rebuild a proper 20T GT2 pulley with hub + bore.
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    teeth_m = I.M("GT_Teeth", "#B8BDC4", metallic=0.9, roughness=0.35)
    ridge_m = I.M("GT_Ridge", "#A8ADB4", metallic=0.9, roughness=0.3)
    flange_m = I.M("GT_Flange", "#9AA3AC", metallic=0.9, roughness=0.3)
    hub_m = I.M("GT_Hub", "#8E97A1", metallic=0.9, roughness=0.35)
    # Bottom flange 0..1, toothed drum 1..13, top flange 13..14, hub to 18.0
    K.ring("GT_Teeth", 7.0, 3.2, 12.0, (0, 0, 7.0), teeth_m, verts=28)
    for k in range(20):
        ang = k * 2 * math.pi / 20
        K.box(f"GT_Tooth_{k}", (1.6, 1.4, 11.8),
              (math.cos(ang) * 7.3, math.sin(ang) * 7.3, 7.0), ridge_m,
              rot=(0, 0, math.degrees(ang)), bevel=0.12)
    for sz, zc in ((-1, 0.5), (1, 13.5)):
        K.ring(f"GT_Flange_{sz}", 8.2, 3.4, 1.0, (0, 0, zc), flange_m, verts=36)
    # Top hub (to 18.0 mm) + through bore 6.3 mm with dark lining
    K.ring("GT_Hub", 4.3, 3.15, 4.5, (0, 0, 15.75), hub_m, verts=28)
    K.ring("GT_Bore", 3.15, 3.02, 18.0, (0, 0, 9.0), I.dark("GT_Bore"), verts=28)
    for k in range(2):
        K.cyl(f"GT_Grub_{k}", 0.55, 1.4, (4.15, 0, 15.0 + k * 1.4), I.metal("GT_Grub"),
              rot=(0, 90, 0), verts=8, bevel=0.03)
    K.box("ANIM_Spin_Z_GT_Teeth", (2.2, 0.7, 0.22), (6.0, 0, 14.12),
          I.M("Spin_MarkG", "#D4A437"), bevel=0.06)
    K.box("ANIM_Sense", (3.0, 0.7, 0.22), (0, -6.3, 14.12),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.06)


def _fix_dht12(cfg):
    body = _find("DHT_Body")
    if body is None:
        return
    bpy.context.view_layer.update()
    fx = body.location.x / K.MM
    fy = (body.location.y - body.dimensions.y / 2) / K.MM
    bz = body.location.z / K.MM
    top = (body.location.z + body.dimensions.z / 2) / K.MM
    # Blue sense slab covered the vent grid; label floated above the top edge.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (6.0, 0.5, 0.18), (fx, fy + 1.0, top + 0.09),
          I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.45), bevel=0.08)
    txt = _find("Text_DHT12")
    if txt is not None:
        txt.location.y = (fy - 0.12) * K.MM
        txt.location.z = bz * K.MM


def _fix_shtc3(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Blue sense slab swallowed the metal sensor lid; replace with a thin PCB strip.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (4.6, 0.5, 0.18), (0, -d / 2 + 1.0, t + 0.09),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.08)


def _fix_pmw3901(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Red sense slab hid the optical window; generic P1-P4 labels; no part marking.
    _delete_prefixes(["ANIM_Sense", "PinLabel_"])
    K.box("ANIM_Sense", (8.0, 0.5, 0.18), (0, -d / 2 + 1.2, t + 0.09),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.08)
    K.text("Mark_PMW3901", "PMW3901", 1.6, (0, -d / 2 + 3.6, t + 0.08),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.04, bold=True)
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(["VCC", "GND", "SCK", "MOSI"]):
        K.text(f"PinLabel_{i}", pid, 0.95, (xs[i], d / 2 - 4.1, t + 0.08),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)


def _fix_as5600(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Purple sense slab floated above the magnet hiding it; generic P1-P4 labels;
    # PCB radius too small (17 mm dia vs ~20 mm target).
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    r = 9.8
    blue = I.pcb_mat(cfg.get("color", I.PCB_BLUE))
    K.cyl("AS_PCB", r, t, (0, 0, t / 2), blue, verts=48, bevel=0.3)
    K.ring("AS_Rim", r, r - 1.8, t, (0, 0, t / 2), I.silk(), verts=48)
    K.box("AS_IC", (4.0, 4.0, 1.0), (0, 0, t + 0.5), I.black("AS_IC"), bevel=0.3)
    K.cyl("AS_Magnet", 3.0, 2.5, (0, 0, t + 2.25), I.M("AS_Magnet", "#B0B6C0", metallic=0.85, roughness=0.3),
          verts=28, bevel=0.2)
    K.box("AS_Magnet_Mark", (4.4, 0.5, 0.14), (0, 0, t + 3.55), I.dark("AS_Mark"), bevel=0.05, rot=(0, 0, 35))
    for k in range(4):
        ang = k * math.pi / 2 + math.pi / 4
        hx, hy = math.cos(ang) * (r - 3.0), math.sin(ang) * (r - 3.0)
        K.cyl(f"AS_Hole_{k}", 1.0, t + 0.1, (hx, hy, t / 2), I.dark("AS_Hole"), verts=16, bevel=0.0)
        K.ring(f"AS_HoleRing_{k}", 1.7, 1.05, 0.1, (hx, hy, t + 0.05), I.gold("AS_HoleRing"), verts=20)
    xs = I.header_xs(4, w, margin=3.2)
    yh = d / 2 - 1.8
    I.header("Header", xs, yh, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "SCL", "SDA"]):
        K.text(f"PinLabel_{i}", pid, 0.95, (xs[i], yh - 2.3, t + 0.08),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
    K.text("Text_AS5600", "AS5600", 1.4, (0, -r + 3.0, t + 0.08),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.04, bold=True)
    K.box("ANIM_Sense", (4.5, 0.5, 0.18), (0, -r + 1.2, t + 0.09),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.08)


def _fix_level_shifter(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Archetype built a 4-channel BSS138 board with 6-pin rows; this part is the
    # 8-channel TXS0108E breakout: TSSOP-20 IC + 10-pin LV/HV rows.
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE), holes=False)
    I.silk_border(w, d, t)
    # TSSOP-20 IC in the centre with gull-wing legs along +/-Y.
    K.box("LS_IC", (6.6, 4.4, 1.1), (0, 0, t + 0.55), I.black("LS_IC"), bevel=0.2)
    pm = I.metal("LS_Pin")
    for side in (-1, 1):
        for i in range(10):
            x = -2.925 + i * 0.65
            K.box(f"LS_Pin_{side}_{i}", (0.28, 1.0, 0.25), (x, side * 2.65, t + 0.18), pm, bevel=0.04)
    K.text("LS_IC_Mark", "TXS0108E", 0.85, (0, 0, t + 1.13),
           I.M("Ink_#C9CCD0", "#C9CCD0", roughness=0.55), extrude=0.025, bold=True)
    # Decoupling capacitors above the IC.
    for k, x in enumerate((-2.6, 2.6)):
        K.box(f"LS_Cap_{k}", (1.8, 0.9, 0.55), (x, 3.6, t + 0.3),
              I.M("LS_Cap", "#C8B48A", roughness=0.6), bevel=0.08)
    # Power LED + current-limit resistor on the left, sense strip on the right.
    I.led_node("ANIM_LED_Green", -8.6, 0.0, t, "Green", "#22C55E", r=0.55, h=0.55)
    K.box("LS_Res", (1.8, 0.9, 0.55), (-6.0, 0.0, t + 0.3), I.black("LS_Res"), bevel=0.08)
    K.text("Mark_LevelShifter", "8-CH LEVEL SHIFTER", 0.9, (0, -4.4, t + 0.08),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
    # 10-pin rows: LV / A1..A8 / GND on +Y, HV / B1..B8 / GND on -Y.
    xs = I.header_xs(10, w, margin=1.8)
    yh = d / 2 - 1.8
    I.header("Header_LV", xs, yh, t, pin_h=max(4.0, h - t - 2.2), base_size=2.3)
    I.header("Header_HV", xs, -yh, t, pin_h=max(4.0, h - t - 2.2), base_size=2.3)
    lv = ["LV", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "GND"]
    hv = ["HV", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "GND"]
    for i in range(10):
        K.text(f"Label_LV_{i}", lv[i], 0.8, (xs[i], yh - 2.45, t + 0.08),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
        K.text(f"Label_HV_{i}", hv[i], 0.8, (xs[i], -yh + 2.45, t + 0.08),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)
    K.box("ANIM_Sense", (0.5, 4.5, 0.18), (8.8, 0, t + 0.09),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.08)


def _fix_optocoupler(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Purple sense slab straddled the middle PC817 chips hiding their markings;
    # header used generic P1-P4 labels.
    _delete_prefixes(["ANIM_Sense", "PinLabel_"])
    K.box("ANIM_Sense", (10.0, 0.5, 0.18), (0, 7.4, t + 0.09),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.08)
    xs = I.header_xs(4, w, margin=3.2)
    for i in range(4):
        K.text(f"PinLabel_{i}", f"IN{i + 1}", 1.0, (xs[i], d / 2 - 4.1, t + 0.08),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.03)


def _fix_usb_c_breakout(cfg):
    w, d, h = cfg["bbox"]
    t = 1.2
    # Oversized blocky shell with orange sense slab on top; 8 horizontal gold pins
    # spilled off the right edge of the PCB (bbox 39 mm vs 32.5 mm target).
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE), holes=False)
    I.silk_border(w, d, t)
    for sy in (-1, 1):
        hx_, hy_ = w / 2 - 1.85, sy * (d / 2 - 1.6)
        K.cyl(f"PCB_Hole_{sy}", 1.0, t + 0.06, (hx_, hy_, t / 2), I.dark("Hole_Dark"), verts=16, bevel=0.0)
        K.ring(f"PCB_Ring_{sy}", 1.55, 1.0, 0.10, (hx_, hy_, t + 0.04), I.gold("Hole_Gold"), verts=18)
    # USB-C receptacle at -X edge: opening faces -X, shell ~9 x 7 x 3.3 mm.
    shell_m = I.metal("USBC_Shell")
    sx0 = -w / 2
    shell_l, shell_w, shell_h = 7.2, 8.9, 3.3
    scx = sx0 + shell_l / 2
    scz = t + shell_h / 2
    K.box("USBC_Shell", (shell_l, shell_w, shell_h), (scx, 0, scz), shell_m, bevel=0.55)
    K.box("USBC_Opening", (0.18, shell_w * 0.78, shell_h * 0.62), (sx0 - 0.02, 0, scz),
          I.dark("USBC_Tongue"), bevel=0.12)
    K.box("USBC_Tongue", (0.9, shell_w * 0.62, 0.55), (sx0 + 0.55, 0, scz),
          I.M("USBC_Contact", "#C8B48A", roughness=0.5), bevel=0.1)
    # Shield legs anchoring the receptacle into the PCB.
    for sy in (-1, 1):
        for k, dx in enumerate((1.2, 5.8)):
            K.box(f"USBC_Leg_{sy}_{k}", (1.0, 0.35, 1.1), (sx0 + dx, sy * (shell_w / 2 - 0.2), t + 0.35),
                  shell_m, bevel=0.06)
    # 2x8 header on the right portion, vertical pins, labelled between rows.
    xs = [-8.89 + i * 2.54 for i in range(8)]
    hx = 2.6
    pin_h = max(4.0, h - t - 2.1)
    for row, y in enumerate((2.2, -2.2)):
        I.header(f"Header_R{row}", [x + hx for x in xs], y, t, pin_h=pin_h, base_h=2.0, base_size=2.3)
    pins = ["VBUS", "GND", "CC1", "CC2", "D+", "D-", "SBU1", "SBU2"]
    for i, pid in enumerate(pins):
        K.text(f"PinLabel_{i}", pid, 0.62, (xs[i] + hx, 0, t + 0.08),
               I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.025)
    K.text("Mark_USBC", "USB-C 16P", 1.2, (-5.4, -4.2, t + 0.08),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.035, bold=True)
    K.box("ANIM_Sense", (7.0, 0.5, 0.18), (5.0, -d / 2 + 1.0, t + 0.09),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.08)


def _fix_breadboard_400(cfg):
    w, d, h = cfg["bbox"]
    # Archetype gave only 16 columns (160 tie points + 32 rail holes); a 400-point
    # board needs 30 columns x 10 rows + 2x2 rail rows of 25 = 400 holes.
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    white = I.white("BB_White")
    K.box("BB_Body", (w, d, h), (0, 0, h / 2), white, bevel=0.9)
    K.box("BB_Channel", (w * 0.95, d * 0.09, 0.45), (0, 0, h - 0.08),
          I.M("BB_Channel", "#D5D5CE", roughness=0.7), bevel=0.12)
    hole_m = I.dark("BB_Hole")
    cols, rows = 30, 5
    for side in (-1, 1):
        for r in range(rows):
            y = side * (d * 0.105 + r * d * 0.070)
            for c in range(cols):
                x = -w * 0.44 + c * (w * 0.88 / (cols - 1))
                K.box(f"BB_Hole_{side}_{r}_{c}", (1.1, 1.1, 0.12), (x, y, h + 0.02), hole_m, bevel=0.0)
        # Power rails: red/blue lines with two rows of 25 holes each.
        y_red, y_blue = side * (d / 2 - 1.2), side * (d / 2 - 4.1)
        K.box(f"BB_Rail_R_{side}", (w * 0.9, 0.38, 0.08), (0, y_red, h + 0.04),
              I.M("BB_Rail_R", "#D22B2B", roughness=0.6), bevel=0.0)
        K.box(f"BB_Rail_B_{side}", (w * 0.9, 0.38, 0.08), (0, y_blue, h + 0.04),
              I.M("BB_Rail_B", "#1E5BC6", roughness=0.6), bevel=0.0)
        for ri, y in enumerate((side * (d / 2 - 1.95), side * (d / 2 - 3.35))):
            for c in range(25):
                x = -w * 0.44 + c * (w * 0.88 / 24)
                K.box(f"BB_RailHole_{side}_{ri}_{c}", (0.9, 0.9, 0.10), (x, y, h + 0.03),
                      hole_m, bevel=0.0)
    K.text("Mark_BB", "BREADBOARD 400", 1.2, (0, 0, h + 0.05),
           I.M("Ink_#8A8A82", "#8A8A82", roughness=0.65), extrude=0.025)


def _fix_tactile_12(cfg):
    w, d, h = cfg["bbox"]
    # 4 legs floated detached from an undersized 6.8 mm body; rebuild as a proper
    # 12 mm tactile switch: square housing + metal cover + round cap + attached legs.
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    body = 10.2
    base_h = 3.55
    K.box("Tact_Base", (body, body, base_h), (0, 0, base_h / 2), I.black("Tact_Base"), bevel=0.55)
    K.box("Tact_Top", (body + 0.15, body + 0.15, 0.4), (0, 0, base_h + 0.2), I.steel("Tact_Top"), bevel=0.12)
    # Corner retention tabs on the metal cover.
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.box(f"Tact_Tab_{sx}_{sy}", (0.9, 0.9, 0.5), (sx * (body / 2 - 0.8), sy * (body / 2 - 0.8), base_h + 0.22),
                  I.metal("Tact_Top"), bevel=0.1)
    cap_m = I.M("ANIM_Button_Mat", "#D7D9DD", metallic=0.6, roughness=0.3)
    cap_bottom = base_h + 0.4
    cap_h = h - cap_bottom
    K.cyl("ANIM_Button_Cap", 3.0, cap_h, (0, 0, cap_bottom + cap_h / 2), cap_m, verts=28, bevel=0.55)
    # 4 attached through-hole legs: short side tabs + vertical pins at corners.
    pm = I.metal("Tact_Leg")
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.box(f"Tact_TabLeg_{sx}_{sy}", (0.6, 0.9, 0.35), (sx * (body / 2 + 0.05), sy * 3.2, 0.7),
                  pm, bevel=0.06)
            K.cyl(f"Tact_Leg_{sx}_{sy}", 0.28, 2.3, (sx * (body / 2 + 0.12), sy * 3.2, 1.15),
                  pm, verts=10, bevel=0.05)


def _fix_lbracket(cfg):
    w, d, h = cfg["bbox"]
    # Archetype misplaced the vertical plate (overhanging base: 43 mm wide), left
    # two screws floating in front of the plate and a blue slab hovering above it.
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    alu = I.M("LB_Alu", "#9AA3AC", metallic=0.85, roughness=0.35)
    t = 1.6
    K.box("LB_Horizontal", (w, d, t), (0, 0, t / 2), alu, bevel=0.15)
    vy = d / 2 - t / 2
    K.box("LB_Vertical", (w, t, h), (0, vy, h / 2), alu, bevel=0.15)
    # N20 gearbox mount face: central boss hole + two M2 screw holes.
    hole_m = I.dark("LB_Hole")
    hz = h * 0.56
    K.cyl("LB_BossHole", 2.8, t + 0.04, (0, vy, hz), hole_m, rot=(90, 0, 0), verts=24, bevel=0.0)
    K.ring("LB_BossRing", 3.5, 2.8, 0.16, (0, vy - t / 2 - 0.06, hz), I.metal("LB_Ring"),
           rot=(90, 0, 0), verts=24)
    for k, x in enumerate((-5.0, 5.0)):
        K.cyl(f"LB_ScrewHole_{k}", 1.15, t + 0.04, (x, vy, hz), hole_m, rot=(90, 0, 0), verts=18, bevel=0.0)
    # Two elongated mounting slots on the base plate.
    for k, x in enumerate((-8.2, 8.2)):
        K.box(f"LB_Slot_{k}", (5.6, 1.5, 0.08), (x, -d * 0.16, t + 0.03), hole_m, bevel=0.25)
    # Subtle sense strip on the front edge of the base.
    K.box("ANIM_Sense", (6.0, 0.45, 0.12), (0, -d / 2 + 1.3, t + 0.07),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.06)


def apply(cfg):
    """Post-build fixes keyed by cfg['id']."""
    if cfg["id"] == "cn3065-solar-charger":
        _fix_cn3065(cfg)
        _recenter()
    elif cfg["id"] == "lipo-battery-2500mah":
        _fix_lipo(cfg)
        _recenter()
    elif cfg["id"] == "dc-adapter-12v-2a":
        _fix_wall_adapter(cfg)
        _recenter()
    elif cfg["id"] == "ams1117-module":
        _fix_ams1117(cfg)
        _recenter()
    elif cfg["id"] == "dps5005-bench-module":
        _fix_dps5005(cfg)
        _recenter()
    elif cfg["id"] in RES_BAND_FIXES:
        _fix_resistor_bands(cfg, RES_BAND_FIXES[cfg["id"]])
    elif cfg["id"] in ELEC_MARKS:
        _fix_electrolytic(cfg, *ELEC_MARKS[cfg["id"]])
    elif cfg["id"] in CERAMIC_MARKS:
        _fix_ceramic(cfg, CERAMIC_MARKS[cfg["id"]])
    elif cfg["id"] in DIODE_MARKS:
        _fix_diode(cfg, DIODE_MARKS[cfg["id"]])
    elif cfg["id"] in TO92_MARKS:
        _fix_to92_mark(cfg, TO92_MARKS[cfg["id"]])
    elif cfg["id"] in TO220_MARKS:
        _fix_to220(cfg, TO220_MARKS[cfg["id"]])
        _recenter()
    elif cfg["id"] == "regulator-lm7805":
        _fix_lm7805(cfg)
        _recenter()
    elif cfg["id"] == "shift-register-74hc595-module":
        _fix_dip_module(cfg, ["VCC", "GND", "SER", "CLK"])
    elif cfg["id"] == "pan-tilt-sg90-kit":
        _fix_pan_tilt(cfg)
        _recenter()
    elif cfg["id"] == "mecanum-wheel-60":
        _fix_mecanum(cfg)
        _recenter()
    elif cfg["id"] == "omni-wheel-48":
        _fix_omni(cfg)
        _recenter()
    elif cfg["id"] == "limit-switch-roller":
        _fix_limit_switch(cfg)
        _recenter()
    elif cfg["id"] == "drone-frame-f450":
        _fix_drone_frame(cfg)
        _recenter()
    elif cfg["id"] == "propeller-1045":
        _fix_propeller(cfg)
        _recenter()
    elif cfg["id"] == "bearing-608zz":
        _fix_bearing(cfg)
        _recenter()
    elif cfg["id"] == "gt2-pulley-20t":
        _fix_gt2_pulley(cfg)
        _recenter()
    elif cfg["id"] == "dht12":
        _fix_dht12(cfg)
        _recenter()
    elif cfg["id"] == "shtc3":
        _fix_shtc3(cfg)
        _recenter()
    elif cfg["id"] == "pmw3901":
        _fix_pmw3901(cfg)
        _recenter()
    elif cfg["id"] == "as5600-encoder":
        _fix_as5600(cfg)
        _recenter()
    elif cfg["id"] == "level-shifter-8ch":
        _fix_level_shifter(cfg)
        _recenter()
    elif cfg["id"] == "optocoupler-module":
        _fix_optocoupler(cfg)
        _recenter()
    elif cfg["id"] == "usb-c-breakout":
        _fix_usb_c_breakout(cfg)
        _recenter()
    elif cfg["id"] == "breadboard-400-points":
        _fix_breadboard_400(cfg)
        _recenter()
    elif cfg["id"] == "tactile-switch-12mm":
        _fix_tactile_12(cfg)
        _recenter()
    elif cfg["id"] == "motor-mount-lbracket":
        _fix_lbracket(cfg)
        _recenter()
    elif cfg["id"].startswith("led-"):
        _fix_led(cfg)
    return None


def build_custom(cfg):
    """Full geometry for archetype == 'custom' models (build from K helpers)."""
    if cfg["id"] == "slide-switch-spdt":
        # Panel-mount SPDT slide switch: metal shell + slotted top with black
        # actuator + black base + 3 solder legs + threaded bushing with hex nut.
        w, d, h = cfg["bbox"]
        body_l, body_d, body_h = 14.4, 7.2, 5.6
        leg_h, plate_h = 3.2, 0.5
        body_z0 = leg_h + plate_h
        body_cx = -w / 2 + body_l / 2
        body_cz = body_z0 + body_h / 2
        shell = I.metal("SS_Shell")
        K.box("SS_Body", (body_l, body_d, body_h), (body_cx, 0, body_cz), shell, bevel=0.45)
        K.box("SS_Base", (body_l - 0.2, body_d - 0.2, plate_h), (body_cx, 0, leg_h + plate_h / 2),
              I.black("SS_Base"), bevel=0.15)
        # Top slide slot + actuator nub (moving part).
        K.box("SS_Slot", (8.4, 2.1, 0.12), (body_cx, 0, body_z0 + body_h + 0.01),
              I.dark("SS_Slot"), bevel=0.04)
        act_h = h - (body_z0 + body_h)
        K.box("ANIM_Armature_Slide", (4.2, 3.4, act_h), (body_cx - 2.2, 0, body_z0 + body_h + act_h / 2),
              I.black("SS_Nub"), bevel=0.4)
        # 3 solder legs in a row under the body.
        for k in range(3):
            K.box(f"SS_Leg_{k}", (1.5, 0.9, leg_h + 0.2), (body_cx - 4.0 + k * 4.0, 0, leg_h / 2 + 0.1),
                  I.metal("SS_Leg"), bevel=0.06)
        # Threaded bushing on the +X end with thread ridges and hex nut.
        bush_l = w / 2 - (body_cx + body_l / 2)
        bush_cx = w / 2 - bush_l / 2
        K.cyl("SS_Bushing", 2.1, bush_l, (bush_cx, 0, body_cz), I.steel("SS_Bushing"),
              rot=(0, 90, 0), verts=20, bevel=0.15)
        for k in range(5):
            K.ring(f"SS_Thread_{k}", 2.38, 2.0, 0.3, (body_cx + body_l / 2 + 0.65 + k * 0.68, 0, body_cz),
                   I.steel("SS_Thread"), rot=(0, 90, 0), verts=20)
        K.cyl("SS_Nut", 2.9, 0.9, (body_cx + body_l / 2 + 0.5, 0, body_cz), I.metal("SS_Nut"),
              rot=(0, 90, 0), verts=6, bevel=0.08)
        K.text("Mark_SPDT", "SPDT", 1.0, (body_cx + 3.6, -2.4, body_z0 + body_h + 0.03),
               I.M("Ink_#4B5563", "#4B5563", roughness=0.6), extrude=0.03, bold=True)
        return None
    raise NotImplementedError(f"build_custom not written for {cfg['id']}")
