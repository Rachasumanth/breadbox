"""Batch-local model tweaks (owned by this batch's sub-agent).

`apply(cfg)` runs after iot_kit.build(cfg) — rename/replace/adjust objects for
specific model ids. `build_custom(cfg)` supplies full geometry when a model's
archetype is "custom". Keep everything inside `assets/models3d/_batches/batch-18/`.
"""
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


def _fix_load_cell(cfg):
    w, d, h = cfg["bbox"]
    bar = _find("LC_Bar")
    bx, by, bz = bar.location.x / K.MM, bar.location.y / K.MM, bar.location.z / K.MM
    btop = bz + bar.dimensions.z / K.MM / 2.0
    # Purple ANIM_Sense slab covered the strain gauges; replace with a slim strip.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (w * 0.20, 1.4, 0.18), (bx, by, btop + 0.42),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.08)
    # Mounting holes were buried inside the bar (length h*0.75 < d); make them
    # through-holes along Y so they read as the real end mounting holes.
    _delete_prefixes(["LC_Hole_"])
    for sx in (-1, 1):
        K.cyl(f"LC_Hole_{sx}", 1.7, d + 1.0, (bx + sx * (w / 2 - 5.0), by, bz),
              I.dark("LC_Hole"), rot=(90, 0, 0), verts=18, bevel=0.1)


def _fix_ttp229(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb = _find("PCB")
    ptop = (pcb.location.z + pcb.dimensions.z / 2.0) / K.MM if pcb is not None else t
    # Giant purple slab covered the touch pads; use a slim strip in the empty
    # central band between the two pad rows.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (w * 0.42, 1.5, 0.18), (w * 0.10, 0, ptop + 0.10),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.08)
    # Controller chip sat on top of the lower pad row; move it into the central
    # band on the left so the pads stay clear.
    chip = _find("TTP229")
    if chip is not None:
        cx, cy = chip.location.x / K.MM, chip.location.y / K.MM
        _move(["TTP229"], dx=-w * 0.30 - cx, dy=0.0 - cy)


def _fix_keypad(cfg):
    w, d, h = cfg["bbox"]
    # Giant purple ANIM_Sense slab hid the 4 central keys; replace with a slim
    # strip on the front edge of the base.
    _delete_prefixes(["ANIM_Sense"])
    base = _find("KP_Base")
    btop = (base.location.z + base.dimensions.z / 2.0) / K.MM if base is not None else h * 0.5
    K.box("ANIM_Sense", (w * 0.55, 1.2, 0.15), (0, -d / 2 + 1.7, btop + 0.08),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.06)
    # Top-right key was labelled "*" instead of "#": rebuild its marking.
    key = _find("KP_Key_3_3")
    if key is not None:
        kx, ky = key.location.x / K.MM, key.location.y / K.MM
        ktop = (key.location.z + key.dimensions.z / 2.0) / K.MM
        for o in _model_objs():
            if o.name.startswith("Text_*") and o.location.x / K.MM > kx - 3.0 and o.location.y / K.MM > ky - 3.0:
                bpy.data.objects.remove(o, do_unlink=True)
        I.label("#", 2.2, kx, ky, ktop + 0.06, "#1A1A1A", bold=True)


def _fix_pi_camera(cfg):
    # Cyan slab sat on top of the lens and hid the glass; use a slim ring
    # around the lens base instead.
    _delete_prefixes(["ANIM_Sense"])
    lens = _find("CAM_Lens")
    if lens is not None:
        lx, ly = lens.location.x / K.MM, lens.location.y / K.MM
        lbase = (lens.location.z - lens.dimensions.z / 2.0) / K.MM
        lr = max(lens.dimensions.x, lens.dimensions.y) / K.MM / 2.0
        K.ring("ANIM_Sense", lr + 0.35, lr - 0.15, 0.25, (lx, ly, lbase + 0.125),
               I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), verts=32)


def _fix_sps30(cfg):
    w, d, h = cfg["bbox"]
    body = _find("Dust_Body")
    if body is None:
        return
    bx, by, bz = body.location.x / K.MM, body.location.y / K.MM, body.location.z / K.MM
    bw, bd, bh = (body.dimensions[i] / K.MM for i in range(3))
    btop = bz + bh / 2.0
    bfront = by - bd / 2.0
    # Side connector and front inlet ports were buried inside the housing.
    _delete_prefixes(["Dust_Socket", "Dust_Inlet_"])
    K.box("Dust_Socket", (1.8, 6.5, 3.6), (bx + bw / 2.0 + 0.2, by, bz + bh * 0.30),
          I.black("Socket_Black"), bevel=0.3)
    for k in range(3):
        K.cyl(f"Dust_Inlet_{k}", 1.25, 0.12, (bx - bw * 0.18, bfront - 0.03, bz + bh * (0.22 + k * 0.16)),
              I.dark("Inlet_Dark"), rot=(90, 0, 0), verts=16, bevel=0.0)


def _servo_relabel(marking):
    body = _find("Servo_Body")
    if body is None:
        return
    bx, by, bz = body.location.x / K.MM, body.location.y / K.MM, body.location.z / K.MM
    bd = body.dimensions.y / K.MM
    bh = body.dimensions.z / K.MM
    bb = bz - bh / 2.0
    _delete_prefixes(["Text_MG996R", "Text_MG90S", "Text_FS90R", "Text_DS3218"])
    I.label(marking, min(2.0, bd * 0.2), bx, by - bd / 2.0 - 0.05, bb + bh * 0.66,
            "#F0F0EA", rot=(90, 0, 0), extrude=0.04, bold=True)


def _fix_mg90s(cfg):
    _servo_relabel("MG90S")


def _fix_linear_actuator(cfg):
    # Big red slab on top of the tube; replace with a slim emissive band around
    # the barrel.
    _delete_prefixes(["ANIM_Sense"])
    body = _find("LA_Body")
    if body is not None:
        bx, by, bz = body.location.x / K.MM, body.location.y / K.MM, body.location.z / K.MM
        blen = body.dimensions.x / K.MM
        br = body.dimensions.z / K.MM / 2.0
        K.ring("ANIM_Sense", br + 0.18, br - 0.12, 3.2, (bx + blen * 0.26, by, bz),
               I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), rot=(0, 90, 0), verts=32)


def _fix_nema23(cfg):
    w, d, h = cfg["bbox"]
    body = _find("NEMA17_Body")
    face = _find("NEMA17_Face")
    if body is None or face is None:
        return
    bx, by, bz = body.location.x / K.MM, body.location.y / K.MM, body.location.z / K.MM
    bw, bd, bh = (body.dimensions[i] / K.MM for i in range(3))
    side_y = by - bd / 2.0
    # Connector was buried inside the body; put a 4-pin plug on the side face.
    _delete_prefixes(["NEMA_Connector", "NEMA_Pin_"])
    cz = bz - bh * 0.08
    K.box("NEMA_Connector", (10.6, 3.2, 4.6), (bx + bw * 0.26, side_y - 1.55, cz),
          I.white("NEMA_Plug"), bevel=0.3)
    for i in range(4):
        px = bx + bw * 0.26 - 3.81 + i * 2.54
        K.box(f"NEMA_Pin_{i}", (0.65, 3.4, 0.65), (px, side_y - 3.2 - 1.6, cz), I.metal(), bevel=0.05)
    # Shaft was short (height 5.8 mm under target); extend to the real 69.4 mm.
    shaft = _find("ANIM_Spin_Z_Shaft")
    if shaft is not None:
        bpy.data.objects.remove(shaft, do_unlink=True)
    face_top = face.location.z / K.MM + face.dimensions.z / K.MM / 2.0
    sb = face_top + 0.2
    sh = max(6.0, h - sb)
    K.cyl("ANIM_Spin_Z_Shaft", 2.5, sh, (bx, by, sb + sh / 2.0), I.metal("NEMA_Shaft"), verts=18, bevel=0.3)
    I.label("NEMA23", 2.4, bx - bw * 0.16, side_y - 0.05, bz + bh * 0.12,
            "#D0D0D0", rot=(90, 0, 0), bold=True)


def _scale_all(s, sy=None, sz=None):
    sy = s if sy is None else sy
    sz = s if sz is None else sz
    objs = [o for o in bpy.data.collections[K.MODEL_COLLECTION].objects if o.type == "MESH"]
    for o in objs:
        o.location.x *= s
        o.location.y *= sy
        o.location.z *= sz
        o.scale = (o.scale.x * s, o.scale.y * sy, o.scale.z * sz)


def _fix_motor_dc(cfg, fit_bbox=True):
    w, d, h = cfg["bbox"]
    body = _find("DC_Body")
    if body is None:
        return
    bx, by, bz = body.location.x / K.MM, body.location.y / K.MM, body.location.z / K.MM
    blen = body.dimensions.x / K.MM
    br = body.dimensions.z / K.MM / 2.0
    # Black band ring covered nearly the whole motor can; keep only a slim stripe.
    _delete_prefixes(["DC_Band"])
    K.ring("DC_Band", br + 0.15, br - 0.08, min(1.6, blen * 0.16), (bx - blen * 0.22, by, bz),
           I.M("DC_Band", "#1A1A1A", roughness=0.5), rot=(0, 90, 0), verts=30)
    # Red slab on top of the can -> slim ring around the can.
    _delete_prefixes(["ANIM_Sense"])
    K.ring("ANIM_Sense", br + 0.2, br - 0.1, min(1.6, blen * 0.14), (bx + blen * 0.12, by, bz),
           I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), rot=(0, 90, 0), verts=30)
    if fit_bbox:
        bpy.context.view_layer.update()
        objs = [o for o in bpy_objs() if o.type == "MESH"]
        mn, mx = K._scene_bbox(objs)
        bw, bd, bh = (mx.x - mn.x) / K.MM, (mx.y - mn.y) / K.MM, (mx.z - mn.z) / K.MM
        s = min(w / bw, d / bd, h / bh)
        if abs(s - 1.0) > 0.03:
            _scale_all(s)


def bpy_objs():
    return list(bpy.data.collections[K.MODEL_COLLECTION].objects)


def _fix_37d(cfg):
    # Rebuild: previous build had a black band hiding the silver can, a red slab,
    # no gearbox, a detached encoder disc and a floating solder tab.
    _delete(lambda n: True)
    metal = I.M("DC_Metal", "#B8BDC4", metallic=0.9, roughness=0.35)
    darkm = I.M("DC_Band", "#1A1A1A", roughness=0.5)
    redm = I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45)
    axis_z = 17.5
    # Gearbox (front, +X) and silver motor can
    K.box("DC_Gearbox", (12.0, 33.0, 35.0), (15.0, 0, axis_z), I.steel("DC_Gear"), bevel=0.9)
    K.cyl("DC_Body", 14.2, 34.0, (-8.0, 0, axis_z), metal, rot=(0, 90, 0), verts=36, bevel=0.5)
    K.ring("DC_Band", 14.32, 14.08, 2.0, (-14.0, 0, axis_z), darkm, rot=(0, 90, 0), verts=36)
    K.ring("ANIM_Sense", 14.38, 14.05, 2.4, (-4.0, 0, axis_z), redm, rot=(0, 90, 0), verts=36)
    # Output shaft
    K.cyl("DC_Shaft", 3.0, 9.0, (25.5, 0, axis_z), I.metal("DC_Shaft"), rot=(0, 90, 0), verts=20, bevel=0.15)
    # Rear encoder PCB + magnetic/optical disc
    K.box("Enc_PCB", (1.6, 22.0, 22.0), (-29.0, 0, axis_z), I.pcb_mat(I.PCB_GREEN), bevel=0.25)
    K.cyl("Enc_Disc", 9.0, 1.2, (-27.6, 0, axis_z), I.black("DC_Enc"), rot=(0, 90, 0), verts=28)
    K.cyl("ANIM_Spin_X_Enc_Mark", 3.0, 1.4, (-27.6, 0, axis_z), I.gold("Enc_Mark"), rot=(0, 90, 0), verts=14)
    # 6-pin encoder connector on top of the can near the rear
    K.box("Enc_Connector", (5.5, 13.0, 4.5), (-21.0, 0, 32.9), I.white("Enc_Plug"), bevel=0.4)
    for i in range(6):
        K.box(f"Enc_Slot_{i}", (3.6, 1.0, 0.16), (-21.0, -4.5 + i * 1.8, 35.18),
              I.dark("Enc_Slot"), bevel=0.02)
    I.label("37D", 3.2, -8.0, -14.25, axis_z, "#D0D0D0", rot=(90, 0, 0), bold=True)


def _fix_775(cfg):
    # Rebuild: previous build hid the can under a black band, had a red slab
    # and a floating solder tab, and was undersized along X.
    _delete(lambda n: True)
    metal = I.M("DC_Metal", "#B8BDC4", metallic=0.9, roughness=0.35)
    endm = I.steel("DC_EndBell")
    cz = 19.6
    r = 19.4
    K.cyl("DC_Body", r, 39.0, (-4.5, 0, cz), metal, rot=(0, 90, 0), verts=36, bevel=0.5)
    K.cyl("DC_RearCap", r + 0.1, 2.2, (-24.8, 0, cz), endm, rot=(0, 90, 0), verts=36, bevel=0.4)
    K.cyl("DC_FrontCap", r + 0.1, 2.4, (15.5, 0, cz), endm, rot=(0, 90, 0), verts=36, bevel=0.4)
    K.cyl("DC_Shaft", 2.5, 12.0, (22.7, 0, cz), I.metal("DC_Shaft"), rot=(0, 90, 0), verts=18, bevel=0.12)
    K.ring("DC_Band", r + 0.12, r - 0.1, 2.6, (-13.0, 0, cz),
           I.M("DC_Band", "#1A1A1A", roughness=0.5), rot=(0, 90, 0), verts=36)
    K.ring("ANIM_Sense", r + 0.18, r - 0.12, 2.4, (-3.0, 0, cz),
           I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), rot=(0, 90, 0), verts=36)
    for sy in (-1, 1):
        K.box(f"DC_Tab_{sy}", (2.4, 2.4, 4.2), (-19.0, sy * 4.2, cz + r + 0.6),
              I.gold("DC_Tab"), bevel=0.15)
    I.label("775", 4.0, -7.0, -r - 0.06, cz, "#D0D0D0", rot=(90, 0, 0), bold=True)


def _fix_130(cfg):
    # Rebuild: previous build hid the can under a black band, had a red slab
    # and a floating solder tab; 130 motors have a white rear plastic cap.
    _delete(lambda n: True)
    metal = I.M("DC_Metal", "#B8BDC4", metallic=0.9, roughness=0.35)
    cz = 9.0
    r = 8.5
    K.cyl("DC_Body", r, 12.4, (-2.0, 0, cz), metal, rot=(0, 90, 0), verts=32, bevel=0.4)
    K.cyl("DC_RearCap", r - 0.05, 2.0, (-9.2, 0, cz), I.white("DC_PlasticCap"), rot=(0, 90, 0), verts=32, bevel=0.3)
    K.cyl("DC_FrontCap", r + 0.05, 1.4, (4.8, 0, cz), I.steel("DC_EndBell"), rot=(0, 90, 0), verts=32, bevel=0.3)
    K.cyl("DC_Shaft", 1.2, 4.6, (7.7, 0, cz), I.metal("DC_Shaft"), rot=(0, 90, 0), verts=14, bevel=0.08)
    K.ring("ANIM_Sense", r + 0.16, r - 0.1, 1.6, (1.4, 0, cz),
           I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), rot=(0, 90, 0), verts=32)
    for sy in (-1, 1):
        K.box(f"DC_Tab_{sy}", (2.4, 1.2, 1.4), (-10.9, sy * 2.6, cz + 2.0),
              I.gold("DC_Tab"), bevel=0.12)
    I.label("130", 2.2, -4.2, -r - 0.05, cz, "#D0D0D0", rot=(90, 0, 0), bold=True)


def _fix_bldc(cfg):
    bell = _find("BLDC_Bell")
    stator = _find("BLDC_Stator")
    if bell is None:
        return
    bx, by, bz = bell.location.x / K.MM, bell.location.y / K.MM, bell.location.z / K.MM
    br = max(bell.dimensions.x, bell.dimensions.y) / K.MM / 2.0
    btop = bz + bell.dimensions.z / K.MM / 2.0
    # Sense slab floated above the bell -> slim ring around the shaft base.
    _delete_prefixes(["ANIM_Sense"])
    K.ring("ANIM_Sense", 4.6, 3.4, 0.35, (bx, by, btop + 0.18),
           I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), verts=28)
    # Vents were buried inside the bell; put dark cooling slots on the top face.
    _delete_prefixes(["BLDC_Vent_"])
    for k in range(8):
        ang = k * math.pi / 4
        cx = bx + math.cos(ang) * br * 0.62
        cy = by + math.sin(ang) * br * 0.62
        K.box(f"BLDC_Vent_{k}", (br * 0.34, 1.5, 0.22), (cx, cy, btop + 0.02),
              I.dark("BLDC_Vent"), rot=(0, 0, math.degrees(ang)), bevel=0.08)
    # Spin indicator was buried too; place a visible gold bar on top of the bell.
    _delete_prefixes(["ANIM_Spin_Z_BLDC_Bell"])
    K.box("ANIM_Spin_Z_BLDC_Bell", (3.2, 1.2, 0.28), (bx + br * 0.36, by, btop + 0.16),
          I.gold("Spin_Mark3"), bevel=0.06)
    # Wires started in mid-air outside the stator; re-route from the stator body.
    _delete_prefixes(["BLDC_Wire_"])
    for k in range(3):
        ang = k * 2 * math.pi / 3 - math.pi / 2
        ca, sa = math.cos(ang), math.sin(ang)
        I.wire(f"BLDC_Wire_{k}",
               [(ca * 8.0, sa * 8.0, 4.2), (ca * 14.5, sa * 14.5, 2.4), (ca * 19.5, sa * 19.5, 1.2)],
               radius=0.65, color=["#D4A437", "#D22B2B", "#1A1A1A"][k])


def _fix_esc30(cfg):
    shrink = _find("ESC_Shrink")
    if shrink is None:
        return
    sx, sy, sz = shrink.location.x / K.MM, shrink.location.y / K.MM, shrink.location.z / K.MM
    sw, sd, sh = (shrink.dimensions[i] / K.MM for i in range(3))
    top = sz + sh / 2.0
    # Red slab -> slim strip along the front edge.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (sw * 0.45, 1.2, 0.16), (sx, sy - sd * 0.38, top + 0.09),
          I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), bevel=0.06)
    # Signal header was buried mid-board under the heatshrink; rebuild at the edge.
    _delete_prefixes(["ESC_Sig"])
    xs = [-2.54, 0.0, 2.54]
    I.header("ESC_Sig", xs, sy - sd / 2.0 + 2.2, top, pin_h=4.2, base_h=2.0, base_size=2.3)
    for i, pid in enumerate(["S", "+", "-"]):
        I.label(pid, 0.85, sx + xs[i], sy - sd / 2.0 + 4.2, top + 0.06, name=f"ESCL_{i}")
    # Motor and battery wires were buried under the heatshrink; re-route so they
    # visibly exit both ends.
    _delete_prefixes(["ESC_MotorWire_", "ESC_BatWire_"])
    for k in range(3):
        y0 = -3.0 + k * 3.0
        I.wire(f"ESC_MotorWire_{k}",
               [(sx + sw * 0.28, y0, top - 1.6), (sx + sw / 2 + 0.8, y0, 4.2),
                (sx + sw / 2 + 3.4, y0 * 1.1, 3.0)],
               radius=0.8, color=["#D4A437", "#D22B2B", "#1A1A1A"][k])
    for sy2 in (-1, 1):
        I.wire(f"ESC_BatWire_{sy2}",
               [(sx - sw * 0.28, sy2 * 2.2, top - 1.6), (sx - sw / 2 - 0.8, sy2 * 2.8, 4.2),
                (sx - sw / 2 - 3.4, sy2 * 3.4, 3.0)],
               radius=1.0, color="#D22B2B" if sy2 < 0 else "#1A1A1A")


def _fix_coin_vibe(cfg):
    # Rebuild: previous build stood the coin motor on edge (axis Y) like a wheel.
    # Real coin vibration motors are flat pancakes with an adhesive pad.
    _delete(lambda n: True)
    w, d, h = cfg["bbox"]
    K.box("VC_Pad", (w * 0.88, d * 0.88, 0.6), (0, 0, 0.3), I.M("VC_Pad", "#E8E8E8", roughness=0.85), bevel=0.15)
    z0 = 0.6
    K.cyl("VC_Motor", 5.8, 3.4, (0, 0, z0 + 1.7),
          I.M("VC_Metal", "#B8BDC4", metallic=0.9, roughness=0.3), verts=36, bevel=0.5)
    K.ring("VC_Rim", 5.85, 5.25, 0.28, (0, 0, z0 + 3.4 + 0.04),
           I.M("VC_Rim", "#20242A", roughness=0.5), verts=36)
    K.cyl("ANIM_Spin_Z_Eccentric", 3.0, 0.6, (1.6, 0, z0 + 3.4 + 0.36),
          I.gold("VC_Ecc"), verts=24, bevel=0.15)
    for sy, col in ((1, "#D22B2B"), (-1, "#1A1A1A")):
        I.wire(f"VC_Lead_{sy}",
               [(sy * 2.2, 5.2, z0 + 1.2), (sy * 3.0, 8.6, 1.5), (sy * 3.6, 12.2, 1.0)],
               radius=0.45, color=col)


def _fix_solenoid_valve(cfg):
    # Rebuild: previous build put the black coil under the brass body like a
    # stand and half-buried the sense slab in the barrel.
    _delete(lambda n: True)
    brass = I.M("SV_Brass", "#B08D57", metallic=0.9, roughness=0.35)
    thread = I.M("SV_Thread", "#9A7A45", metallic=0.9, roughness=0.5)
    cz = 16.5
    K.cyl("SV_Body", 13.5, 44.0, (0, 0, cz), brass, rot=(0, 90, 0), verts=32, bevel=0.6)
    for sx in (-1, 1):
        K.cyl(f"SV_Port_{sx}", 14.2, 8.0, (sx * 26.0, 0, cz), thread, rot=(0, 90, 0), verts=28, bevel=0.3)
        K.ring(f"SV_Nut_{sx}", 16.5, 14.0, 4.5, (sx * 20.0, 0, cz), I.steel("SV_Nut"),
               rot=(0, 90, 0), verts=6)
    K.box("SV_Coil", (24.0, 30.0, 16.0), (0, 0, 36.5),
          I.M("SV_Coil", "#14161C", roughness=0.6), bevel=1.2)
    K.cyl("SV_Post", 3.4, 3.0, (0, 0, 45.7), I.steel("SV_Post"), verts=20, bevel=0.3)
    K.box("ANIM_Sense", (18.0, 1.4, 0.16), (0, -11.5, 44.59),
          I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), bevel=0.06)
    K.box("ANIM_Armature_SV_Coil", (5.0, 1.6, 0.5), (0, 8.5, 44.7),
          I.gold("SV_Move"), bevel=0.1)
    I.label("12V", 2.6, 0, -15.06, 36.5, "#D0D0D0", rot=(90, 0, 0), bold=True)
    for sx, col in ((-1, "#D22B2B"), (1, "#1A1A1A")):
        I.wire(f"SV_Wire_{sx}",
               [(sx * 2.5, -15.0, 32.0), (sx * 3.5, -24.0, 22.0),
                (sx * 4.5, -34.0, 10.0), (sx * 5.0, -40.0, 3.0)],
               radius=0.75, color=col)


def _fix_peristaltic(cfg):
    # Rebuild: previous head was a long barrel with radial tube stubs, cyan slab
    # on top and buried spin mark; real pump has a round head with tube wrap.
    _delete(lambda n: True)
    cz = 13.5
    metal = I.M("Per_Metal", "#B8BDC4", metallic=0.9, roughness=0.35)
    darkm = I.M("Per_Head", "#14161C", roughness=0.55)
    # Motor can + rear end cap
    K.cyl("Per_Motor", 9.5, 32.0, (-13.0, 0, cz), metal, rot=(0, 90, 0), verts=32, bevel=0.5)
    K.cyl("Per_MotorCap", 9.6, 2.0, (-29.0, 0, cz), I.steel("Per_Cap"), rot=(0, 90, 0), verts=32, bevel=0.3)
    # Pump head (round, front) + hub
    K.cyl("Per_Head", 11.8, 22.0, (14.0, 0, cz), darkm, rot=(0, 90, 0), verts=40, bevel=1.2)
    K.cyl("Per_Hub", 4.2, 2.0, (25.5, 0, cz), I.steel("Per_Hub"), rot=(0, 90, 0), verts=24, bevel=0.3)
    K.cyl("ANIM_Spin_X_Per_Head", 1.8, 0.5, (26.65, 0, cz), I.gold("Spin_Mark4"), rot=(0, 90, 0), verts=14)
    # Slim cyan sense band around the rear of the head
    K.ring("ANIM_Sense", 11.95, 11.65, 1.6, (5.5, 0, cz),
           I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), rot=(0, 90, 0), verts=40)
    # White silicone tube wrapping over the head
    R = 13.0
    pts = []
    for i in range(11):
        ang = math.radians(190.0 - i * 20.0)
        pts.append((14.0, R * math.cos(ang), cz + R * math.sin(ang)))
    tube = [(14.0, -13.1, 5.5)] + pts + [(14.0, 13.1, 5.5)]
    I.wire("Per_Tube", tube, radius=1.4, color="#E8E6E0")
    # Mounting feet
    K.box("Per_FootHead", (24.0, 20.0, 2.0), (12.0, 0, 1.0), darkm, bevel=0.3)
    K.box("Per_FootMotor", (10.0, 14.0, 4.5), (-20.0, 0, 2.25), darkm, bevel=0.3)
    # Leads from the motor rear
    for sy, col in ((-1, "#D22B2B"), (1, "#1A1A1A")):
        I.wire(f"Per_Wire_{sy}",
               [(-29.0, sy * 2.2, cz), (-31.2, sy * 2.8, 8.0), (-33.0, sy * 3.4, 2.5)],
               radius=0.6, color=col)
    I.label("12V", 2.4, -13.0, -9.56, cz, "#30343A", rot=(90, 0, 0), bold=True)


def _fix_submersible(cfg):
    body = _find("Pump_Body")
    if body is None:
        return
    bx, by, bz = body.location.x / K.MM, body.location.y / K.MM, body.location.z / K.MM
    blen = body.dimensions.x / K.MM
    br = max(body.dimensions.y, body.dimensions.z) / K.MM / 2.0
    # Sense box poked through the body top as an odd white oval; use a slim band.
    _delete_prefixes(["ANIM_Sense"])
    K.ring("ANIM_Sense", br + 0.12, br - 0.15, 2.2, (bx + blen * 0.30, by, bz),
           I.M("ANIM_Sense_Mat", "#38BDF8", roughness=0.45), rot=(0, 90, 0), verts=36)
    # Base was a floating disc below the body; widen and raise it to cradle the body.
    _delete_prefixes(["Pump_Base"])
    K.cyl("Pump_Base", 22.0, 4.6, (bx, by, 2.3), I.black("Pump_Base"), verts=40, bevel=0.5)
    # Longer nozzle with a collar so it reads clearly.
    _delete_prefixes(["Pump_Nozzle", "Pump_Collar"])
    K.cyl("Pump_Nozzle", 5.85, 16.0, (24.5, 0, 27.9),
          I.M("Pump_Nozzle", "#D7DCE2", roughness=0.35), rot=(0, 90, 0), verts=28, bevel=0.4)
    K.ring("Pump_Collar", 7.2, 5.7, 2.2, (17.6, 0, 27.9),
           I.M("Pump_Nozzle", "#D7DCE2", roughness=0.35), rot=(0, 90, 0), verts=28)
    # Replace short buried leads/connector with a proper top-exit cable.
    _delete_prefixes(["Pump_Wire_", "Pump_Connector"])
    K.cyl("Pump_CableSeal", 2.8, 2.4, (bx - 6.5, 0, bz + br - 0.2),
          I.dark("Pump_Seal"), verts=16, bevel=0.4)
    I.wire("Pump_Cable",
           [(bx - 6.5, 0, bz + br + 0.6), (bx - 11.0, 0, 43.5),
            (bx - 18.0, 0, 43.5), (bx - 24.0, 0, 38.0)],
           radius=1.1, color="#1A1A1A")
    I.label("12V", 2.6, bx, by - br - 0.05, bz, "#E8EEF8", rot=(90, 0, 0), bold=True)


def _fix_air_pump(cfg):
    body = _find("AP_Body")
    top = _find("AP_Top")
    if body is None:
        return
    bx, by, bz = body.location.x / K.MM, body.location.y / K.MM, body.location.z / K.MM
    bw, bd, bh = (body.dimensions[i] / K.MM for i in range(3))
    bfront = by - bd / 2.0
    btop = bz + bh / 2.0
    # Nozzles only poked 0.5 mm out; rebuild as clear protruding brass ports.
    _delete_prefixes(["AP_Nozzle_"])
    for sx in (-1, 1):
        nx = bx + sx * bw * 0.20
        nz = bz + bh * 0.24
        K.cyl(f"AP_Nozzle_{sx}", 1.6, 7.5, (nx, bfront - 2.4, nz),
              I.M("AP_Nozzle", "#B08D57", metallic=0.85, roughness=0.4),
              rot=(-90, 0, 0), verts=16, bevel=0.2)
        K.ring(f"AP_Barb_{sx}", 2.1, 1.5, 1.0, (nx, bfront - 5.2, nz),
               I.M("AP_Nozzle", "#B08D57", metallic=0.85, roughness=0.4),
               rot=(-90, 0, 0), verts=16)
    # Sense slab on the lid -> slim cyan strip at the lid's front edge.
    _delete_prefixes(["ANIM_Sense"])
    ttop = (top.location.z + top.dimensions.z / 2.0) / K.MM if top is not None else btop
    K.box("ANIM_Sense", (bw * 0.36, 1.4, 0.16), (bx, by - bd * 0.30, ttop + 0.09),
          I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), bevel=0.06)
    # Re-route the power leads out of the right side with a visible stub.
    _delete_prefixes(["AP_Wire_"])
    for sy, col in ((-1, "#D22B2B"), (1, "#1A1A1A")):
        I.wire(f"AP_Wire_{sy}",
               [(bx + bw / 2 - 1.5, sy * 2.6, 7.0), (bx + bw / 2 + 1.5, sy * 3.0, 4.5),
                (bx + bw / 2 + 4.5, sy * 3.4, 2.2)],
               radius=0.65, color=col)
    I.label("12V", 3.0, bx - bw * 0.27, by + bd * 0.02, ttop + 0.06, "#D0D0D0", bold=True)


def _fix_fan40(cfg):
    # Rebuild: previous "vent" was a solid dark cylinder that buried the hub and
    # blades; cyan slab sat on top.
    _delete(lambda n: True)
    w, d, h = cfg["bbox"]
    frame_m = I.M("Fan_Black", "#14161C", roughness=0.6)
    frame = K.box("Fan_Frame", (w, d, h), (0, 0, h / 2.0), frame_m, bevel=1.2)
    K.hole(frame, 0.0, 0.0, 17.0, z_center=h / 2.0, depth=h + 4.0, verts=40)
    for sx in (-1, 1):
        for sy in (-1, 1):
            K.hole(frame, sx * (w / 2 - 3.4), sy * (d / 2 - 3.4), 1.6,
                   z_center=h / 2.0, depth=h + 4.0, verts=16)
    # Hub + 7 pitched blades
    hub_r = 6.4
    K.cyl("Fan_Hub", hub_r, 5.4, (0, 0, h / 2.0),
          I.M("Fan_Hub", "#20242A", roughness=0.5), verts=28, bevel=0.5)
    for k in range(7):
        ang = k * 2 * math.pi / 7
        cx, cy = math.cos(ang) * 9.6, math.sin(ang) * 9.6
        K.box(f"Fan_Blade_{k}", (11.2, 5.6, 0.7), (cx, cy, h / 2.0),
              I.M("Fan_Blade", "#2A3038", roughness=0.45),
              rot=(32, 0, math.degrees(ang)), bevel=0.25)
    # Hub sticker + visible gold spin mark
    K.cyl("Fan_HubLabel", 4.0, 0.3, (0, 0, h / 2.0 + 2.85),
          I.M("Fan_Label", "#D8DCE2", roughness=0.6), verts=24)
    K.box("ANIM_Spin_Z_Fan_Hub", (2.6, 1.0, 0.25), (1.2, 0, h / 2.0 + 3.1),
          I.gold("Spin_Mark5"), bevel=0.05)
    # Slim cyan sense strip on the top frame bar
    K.box("ANIM_Sense", (w * 0.28, 1.1, 0.14), (0, d / 2.0 - 1.55, h + 0.07),
          I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), bevel=0.05)
    I.label("12V", 1.25, 0, -d / 2.0 + 1.55, h + 0.05, "#D0D0D0", bold=True)
    # Lead exiting the right side
    I.wire("Fan_Lead", [(w / 2 - 1.0, 0, 4.2), (w / 2 + 1.8, 1.6, 3.6), (w / 2 + 4.0, 3.2, 2.6)],
           radius=0.65, color="#1A1A1A")


def _fix_peltier(cfg):
    w, d, h = cfg["bbox"]
    top = _find("Pelt_Top")
    ttop = (top.location.z + top.dimensions.z / 2.0) / K.MM if top is not None else h * 0.96
    # Blue slab covered the ceramic face and hid the TEC1-12706 marking.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (w * 0.42, 1.4, 0.14), (0, -d / 2 + 2.0, ttop + 0.07),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.05)


def _fix_laser(cfg):
    w, d, h = cfg["bbox"]
    barrel = _find("Laser_Barrel")
    if barrel is None:
        return
    bx, by, bz = barrel.location.x / K.MM, barrel.location.y / K.MM, barrel.location.z / K.MM
    blen = barrel.dimensions.x / K.MM
    br = max(barrel.dimensions.y, barrel.dimensions.z) / K.MM / 2.0
    # Red sense box wrapped the aperture like a block; use a slim ring near the front.
    _delete_prefixes(["ANIM_Sense"])
    K.ring("ANIM_Sense", br + 0.16, br - 0.1, 1.0, (bx + blen / 2.0 - 1.2, by, bz),
           I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), rot=(0, 90, 0), verts=28)
    # S/V/G labels were buried under the barrel; move them just behind the header.
    _delete_prefixes(["LL_"])
    xs = I.header_xs(3, w * 0.5, margin=2.0)
    for i, pid in enumerate(["S", "V", "G"]):
        I.label(pid, 0.65, xs[i], -3.0, 1.46, name=f"LL_{i}")
    # Fit the undersized build to the target bbox proportions.
    bpy.context.view_layer.update()
    objs = [o for o in bpy_objs() if o.type == "MESH"]
    mn, mx = K._scene_bbox(objs)
    bw, bd, bh = (mx.x - mn.x) / K.MM, (mx.y - mn.y) / K.MM, (mx.z - mn.z) / K.MM
    _scale_all(w / bw, d / bd, h / bh)


def _fix_relay_multi(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    n = cfg.get("relays", 2)
    pcb = _find("PCB")
    ptop = (pcb.location.z + pcb.dimensions.z / 2.0) / K.MM if pcb is not None else t
    # Red sense square sat on the top-right mounting hole / LED; use a slim strip.
    _delete_prefixes(["ANIM_Sense"])
    sw = min(16.0, w * 0.22)
    K.box("ANIM_Sense", (sw, 1.0, 0.14), (w * 0.24, d / 2.0 - 1.6, ptop + 0.07),
          I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), bevel=0.05)
    # Full-width terminal block covered the bottom corner mounting holes; narrow it.
    _delete_prefixes(["Relay_TERM"])
    pitch = max(5.0, (w - 16.0) / (n * 3))
    I.screw_terminal("Relay_TERM", 0, -d / 2.0 + 4.5, ptop, poles=n * 3, pitch=pitch,
                     height=9.5, depth=8.5)
    # Slightly taller relays/terminals to match the real ~19.4 mm module height.
    bpy.context.view_layer.update()
    objs = [o for o in bpy_objs() if o.type == "MESH"]
    mn, mx = K._scene_bbox(objs)
    bh = (mx.z - mn.z) / K.MM
    sz = h / bh
    if abs(sz - 1.0) > 0.03:
        _scale_all(1.0, 1.0, sz)


def _fix_ssr(cfg):
    w, d, h = cfg["bbox"]
    body = _find("SSR_Body")
    if body is None:
        return
    bx, by, bz = body.location.x / K.MM, body.location.y / K.MM, body.location.z / K.MM
    btop = bz + body.dimensions.z / K.MM / 2.0
    # Label plate, marking and terminal blocks were buried inside the body;
    # only the screw tops poked through, and the red slab covered the label.
    _delete_prefixes(["SSR_Label", "SSR_Screw_", "SSR_Term_", "Text_SSR", "ANIM_Sense"])
    K.box("SSR_Label", (w * 0.74, d * 0.44, 0.26), (bx, by, btop + 0.13),
          I.M("SSR_Label", "#E8E8E8", roughness=0.6), bevel=0.08)
    I.label("SSR-25DA", 3.0, bx, by + d * 0.06, btop + 0.29, "#1A1A1A", bold=True)
    I.label("3-32VDC 24-380VAC", 1.25, bx, by - d * 0.08, btop + 0.29, "#1A1A1A")
    brass = I.M("SSR_Term", "#B08D57", metallic=0.9, roughness=0.4)
    for k in range(4):
        tx = bx - w * 0.30 + k * w * 0.20
        ty = by + d * 0.30
        K.box(f"SSR_Term_{k}", (4.6, 4.6, 2.4), (tx, ty, btop + 1.2), brass, bevel=0.4)
        K.cyl(f"SSR_Screw_{k}", 1.8, 1.0, (tx, ty, btop + 2.4 + 0.5), I.metal("SSR_Screw"), verts=18, bevel=0.2)
        K.box(f"SSR_Slot_{k}", (2.2, 0.4, 0.12), (tx, ty, btop + 2.4 + 1.06), I.dark("SSR_Slot"),
              rot=(0, 0, 25 + k * 35), bevel=0.0)
    # Slim red sense strip at the front of the top face
    K.box("ANIM_Sense", (w * 0.34, 1.1, 0.14), (bx, by - d * 0.40, btop + 0.07),
          I.M("ANIM_Sense_Mat", "#EF4444", roughness=0.45), bevel=0.05)


def _fix_stepstick(cfg, marking):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Wrong `A4988` marking on chip and board; replace with the variant name.
    _delete_prefixes(["Text_A4988", "Text_DRV8825", "Text_TMC2209", "A4988_Mark"])
    I.label(marking, 0.9, 5.5, 0.0, t + 0.08, "#C9CCD0", bold=True)
    # Trimpot overlapped the bottom-right header pin and corner hole; move it
    # into the clear left side between header rows.
    trim = _find("Trim")
    if trim is not None:
        tx, ty = trim.location.x / K.MM, trim.location.y / K.MM
        _move(["Trim"], dx=-5.7 - tx, dy=0.0 - ty)
    # Red LED sat on the top-right hole ring / header base; move into the clear.
    led = _find("ANIM_LED_Red")
    if led is not None:
        lx, ly = led.location.x / K.MM, led.location.y / K.MM
        _move(["ANIM_LED_Red"], dx=4.2 - lx, dy=3.5 - ly)


def _fix_mx1508(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb = _find("PCB")
    ptop = (pcb.location.z + pcb.dimensions.z / 2.0) / K.MM if pcb is not None else t
    # Builder drew two L9110 chips and L9110S markings; MX1508 is a single
    # 16-pin dual H-bridge chip with MX1508 marking.
    _delete_prefixes(["L9110_0", "L9110_1", "Text_L9110S", "L9110S_Mark"])
    I.chip("MX1508", 7.2, 5.0, 1.5, 0, 0, ptop, label_text="MX1508", pins=16)
    I.label("MX1508", 1.15, 0, -d * 0.25, ptop + 0.08, "#F5F5F0", bold=True)
    # Green LED sat on the top-right hole ring; move it into the clear board area.
    led = _find("ANIM_LED_Green")
    if led is not None:
        lx, ly = led.location.x / K.MM, led.location.y / K.MM
        _move(["ANIM_LED_Green"], dx=6.3 - lx, dy=4.4 - ly)


def _fix_bts7960(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb = _find("PCB")
    ptop = (pcb.location.z + pcb.dimensions.z / 2.0) / K.MM if pcb is not None else t
    # Builder used a generic inductor block and a terminal hanging off the board.
    _delete_prefixes(["Inductor", "DriverIC", "PWR_TERM", "ANIM_Sense", "PinLabel_", "ANIM_LED_Green"])
    # Finned heatsink over the two BTS7960 half-bridges (left half)
    hs = I.M("BTS_Heatsink", "#181A1E", metallic=0.5, roughness=0.45)
    K.box("BTS_HS_Base", (34.0, 38.0, 2.5), (-14.0, 0, ptop + 1.25), hs, bevel=0.4)
    for k in range(6):
        fx = -28.0 + k * 5.6
        K.box(f"BTS_HS_Fin_{k}", (1.4, 36.0, 12.0), (fx, 0, ptop + 2.5 + 6.0), hs, bevel=0.2)
    # Two terminal blocks inside the left edge (power in + motor out)
    I.screw_terminal("PWR_TERM_A", -36.0, -14.0, ptop, poles=2, pitch=5.5, height=10.0, depth=8.5)
    I.screw_terminal("PWR_TERM_B", -36.0, 14.0, ptop, poles=2, pitch=5.5, height=10.0, depth=8.5)
    # Driver IC on the right half with marking
    I.chip("DriverIC", 7.0, 5.2, 1.6, 18.0, 9.5, ptop, label_text="BTS7960", pins=16)
    # Electrolytic capacitors
    for k, cx in enumerate((28.0, 35.0)):
        K.cyl(f"BTS_Cap_{k}", 3.2, 7.5, (cx, -10.0, ptop + 3.75),
              I.M("BTS_CapSleeve", "#1A2A4A", roughness=0.4), verts=24, bevel=0.3)
        K.cyl(f"BTS_CapTop_{k}", 3.0, 0.3, (cx, -10.0, ptop + 7.6),
              I.metal("BTS_CapTop"), verts=24)
    I.label("BTS7960", 2.2, 26.0, -19.0, ptop + 0.08, "#F5F5F0", bold=True)
    # 4-pin control header labels + slim orange sense strip at front edge
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(["RPWM", "LPWM", "R_EN", "L_EN"]):
        I.label(pid, 0.8, xs[i], d / 2.0 - 4.1, ptop + 0.08, name=f"PinLabel_{i}")
    K.box("ANIM_Sense", (w * 0.28, 1.2, 0.14), (10.0, -d / 2.0 + 1.7, ptop + 0.07),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.05)
    I.led_node("ANIM_LED_Green", 30.0, 12.0, ptop, "Green", "#22C55E", r=0.6, h=0.6)


def _fix_drv8871(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb = _find("PCB")
    ptop = (pcb.location.z + pcb.dimensions.z / 2.0) / K.MM if pcb is not None else t
    # Builder drew two L9110 chips and L9110S marking instead of DRV8871.
    _delete_prefixes(["L9110_0", "L9110_1", "Text_L9110S", "L9110S_Mark"])
    I.chip("DRV8871", 6.2, 5.0, 1.5, 0, 0, ptop, label_text="DRV8871", pins=16)
    I.label("DRV8871", 1.15, 0, -d * 0.26, ptop + 0.08, "#F5F5F0", bold=True)
    led = _find("ANIM_LED_Green")
    if led is not None:
        lx, ly = led.location.x / K.MM, led.location.y / K.MM
        _move(["ANIM_LED_Green"], dx=6.3 - lx, dy=4.2 - ly)


def _fix_l293d(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb = _find("PCB")
    ptop = (pcb.location.z + pcb.dimensions.z / 2.0) / K.MM if pcb is not None else t
    # Purple slab covered the L293D chip marking; slim strip on the right edge.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (1.1, d * 0.26, 0.14), (w / 2.0 - 2.0, 0.0, ptop + 0.07),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.05)
    # Rebuild the 4-pin header as a proper 6-pin logic header with labels.
    _delete_prefixes(["Header_", "PinLabel_"])
    xs = I.header_xs(6, w, margin=4.0)
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, d / 2.0 - 1.8, ptop, pin_h=pin_h)
    for i, pid in enumerate(["ENA", "IN1", "IN2", "IN3", "IN4", "ENB"]):
        I.label(pid, 0.8, xs[i], d / 2.0 - 4.1, ptop + 0.08, name=f"PinLabel_{i}")
    # Add the two 2-pole motor output screw terminals along the front edge.
    I.screw_terminal("MotorTerm_A", -12.0, -16.5, ptop, poles=2, pitch=4.2, height=8.5, depth=7.5)
    I.screw_terminal("MotorTerm_B", 12.0, -16.5, ptop, poles=2, pitch=4.2, height=8.5, depth=7.5)


def _fix_vnh2sp30(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    pcb = _find("PCB")
    ptop = (pcb.location.z + pcb.dimensions.z / 2.0) / K.MM if pcb is not None else t
    _delete_prefixes(["Inductor", "PWR_TERM", "ANIM_Sense", "PinLabel_", "ANIM_LED_Green"])
    # Finned heatsink over the VNH2SP30 power stage
    hs = I.M("VNH_Heatsink", "#181A1E", metallic=0.5, roughness=0.45)
    K.box("VNH_HS_Base", (26.0, 34.0, 2.5), (-12.0, 0, ptop + 1.25), hs, bevel=0.4)
    for k in range(5):
        fx = -23.0 + k * 5.5
        K.box(f"VNH_HS_Fin_{k}", (1.4, 32.0, 10.0), (fx, 0, ptop + 2.5 + 5.0), hs, bevel=0.2)
    # Two 2-pole screw terminals inside the front edge
    I.screw_terminal("PWR_TERM_A", -12.0, -22.0, ptop, poles=2, pitch=5.0, height=9.0, depth=8.0)
    I.screw_terminal("PWR_TERM_B", 12.0, -22.0, ptop, poles=2, pitch=5.0, height=9.0, depth=8.0)
    # Decoupling cap + board marking
    K.cyl("VNH_Cap", 3.2, 7.5, (26.0, -8.0, ptop + 3.75),
          I.M("VNH_CapSleeve", "#1A2A4A", roughness=0.4), verts=24, bevel=0.3)
    K.cyl("VNH_CapTop", 3.0, 0.3, (26.0, -8.0, ptop + 7.6), I.metal("VNH_CapTop"), verts=24)
    I.label("VNH2SP30", 2.0, 22.0, -15.0, ptop + 0.08, "#F5F5F0", bold=True)
    # Header labels
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(["INA", "INB", "PWM", "EN"]):
        I.label(pid, 0.8, xs[i], d / 2.0 - 4.1, ptop + 0.08, name=f"PinLabel_{i}")
    K.box("ANIM_Sense", (1.1, d * 0.26, 0.14), (w / 2.0 - 2.0, 4.0, ptop + 0.07),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.05)
    I.led_node("ANIM_LED_Green", 24.0, 12.0, ptop, "Green", "#22C55E", r=0.6, h=0.6)


def _i2c_breakout(cfg, back_labels, front_labels, chip_name, chip_w, chip_d, chip_pins,
                  marking, extra=None, mark_pos=(0, 3.9), mark_size=None):
    """Rebuild generic level-shifter board as a recognizable I2C breakout."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE), holes=True, holes_inset=2.2, hole_r=1.1)
    I.silk_border(w, d, t)
    pin_h = max(4.0, h - t - 2.0)
    # Back (+Y) header
    nb = len(back_labels)
    xsb = I.header_xs(nb, w, margin=3.0, spacing=2.54)
    yb = d / 2 - 1.8
    I.header("Header_B", xsb, yb, t, pin_h=pin_h)
    for i, pid in enumerate(back_labels):
        sz = 0.72 if len(pid) <= 3 else 0.58
        I.label(pid, sz, xsb[i], yb - 2.3, t + 0.08, name=f"PinLabel_B{i}")
    # Front (-Y) header
    nf = len(front_labels)
    xsf = I.header_xs(nf, w, margin=3.0, spacing=2.54)
    yf = -(d / 2 - 1.8)
    I.header("Header_F", xsf, yf, t, pin_h=pin_h)
    for i, pid in enumerate(front_labels):
        sz = 0.72 if len(pid) <= 3 else 0.55
        I.label(pid, sz, xsf[i], yf + 2.3, t + 0.08, name=f"PinLabel_F{i}")
    # Main IC
    I.chip(chip_name, chip_w, chip_d, 1.25, 0, 0.6, t, pins=chip_pins)
    msz = mark_size if mark_size is not None else min(1.9, w * 0.075)
    I.label(marking, msz, mark_pos[0], mark_pos[1], t + 0.08, "#F5F5F0", bold=True)
    # Small passives + status LED
    for k in range(3):
        K.box(f"SMD_{k}", (2.0, 1.1, 0.55), (-w * 0.36 + k * 2.4, 1.5, t + 0.28),
              I.black("Resistor_Black"), bevel=0.1)
    I.led_node("ANIM_LED_Green", w / 2 - 3.2, 3.3, t, "Green", "#22C55E", r=0.5, h=0.55)
    K.box("ANIM_Sense", (1.0, d * 0.24, 0.14), (-w / 2 + 2.0, 0.2, t + 0.07),
          I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.45), bevel=0.05)
    if extra is not None:
        extra(w, d, t)


def _fix_ads1115(cfg):
    _i2c_breakout(cfg, ["VDD", "GND", "SCL", "SDA", "ADDR", "ALRT"],
                  ["A0", "A1", "A2", "A3"], "ADS1115", 5.0, 3.2, 10, "ADS1115")


def _fix_pcf8591(cfg):
    def extra(w, d, t):
        I.trim_pot("AIN_Trim", w / 2 - 5.0, -1.6, t, size=4.0)
    _i2c_breakout(cfg, ["VCC", "GND", "SDA", "SCL"],
                  ["A0", "A1", "A2", "A3", "OUT"], "PCF8591", 5.6, 3.6, 16, "PCF8591",
                  extra=extra, mark_pos=(-6.2, -3.4), mark_size=1.15)


def _fix_pcf8574(cfg):
    _i2c_breakout(cfg, ["VCC", "GND", "SDA", "SCL"],
                  ["P0", "P1", "P2", "P3", "P4", "P5", "P6", "P7"],
                  "PCF8574", 5.6, 3.6, 16, "PCF8574",
                  mark_pos=(6.0, -2.6), mark_size=1.25)


def _fix_tca9548a(cfg):
    _i2c_breakout(cfg, ["VCC", "GND", "SDA", "SCL"],
                  ["CH0", "CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7"],
                  "TCA9548A", 5.8, 4.0, 24, "TCA9548A",
                  mark_pos=(6.3, -2.6), mark_size=1.05)


def _fix_mcp4725(cfg):
    _i2c_breakout(cfg, ["VCC", "GND", "SDA", "SCL"],
                  ["VOUT", "GND"], "MCP4725", 3.4, 2.8, 6, "MCP4725")


def _fix_mcp3008(cfg):
    """Rebuild as a DIP-16 ADC breakout: chip + 8 analog in + 8 power/SPI header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE), holes=True, holes_inset=2.2, hole_r=1.1)
    I.silk_border(w, d, t)
    pin_h = max(4.0, h - t - 2.0)
    I.chip("DIP_MCP3008", 18.5, 6.0, 3.6, 0, 0.3, t, label_text="MCP3008", pins=16)
    K.cyl("DIP_Dot", 0.55, 0.1, (-8.2, 0.3 - 2.1, t + 3.66), I.dark("Pin1_Dot"), verts=12)
    back = ["VDD", "VREF", "AGND", "CLK", "DOUT", "DIN", "CS", "DGND"]
    front = [f"CH{k}" for k in range(8)]
    xsb = I.header_xs(8, w, margin=4.0, spacing=2.54)
    yb = d / 2 - 1.8
    I.header("Header_B", xsb, yb, t, pin_h=pin_h)
    for i, pid in enumerate(back):
        I.label(pid, 0.55, xsb[i], yb - 2.2, t + 0.08, name=f"PinLabel_B{i}")
    xsf = I.header_xs(8, w, margin=4.0, spacing=2.54)
    yf = -(d / 2 - 1.8)
    I.header("Header_F", xsf, yf, t, pin_h=pin_h)
    for i, pid in enumerate(front):
        I.label(pid, 0.6, xsf[i], yf + 2.2, t + 0.08, name=f"PinLabel_F{i}")
    I.led_node("ANIM_LED_Green", w / 2 - 1.4, -d / 2 + 4.8, t, "Green", "#22C55E", r=0.5, h=0.55)
    K.box("ANIM_Sense", (1.0, d * 0.22, 0.14), (w / 2 - 2.0, 0.3, t + 0.07),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.05)


def _fix_pam8403(cfg):
    _i2c_breakout(cfg, ["VCC", "GND", "L", "R"],
                  ["LO+", "LO-", "RO+", "RO-"], "PAM8403", 5.6, 3.6, 16, "PAM8403",
                  mark_pos=(-6.4, -3.0), mark_size=1.1)


def _fix_max98357a(cfg):
    _i2c_breakout(cfg, ["LRC", "BCLK", "DIN", "GAIN", "SD", "GND", "VIN"],
                  ["SPK+", "SPK-"], "MAX98357", 4.6, 3.2, 16, "MAX98357A",
                  mark_pos=(-5.6, -2.6), mark_size=0.95)


def _fix_speaker(cfg):
    """Rebuild: previous puck had a purple slab hiding the cone/label and floating tabs."""
    w, d, h = cfg["bbox"]
    _delete(lambda n: True)
    r = min(w, d) / 2 - 0.2
    basket_m = I.M("Spk_Black", "#14161C", roughness=0.6)
    rim_m = I.M("Spk_Rim", "#262B32", roughness=0.5)
    cone_m = I.M("Spk_Cone", "#20242A", roughness=0.55)
    # Basket / magnet housing
    K.cyl("Spk_Basket", r - 0.1, 6.2, (0, 0, 3.1), basket_m, verts=40, bevel=0.7)
    # Outer mounting rim
    K.ring("Spk_Rim", r, r - 2.6, 2.0, (0, 0, 7.2), rim_m, verts=44)
    # Paper cone frustum + surround ring
    K.ring("Spk_Surround", r - 2.0, r - 4.2, 1.0, (0, 0, 8.35),
           I.M("Spk_Surround", "#101216", roughness=0.7), verts=44)
    K.cone("Spk_Cone", r - 4.4, 8.6, 4.9, (0, 0, 10.65), cone_m, verts=44, bevel=0.15)
    # Cone ribs for surface detail
    K.ring("Spk_Rib1", 13.9, 13.55, 0.22, (0, 0, 10.05), I.M("Spk_Rib", "#14171C", roughness=0.6), verts=40)
    K.ring("Spk_Rib2", 11.4, 11.1, 0.22, (0, 0, 11.45), I.M("Spk_Rib", "#14171C", roughness=0.6), verts=40)
    # Dust cap (centre dome)
    K.cyl("Spk_Dust", 4.4, 1.1, (0, 0, 13.0),
          I.M("Spk_Dust", "#2E333B", roughness=0.35), verts=32, bevel=0.45)
    # Solder terminals on the rim
    for k, sx in enumerate((-1, 1)):
        K.box(f"Spk_TabBase_{k}", (3.2, 2.4, 0.4), (sx * 6.4, -16.4, 8.35),
              I.dark("Spk_TabBase"), bevel=0.1)
        K.box(f"Spk_Tab_{k}", (2.0, 1.4, 0.5), (sx * 6.4, -16.4, 8.65),
              I.metal("Spk_Tab"), bevel=0.08)
        K.cyl(f"Spk_Pad_{k}", 0.65, 0.15, (sx * 6.4, -16.4, 8.92),
              I.gold("Spk_Pad"), verts=14)
    # Rear/side rating label plate
    K.box("Spk_Label", (10.5, 0.5, 2.8), (0, -(r - 0.05), 3.2),
          I.M("Spk_Label", "#E8E8E2", roughness=0.6), bevel=0.1)
    I.label("8R 0.5W", 1.4, 0, -(r + 0.18), 3.2, "#1A1A1A", rot=(90, 0, 0), bold=True)
    # Slim purple sense strip on rim top
    K.box("ANIM_Sense", (5.0, 1.0, 0.14), (0, r - 1.5, 8.27),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.05)


def _fix_oled_13(cfg):
    w, d, h = cfg["bbox"]
    t = 1.4
    # Light-blue sense slab covered the display active area.
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (1.0, d * 0.24, 0.14), (-w / 2 + 1.9, 0, t + 0.07),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.05)
    # Replace generic P1..P4 header labels with the real I2C pinout.
    _delete_prefixes(["PinLabel_"])
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(["GND", "VCC", "SCL", "SDA"]):
        I.label(pid, 0.78, xs[i], d / 2 - 4.1, t + 0.08, name=f"PinLabel_{i}")
    # Board marking on the lower silkscreen strip
    I.label("1.3 OLED", 1.35, 0, -d / 2 + 2.3, t + 0.08, "#F5F5F0", bold=True)


def _fix_oled_091(cfg):
    """Rebuild: glass covered pin labels, sense slab hid the screen, header overlapped glass."""
    w, d, h = cfg["bbox"]
    t = 1.4
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE), holes=False)
    I.silk_border(w, d, t)
    # Glass panel shifted left to leave a header bay on the right end
    gw, gd = 25.0, 6.6
    gx, gy = -4.7, -0.4
    K.box("OLED_Glass", (gw, gd, 2.0), (gx, gy, t + 1.0),
          I.M("OLED_Glass", "#0A0E14", roughness=0.3), bevel=0.15)
    I.screen_plane("ANIM_Screen", gw * 0.92, gd * 0.84, gx, gy, t + 2.06, color="#0D1420")
    # 4-pin I2C header on the right bay
    xs = [13.2 - 3.81, 13.2 - 1.27, 13.2 + 1.27, 13.2 + 3.81]
    yh = d / 2 - 1.9
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, yh, t, pin_h=pin_h)
    for i, pid in enumerate(["GND", "VCC", "SCL", "SDA"]):
        I.label(pid, 0.72, xs[i], yh - 2.35, t + 0.08, name=f"PinLabel_{i}")
    I.chip("OLED_Driver", 3.2, 2.6, 0.8, 13.2, -3.9, t, label_text="SSD1306", pins=8)
    I.label("0.91 OLED", 0.95, 13.2, -0.8, t + 0.08, "#F5F5F0", bold=True)
    I.led_node("ANIM_LED_Green", w / 2 - 2.4, -d / 2 + 1.7, t, "Green", "#22C55E", r=0.4, h=0.45)
    K.box("ANIM_Sense", (4.0, 0.9, 0.14), (gx, -d / 2 + 1.2, t + 0.07),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.05)


def _fix_oled_242(cfg):
    w, d, h = cfg["bbox"]
    t = 1.4
    _delete_prefixes(["ANIM_Sense"])
    K.box("ANIM_Sense", (1.0, d * 0.24, 0.14), (-w / 2 + 1.9, 0, t + 0.07),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.05)
    _delete_prefixes(["PinLabel_"])
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(["GND", "VCC", "SCL", "SDA"]):
        I.label(pid, 0.78, xs[i], d / 2 - 4.1, t + 0.08, name=f"PinLabel_{i}")
    I.label("2.42 OLED", 1.4, 0, -d / 2 + 2.3, t + 0.08, "#F5F5F0", bold=True)


def _tft_rebuild(cfg, marking, frame_w, frame_d, cy=0.0, mark_y=None):
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["TFT_Frame", "ANIM_Screen", "Text_ILI9341", "Text_ST7789", "Text_ST7735",
                      "Text_ILI9488"])
    K.box("TFT_Frame", (frame_w, frame_d, 4.0), (0, cy, t + 2.0),
          I.dark("TFT_Dark"), bevel=0.8)
    I.screen_plane("ANIM_Screen", frame_w * 0.9, frame_d * 0.84, 0, cy, t + 4.05, color="#0B1220")
    my = mark_y if mark_y is not None else -d / 2 + 2.2
    I.label(marking, 1.35, 0, my, t + 0.08, "#F5F5F0", bold=True)


def _fix_tft_114(cfg):
    _tft_rebuild(cfg, "ST7789 240x135", 32.0, 19.0, cy=0.0)


def _fix_tft_18(cfg):
    _tft_rebuild(cfg, "ST7735 128x160", 34.0, 24.0, cy=-0.5)


def _fix_tft_20(cfg):
    _tft_rebuild(cfg, "ST7789 240x320", 40.0, 30.0, cy=-1.0)


def _fix_tft_35(cfg):
    _tft_rebuild(cfg, "ILI9488 320x480", 70.0, 38.0, cy=-0.5)


def _fix_tft_round(cfg):
    """Rebuild: marking was buried under the bezel and only a 4-pin unlabelled header."""
    w, d, h = cfg["bbox"]
    t = 1.4
    _delete(lambda n: True)
    pcb_m = I.pcb_mat(cfg.get("color", "#14161C"))
    K.cyl("RT_PCB", 18.5, t, (0, 0.5, t / 2), pcb_m, verts=48, bevel=0.3)
    # Flat header tab protruding at the front edge
    K.box("RT_Tab", (22.0, 6.0, t - 0.02), (0, -16.5, (t - 0.02) / 2), pcb_m, bevel=0.2)
    # Round bezel + circular active screen
    K.cyl("RT_Bezel", 16.0, 1.8, (0, 1.5, t + 0.9), I.dark("RT_Bezel"), verts=48, bevel=0.6)
    K.cyl("ANIM_Screen", 14.5, 0.45, (0, 1.5, t + 2.05),
          I.M("ANIM_Screen_Mat", "#0A0F18", roughness=0.18, coat=0.6), verts=44, bevel=0.1)
    # 7-pin SPI header on the tab
    labels = ["VCC", "GND", "DIN", "CLK", "CS", "DC", "RST"]
    xs = [-7.62 + i * 2.54 for i in range(7)]
    yh = -16.5
    pin_h = max(4.0, h - t - 2.0)
    I.header("RT_Hdr", xs, yh, t, pin_h=pin_h)
    for i, pid in enumerate(labels):
        I.label(pid, 0.52, xs[i], -18.45, t + 0.08, name=f"PinLabel_{i}")
    I.label("GC9A01", 0.95, 0, 18.1, t + 0.08, "#F5F5F0", bold=True)


def _fix_epaper_154(cfg):
    """Rebuild: white sense slab hid the e-ink marks, panel covered holes, labels buried, only 4 unlabelled pins."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE))
    I.silk_border(w, d, t)
    # Square 1.54" 200x200 panel, clear of corner holes
    pw, pd = 24.0, 24.0
    cy = -1.0
    K.box("EP_Frame", (pw + 1.4, pd + 1.4, 1.6), (0, cy, t + 0.8),
          I.M("EP_Frame", "#B8BCC2", roughness=0.5), bevel=0.3)
    K.box("EP_Paper", (pw, pd, 0.5), (0, cy, t + 1.85),
          I.M("EP_Paper", "#E8E8E4", roughness=0.6), bevel=0.05)
    lengths = [0.62, 0.48, 0.55, 0.34]
    for k, ln in enumerate(lengths):
        y = cy - pd * 0.32 + k * pd * 0.19
        K.box(f"EP_Mark_{k}", (pw * ln, pd * 0.05, 0.08), (-pw * 0.38 + pw * ln / 2, y, t + 2.15),
              I.M("EP_Ink", "#1A1A1A", roughness=0.7), bevel=0.0)
    # 7-pin SPI header along +Y edge
    labels = ["VCC", "GND", "DIN", "CLK", "CS", "DC", "RST"]
    xs = [-7.62 + i * 2.54 for i in range(7)]
    yh = d / 2 - 1.4
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, yh, t, pin_h=pin_h)
    for i, pid in enumerate(labels):
        I.label(pid, 0.55, xs[i], yh - 1.65, t + 0.08, name=f"PinLabel_{i}")
    # Driver IC in right margin + board marking on bottom strip
    I.chip("EP_Driver", 4.0, 3.0, 1.0, 18.6, 2.2, t, label_text="1.54", pins=8)
    I.label("1.54 E-PAPER", 1.05, 0, -d / 2 + 1.25, t + 0.08, "#F5F5F0", bold=True)
    # Slim sense strip on right margin
    K.box("ANIM_Sense", (1.0, d * 0.20, 0.14), (w / 2 - 1.7, -2.6, t + 0.07),
          I.M("ANIM_Sense_Mat", "#E8E8E4", roughness=0.5), bevel=0.05)


def _epaper_rebuild(cfg, pw, pd, cy, marking, chip_xy, strip_y, strip_len):
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE))
    I.silk_border(w, d, t)
    K.box("EP_Frame", (pw + 1.4, pd + 1.4, 1.6), (0, cy, t + 0.8),
          I.M("EP_Frame", "#B8BCC2", roughness=0.5), bevel=0.3)
    K.box("EP_Paper", (pw, pd, 0.5), (0, cy, t + 1.85),
          I.M("EP_Paper", "#E8E8E4", roughness=0.6), bevel=0.05)
    lengths = [0.62, 0.48, 0.55, 0.34]
    for k, ln in enumerate(lengths):
        y = cy - pd * 0.32 + k * pd * 0.19
        K.box(f"EP_Mark_{k}", (pw * ln, pd * 0.045, 0.08), (-pw * 0.38 + pw * ln / 2, y, t + 2.15),
              I.M("EP_Ink", "#1A1A1A", roughness=0.7), bevel=0.0)
    labels = ["VCC", "GND", "DIN", "CLK", "CS", "DC", "RST"]
    xs = [-7.62 + i * 2.54 for i in range(7)]
    yh = d / 2 - 1.4
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, yh, t, pin_h=pin_h)
    lsz = 0.55 if w <= 66 else 0.7
    for i, pid in enumerate(labels):
        I.label(pid, lsz, xs[i], yh - 1.65 - (0.25 if w > 66 else 0.0), t + 0.08, name=f"PinLabel_{i}")
    cx, cyc = chip_xy
    I.chip("EP_Driver", 4.0, 3.0, 1.0, cx, cyc, t, label_text=marking.split()[0], pins=8)
    I.label(marking, 1.05 if w <= 66 else 1.7, 0, -d / 2 + 1.25, t + 0.08, "#F5F5F0", bold=True)
    K.box("ANIM_Sense", (1.0, strip_len, 0.14), (w / 2 - 1.7, strip_y, t + 0.07),
          I.M("ANIM_Sense_Mat", "#E8E8E4", roughness=0.5), bevel=0.05)


def _fix_epaper_213(cfg):
    _epaper_rebuild(cfg, 50.0, 24.4, -0.5, "2.13 E-PAPER", (28.8, 1.0), -3.0, 6.4)


def _fix_epaper_29(cfg):
    _epaper_rebuild(cfg, 70.0, 30.3, 0.0, "2.9 E-PAPER", (40.0, 0.0), -5.0, 10.0)


def _fix_epaper_42(cfg):
    _epaper_rebuild(cfg, 88.0, 66.0, -1.0, "4.2 E-PAPER", (53.0, 0.0), -8.0, 18.0)


def _fix_pcd8544(cfg):
    """Rebuild Nokia 5110 LCD: screen was covered by sense slab, frame overlapped holes, trim pot covered a hole, generic 4-pin header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE))
    I.silk_border(w, d, t)
    # Landscape 84x48 LCD with metal bezel, clear of corner holes
    gw, gd = 30.0, 17.2
    cy = 1.5
    K.box("GL_Frame", (gw + 4.0, gd + 4.0, 2.4), (0, cy, t + 1.2),
          I.M("GL_Bezel", "#9BA1A8", metallic=0.75, roughness=0.4), bevel=0.35)
    K.box("GL_Glass", (gw, gd, 0.8), (0, cy, t + 2.8),
          I.M("GL_Glass", "#2F4A36", roughness=0.35), bevel=0.1)
    I.screen_plane("ANIM_Screen", gw * 0.94, gd * 0.9, 0, cy, t + 3.22, color="#7A9A6A")
    # 7-pin SPI header
    labels = ["VCC", "GND", "DIN", "CLK", "CS", "DC", "RST"]
    xs = [-7.62 + i * 2.54 for i in range(7)]
    yh = d / 2 - 1.4
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, yh, t, pin_h=pin_h)
    for i, pid in enumerate(labels):
        I.label(pid, 0.55, xs[i], yh - 1.65, t + 0.08, name=f"PinLabel_{i}")
    I.label("NOKIA 5110", 1.25, 0, 12.9, t + 0.08, "#F5F5F0", bold=True)
    # Driver IC + contrast trimmer on the bottom strip, clear of holes
    I.chip("GL_IC", 5.0, 3.8, 1.0, -10.5, -16.4, t, label_text="PCD8544", pins=20)
    I.trim_pot("GL_Contrast", 4.6, -16.4, t, size=4.4)
    K.box("ANIM_Sense", (8.0, 0.9, 0.14), (0, -d / 2 + 1.2, t + 0.07),
          I.M("ANIM_Sense_Mat", "#7A9A6A", roughness=0.5), bevel=0.05)


def _fix_lcd12864(cfg):
    """Rebuild 12864 ST7920 LCD: screen covered by sense slab, frame over holes, trim pot over hole, 4-pin unlabelled header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE))
    I.silk_border(w, d, t)
    gw, gd = 58.0, 29.0
    cy = 0.0
    K.box("GL_Frame", (gw + 4.0, gd + 4.0, 2.8), (0, cy, t + 1.4),
          I.M("GL_Bezel", "#9BA1A8", metallic=0.75, roughness=0.4), bevel=0.4)
    K.box("GL_Glass", (gw, gd, 0.9), (0, cy, t + 3.25),
          I.M("GL_Glass", "#2F4A36", roughness=0.35), bevel=0.12)
    I.screen_plane("ANIM_Screen", gw * 0.94, gd * 0.9, 0, cy, t + 3.72, color="#7A9A6A")
    labels = ["VCC", "GND", "DIN", "CLK", "CS", "DC", "RST"]
    xs = [-7.62 + i * 2.54 for i in range(7)]
    yh = d / 2 - 1.4
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, yh, t, pin_h=pin_h)
    for i, pid in enumerate(labels):
        I.label(pid, 0.68, xs[i], yh - 1.65, t + 0.08, name=f"PinLabel_{i}")
    I.chip("GL_IC", 5.6, 4.2, 1.0, -24.0, -20.4, t, label_text="ST7920", pins=20)
    I.trim_pot("GL_Contrast", 27.0, -20.4, t, size=5.0)
    I.label("ST7920 128x64", 1.55, 0, -21.0, t + 0.08, "#F5F5F0", bold=True)
    K.box("ANIM_Sense", (8.0, 0.9, 0.14), (0, -d / 2 + 1.1, t + 0.07),
          I.M("ANIM_Sense_Mat", "#7A9A6A", roughness=0.5), bevel=0.05)


def _fix_max7219_8seg(cfg):
    """Rebuild: blank slab with hidden digits, wrong TM1637 marking, 4-pin I2C header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLACK))
    I.silk_border(w, d, t)
    bw, bd = w * 0.76, d * 0.64
    K.box("Display_Bezel", (bw, bd, 3.0), (0, 0, t + 1.5), I.dark("Bezel_Dark"), bevel=0.5)
    I.screen_plane("ANIM_Screen", bw - 0.8, bd - 0.8, 0, 0, t + 1.5 + 1.5 + 0.02, color="#1A0808")
    seg_m = I.M("Seg_Red", "#EF4444", roughness=0.25, emission="#EF4444", emission_strength=0.55)
    zc = t + 3.15
    hw, hh = 2.4, 6.8
    seg_defs = {
        "a": (0, hh, 3.6, 0.85), "g": (0, 0, 3.6, 0.85), "d": (0, -hh, 3.6, 0.85),
        "f": (-hw, hh / 2, 0.85, 5.4), "b": (hw, hh / 2, 0.85, 5.4),
        "e": (-hw, -hh / 2, 0.85, 5.4), "c": (hw, -hh / 2, 0.85, 5.4),
    }
    for i in range(8):
        cx = (i - 3.5) * 7.2
        for s, (dx, dy, sw, sh) in seg_defs.items():
            K.box(f"Seg_{i}_{s}", (sw, sh, 0.2), (cx + dx, dy, zc), seg_m, bevel=0.08)
        K.box(f"Seg_{i}_dp", (0.85, 0.85, 0.2), (cx + hw + 0.85, -hh, zc), seg_m, bevel=0.08)
    labels = ["VCC", "GND", "DIN", "CS", "CLK"]
    xs = I.header_xs(5, w, margin=3.0, spacing=2.54)
    yh = d / 2 - 1.8
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, yh, t, pin_h=pin_h)
    for i, pid in enumerate(labels):
        I.label(pid, 0.8, xs[i], yh - 1.85, t + 0.08, name=f"PinLabel_{i}")
    I.label("MAX7219", 1.35, 0, -d / 2 + 2.0, t + 0.08, "#F5F5F0", bold=True)


def _fix_max7219_matrix(cfg):
    """Rebuild 4-in-1 32x8 matrix: 16x4 giant dots at 16mm pitch, diamond border, protruding hub, no labels."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete(lambda n: True)
    I.pcb(cfg, w, d, t, cfg.get("color", "#14161C"), holes=True, holes_inset=3.0, hole_r=1.4)
    I.silk_border(w, d, t, "#C8C8C8")
    block_m = I.dark("MX_Block")
    pitch = 7.2
    for b in range(4):
        bx = -120.0 + b * 80.0
        K.box(f"MX_Block_{b}", (70.0, 64.0, 4.2), (bx, 0, t + 2.1), block_m, bevel=0.8)
    led_m = I.M("ANIM_LED_Red", "#E23B3B", roughness=0.3, emission="#E23B3B", emission_strength=0.55)
    for gx in range(32):
        b = gx // 8
        local = gx % 8
        x = -120.0 + b * 80.0 + (local - 3.5) * pitch
        for gy in range(8):
            y = (3.5 - gy) * pitch
            K.cyl(f"ANIM_Screen_Px_{gx}_{gy}", 2.2, 2.0, (x, y, t + 4.2 + 1.0),
                  led_m, verts=6, bevel=0.0)
    # 5-pin SPI header along the front edge with labels
    labels = ["VCC", "GND", "DIN", "CS", "CLK"]
    xs = I.header_xs(5, w * 0.30, margin=1.0, spacing=2.54)
    yh = -d / 2 + 2.4
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, yh, t, pin_h=pin_h)
    for i, pid in enumerate(labels):
        I.label(pid, 0.9, xs[i], yh + 3.65, t + 0.08, name=f"PinLabel_{i}")
    I.label("FC-16", 1.8, -130.0, -d / 2 + 2.4, t + 0.08, "#F5F5F0", bold=True)
    I.label("MAX7219 32x8", 1.5, 128.0, -d / 2 + 2.4, t + 0.08, "#F5F5F0", bold=True)
    for o in _model_objs():
        if o.name.startswith("Text_"):
            _decimate(o, 0.5)


FIXERS = {
    "ads1115-adc": _fix_ads1115,
    "max7219-matrix-4in1": _fix_max7219_matrix,
    "max7219-8seg": _fix_max7219_8seg,
    "lcd-12864-st7920": _fix_lcd12864,
    "pcd8544-nokia5110": _fix_pcd8544,
    "epaper-154": _fix_epaper_154,
    "epaper-213": _fix_epaper_213,
    "epaper-29": _fix_epaper_29,
    "epaper-42": _fix_epaper_42,
    "tft-round-gc9a01": _fix_tft_round,
    "tft-114-st7789": _fix_tft_114,
    "tft-18-st7735": _fix_tft_18,
    "tft-20-st7789": _fix_tft_20,
    "tft-35-ili9488": _fix_tft_35,
    "oled-13-sh1106": _fix_oled_13,
    "oled-242-ssd1309": _fix_oled_242,
    "oled-091-128x32": _fix_oled_091,
    "speaker-8ohm": _fix_speaker,
    "max98357a-amp": _fix_max98357a,
    "pam8403-amp": _fix_pam8403,
    "mcp3008-adc": _fix_mcp3008,
    "pcf8591-adc-dac": _fix_pcf8591,
    "pcf8574-io-expander": _fix_pcf8574,
    "tca9548a-mux": _fix_tca9548a,
    "mcp4725-dac": _fix_mcp4725,
    "load-cell-5kg": _fix_load_cell,
    "ttp229-16ch-touch": _fix_ttp229,
    "keypad-4x4": _fix_keypad,
    "raspberry-pi-camera-v2": _fix_pi_camera,
    "sps30-dust": _fix_sps30,
    "mg90s-micro-servo": _fix_mg90s,
    "ds3218-servo": lambda cfg: _servo_relabel("DS3218"),
    "fs90r-continuous": lambda cfg: _servo_relabel("FS90R"),
    "linear-actuator-100mm": _fix_linear_actuator,
    "nema23-stepper": _fix_nema23,
    "n20-micro-metal": lambda cfg: _fix_motor_dc(cfg, fit_bbox=True),
    "37d-gearmotor-encoder": _fix_37d,
    "775-dc-motor": _fix_775,
    "130-dc-motor": _fix_130,
    "bldc-a2212": _fix_bldc,
    "esc-30a": _fix_esc30,
    "coin-vibration-motor": _fix_coin_vibe,
    "solenoid-valve-12v": _fix_solenoid_valve,
    "peristaltic-pump-12v": _fix_peristaltic,
    "submersible-pump-12v": _fix_submersible,
    "air-pump-12v": _fix_air_pump,
    "pc-fan-40mm": _fix_fan40,
    "peltier-tec1-12706": _fix_peltier,
    "laser-ky008": _fix_laser,
    "relay-2ch-5v": _fix_relay_multi,
    "relay-4ch-5v": _fix_relay_multi,
    "relay-8ch-5v": _fix_relay_multi,
    "ssr-25da": _fix_ssr,
    "drv8825-stepper-driver": lambda cfg: _fix_stepstick(cfg, "DRV8825"),
    "tmc2209-stepper-driver": lambda cfg: _fix_stepstick(cfg, "TMC2209"),
    "mx1508-dual-driver": _fix_mx1508,
    "bts7960-driver": _fix_bts7960,
    "drv8871-driver": _fix_drv8871,
    "l293d-driver-module": _fix_l293d,
    "vnh2sp30-driver": _fix_vnh2sp30,
}


def apply(cfg):
    fn = FIXERS.get(cfg.get("id"))
    if fn is not None:
        fn(cfg)
        _recenter()


def build_custom(cfg):
    """Full geometry for archetype == 'custom' models (build from K helpers)."""
    raise NotImplementedError(f"build_custom not written for {cfg['id']}")
