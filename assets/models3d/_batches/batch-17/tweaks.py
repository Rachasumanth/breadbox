"""Batch-local model tweaks (owned by this batch's sub-agent).

`apply(cfg)` runs after iot_kit.build(cfg) — rename/replace/adjust objects for
specific model ids. `build_custom(cfg)` supplies full geometry when a model's
archetype is "custom". Keep everything inside `assets/models3d/_batches/batch-17/`.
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


# ───────────────────────────── per-model fixes ─────────────────────────────


def _fix_tcs3200(cfg):
    # The ANIM_Sense amber slab covered the whole photodiode grid; replace it
    # with a thin perimeter frame so the photodiodes stay visible.
    _delete_prefixes(["ANIM_Sense"])
    grid = _find("TCS_Grid")
    if grid is None:
        return
    gx, gy, gz = grid.location.x / K.MM, grid.location.y / K.MM, grid.location.z / K.MM
    gw, gd = grid.dimensions.x / K.MM, grid.dimensions.y / K.MM
    top = gz + grid.dimensions.z / (2 * K.MM)
    mat = I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45)
    bw = 0.35
    K.box("ANIM_Sense_N", (gw, bw, 0.18), (gx, gy + gd / 2 - bw / 2, top + 0.09), mat, bevel=0.05)
    K.box("ANIM_Sense_S", (gw, bw, 0.18), (gx, gy - gd / 2 + bw / 2, top + 0.09), mat, bevel=0.05)
    K.box("ANIM_Sense_E", (bw, gd - 2 * bw, 0.18), (gx + gw / 2 - bw / 2, gy, top + 0.09), mat, bevel=0.05)
    K.box("ANIM_Sense_W", (bw, gd - 2 * bw, 0.18), (gx - gw / 2 + bw / 2, gy, top + 0.09), mat, bevel=0.05)


def _fix_mpx5010(cfg):
    # Archetype built a tiny PCB (10.9 x 10.9) while the header used full cfg
    # width, so the header overhung the board and the bbox missed target.
    # Rebuild as a full-size blue carrier with a black MPX5010 body, two
    # barbed brass ports, 4-pin header and clear MPX5010 marking.
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    I.pcb(cfg, w, d, t, I.PCB_BLUE)
    I.silk_border(w, d, t)
    by = -1.8
    bw, bd, bh = 11.0, 10.6, 8.6
    body_top = t + bh
    K.box("MPX_Body", (bw, bd, bh), (0, by, t + bh / 2),
          I.M("MPX_Body", "#14161C", roughness=0.55), bevel=0.5)
    # Two barbed brass pressure ports on top.
    brass = I.M("MPX_Brass", "#B08D57", metallic=0.9, roughness=0.35)
    for i, sx in enumerate((-1, 1)):
        px = sx * bw * 0.28
        K.cyl(f"MPX_Port_{i}_Base", 2.0, 2.2, (px, by, body_top + 1.1), brass, verts=20, bevel=0.15)
        K.cyl(f"MPX_Port_{i}_Neck", 1.45, 5.2, (px, by, body_top + 2.2 + 2.6), brass, verts=20, bevel=0.1)
        K.cyl(f"MPX_Port_{i}_Tip", 1.75, 1.2, (px, by, body_top + 2.2 + 5.2 + 0.4), brass, verts=20, bevel=0.15)
        K.cyl(f"MPX_Port_{i}_Bore", 0.85, 0.12, (px, by, body_top + 2.2 + 5.2 + 1.02),
              I.dark("MPX_Bore"), verts=16, bevel=0.0)
    # White label plate with marking on the front part of the body top.
    K.box("MPX_Label", (6.4, 2.3, 0.14), (0, by - bd / 2 + 1.6, body_top + 0.07),
          I.M("MPX_Label", "#E8E8E8", roughness=0.6), bevel=0.0)
    I.label("MPX5010", 0.85, 0, by - bd / 2 + 1.6, body_top + 0.14, "#1A1A1A", bold=True, extrude=0.02)
    # Subtle cyan sense strip along the body's top rear edge.
    K.box("ANIM_Sense", (bw * 0.7, 0.5, 0.16), (0, by + bd / 2 - 0.35, body_top + 0.08),
          I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), bevel=0.05)
    # 4-pin header along the +Y edge, inboard of the board edge.
    hy = d / 2 - 1.6
    xs = I.header_xs(4, w, margin=4.2)
    pin_h = max(4.0, h - t - 2.0)
    I.header("Header", xs, hy, t, pin_h=pin_h)
    for i, pid in enumerate(("VCC", "GND", "OUT", "NC")):
        I.label(pid, 0.72, xs[i], hy - 2.35, t + 0.08, name=f"PinLabel_{i}")


def _fix_gy521(cfg):
    # GY-521-style IMU breakout: chip marking was hardcoded MPU6050 and the
    # white axis cross sat on top of it; header overlapped corner holes.
    w, d, h = cfg["bbox"]
    t = 1.6
    mark = cfg.get("marking") or "GY-521"
    chip = _find("MPU6050")
    if chip is not None and chip.name != "MPU6050_Mark":
        chip.name = f"Chip_{mark}"
    _delete_prefixes(["MPU6050_Mark", "Text_MPU6050"])
    # Shift the chip (and its pin rows) slightly forward to clear the header.
    _move(["MPU6050", "Chip_"], dy=-1.2)
    size = min(0.92, 4.2 / (0.65 * max(4, len(mark))))
    I.label(mark, size, 0, -0.8, t + 1.24, "#C9CCD0", extrude=0.03, name="Chip_Mark")
    # Move the silk axis cross onto the free PCB area left of the chip.
    for nm in ("GY521_Axis", "GY521_Axis2"):
        o = _find(nm)
        if o is not None:
            o.location.x = -6.4 * K.MM
            o.location.y = 0.4 * K.MM
            o.location.z = (t + 0.10) * K.MM
    # Smaller corner mounting holes, clear of the 8-pin header.
    _delete_prefixes(["PCB_Hole_", "PCB_Ring_"])
    inset = 2.0
    for sx in (-1, 1):
        for sy in (-1, 1):
            hx, hy = sx * (w / 2 - inset), sy * (d / 2 - inset)
            K.cyl(f"PCB_Hole_{sx}_{sy}", 1.0, 0.06, (hx, hy, t + 0.02), I.dark("Hole_Dark"), verts=16, bevel=0.0)
            K.ring(f"PCB_Ring_{sx}_{sy}", 1.45, 1.0, 0.10, (hx, hy, t + 0.04), I.gold("Hole_Gold"), verts=18)
    # Rebuild 8-pin header shifted inboard so it clears the corner holes.
    _delete_prefixes(["Header_"])
    xs = I.header_xs(8, w, margin=3.0, spacing=2.54)
    pin_h = max(4.5, h - t - 2.0)
    I.header("Header", xs, 3.6, t, pin_h=pin_h, base_size=2.0)


def _fix_tilt_sw520d(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Replace the blue ANIM_Sense cube (overlapped mounting hole + marking)
    # with a proper cylindrical SW-520D tilt switch + slim glowing band.
    _delete_prefixes(["ANIM_Sense"])
    sx, sy = -8.5, -1.8
    sz = t + 2.4
    body = I.M("Tilt_Body", "#2B3440", roughness=0.4, coat=0.2)
    cap = I.gold("Tilt_Cap")
    K.cyl("Tilt_Switch", 2.2, 8.6, (sx, sy, sz), body, rot=(0, 90, 0), verts=24, bevel=0.3)
    K.cyl("Tilt_Cap_L", 1.75, 0.9, (sx - 4.55, sy, sz), cap, rot=(0, 90, 0), verts=20, bevel=0.15)
    K.cyl("Tilt_Cap_R", 1.75, 0.9, (sx + 4.55, sy, sz), cap, rot=(0, 90, 0), verts=20, bevel=0.15)
    K.ring("ANIM_Sense", 2.32, 1.95, 1.2, (sx, sy, sz),
           I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.45), rot=(0, 90, 0), verts=24)
    # Trimpot overlapped the bottom-right mounting hole; move it inboard.
    for nm in ("Trimpot", "Trimpot_Screw", "Trimpot_Slot"):
        o = _find(nm)
        if o is not None:
            o.location.x -= 2.3 * K.MM
            o.location.y += 2.4 * K.MM
    # Marking was hidden under the old cube; replace with a crisp part number.
    _delete_prefixes(["Text_"])
    I.label("SW-520D", 1.35, 0.5, -5.2, t + 0.08, bold=True)
    # Pin labels touched each other; tighten horizontally.
    for i in range(4):
        o = _find(f"PinLabel_{i}")
        if o is not None:
            o.scale.x = 0.68


def _fix_vibration_sw420(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Replace the blue ANIM_Sense cube (overlapped hole + marking) with a
    # cylindrical SW-420 vibration switch with slim glowing band.
    _delete_prefixes(["ANIM_Sense"])
    sx, sy = -9.6, -1.8
    sz = t + 2.4
    body = I.M("Vib_Body", "#243B55", roughness=0.4, coat=0.2)
    cap = I.gold("Vib_Cap")
    K.cyl("Vib_Switch", 2.2, 8.6, (sx, sy, sz), body, rot=(0, 90, 0), verts=24, bevel=0.3)
    K.cyl("Vib_Cap_L", 1.75, 0.9, (sx - 4.55, sy, sz), cap, rot=(0, 90, 0), verts=20, bevel=0.15)
    K.cyl("Vib_Cap_R", 1.75, 0.9, (sx + 4.55, sy, sz), cap, rot=(0, 90, 0), verts=20, bevel=0.15)
    K.ring("ANIM_Sense", 2.32, 1.95, 1.2, (sx, sy, sz),
           I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.45), rot=(0, 90, 0), verts=24)
    for nm in ("Trimpot", "Trimpot_Screw", "Trimpot_Slot"):
        o = _find(nm)
        if o is not None:
            o.location.x -= 2.5 * K.MM
            o.location.y += 2.5 * K.MM
    _delete_prefixes(["Text_"])
    I.label("SW-420", 1.35, 0.5, -5.2, t + 0.08, bold=True)
    for i in range(4):
        o = _find(f"PinLabel_{i}")
        if o is not None:
            o.scale.x = 0.68


def _fix_tof(cfg):
    # ToF archetype hardcoded VL53L0X marking and put a big cyan slab over
    # both lenses; replace slab with thin rings around the two apertures.
    w, d, h = cfg["bbox"]
    t = 1.6
    mark = cfg.get("marking") or "VL53L1X"
    _delete_prefixes(["Text_VL53L0X", "Text_VL53", "ANIM_Sense"])
    I.label(mark, 1.5, 0, -d / 2 + 2.0, t + 0.08, bold=True)
    mat = I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45)
    for i, dx in enumerate((-2.6, 2.6)):
        K.ring(f"ANIM_Sense_{i}", 1.62, 1.28, 0.14, (dx, 0.4, t + 3.50), mat, verts=20)


def _fix_sharp_ir(cfg):
    # Archetype buried both lenses inside a plain black brick and left three
    # pins lying on the top face. Rebuild as a GP2Y0A21-style Sharp IR sensor:
    # black case, two front lenses (receiver + emitter), rear 3-pin JST.
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    body_d, body_h = 12.0, 12.6
    K.box("Sharp_Case", (w - 0.6, body_d, body_h), (0, 0, body_h / 2),
          I.dark("Sharp_Black"), bevel=0.8)
    glass = I.M("Sharp_Glass", "#141C2E", roughness=0.12, coat=0.85)
    ir = I.M("Sharp_IR", "#2A1740", roughness=0.15, coat=0.6)
    yf = -body_d / 2
    # Receiver (large) + emitter (small) lenses on the front face.
    K.cyl("Sharp_Lens", 3.2, 1.0, (-6.6, yf - 0.3, 6.3), glass, rot=(90, 0, 0), verts=28, bevel=0.2)
    K.ring("Sharp_Lens_Ring", 3.75, 3.15, 0.7, (-6.6, yf - 0.25, 6.3), I.black("Sharp_Bezel"), rot=(90, 0, 0), verts=28)
    K.cyl("Sharp_Emitter", 2.2, 1.0, (6.6, yf - 0.3, 6.3), ir, rot=(90, 0, 0), verts=24, bevel=0.15)
    K.ring("Sharp_Emitter_Ring", 2.7, 2.15, 0.7, (6.6, yf - 0.25, 6.3), I.black("Sharp_Bezel2"), rot=(90, 0, 0), verts=24)
    # Subtle cyan sense ring around the receiver lens.
    K.ring("ANIM_Sense", 3.55, 3.30, 0.18, (-6.6, yf - 0.66, 6.3),
           I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), rot=(90, 0, 0), verts=28)
    # Rear 3-pin JST connector with metal pins.
    K.box("Sharp_Connector", (7.2, 2.2, 3.0), (0, body_d / 2 - 0.1, 10.6),
          I.white("Sharp_JST"), bevel=0.3)
    for k, x in enumerate((-2.2, 0.0, 2.2)):
        K.cyl(f"Sharp_Pin_{k}", 0.32, 2.2, (x, body_d / 2 + 1.0, 10.6), I.metal(), rot=(90, 0, 0), verts=8, bevel=0.03)
    # Part marking on the top face.
    I.label("GP2Y0A21", 1.1, 0, 0, body_h + 0.04, "#B8BCC4", extrude=0.03, bold=True)


def _fix_jsn_sr04t(cfg):
    w, d, h = cfg["bbox"]
    # Move the blue ANIM_Sense cube inboard, clear of the bottom-left hole.
    sense = _find("ANIM_Sense")
    if sense is not None:
        sense.location.x = -15.0 * K.MM
        sense.location.y = -7.0 * K.MM
        sense.scale.x *= 3.4 / 4.0
        sense.scale.y *= 3.4 / 4.0
    # Trimpot overlapped the bottom-right hole; move it inboard.
    for nm in ("Trimpot", "Trimpot_Screw", "Trimpot_Slot"):
        o = _find(nm)
        if o is not None:
            o.location.x -= 4.0 * K.MM
            o.location.y += 3.2 * K.MM
    # Green LED sat on the top-right hole ring; move it clear.
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = 16.2 * K.MM
        led.location.y = 8.4 * K.MM
    # 5-pin labels collided; tighten horizontally.
    for i in range(5):
        o = _find(f"PinLabel_{i}")
        if o is not None:
            o.scale.x = 0.62


def _fix_us100(cfg):
    w, d, h = cfg["bbox"]
    sense = _find("ANIM_Sense")
    if sense is not None:
        sense.location.x = -15.4 * K.MM
        sense.location.y = -3.6 * K.MM
        sense.scale.x *= 3.6 / 4.0
        sense.scale.y *= 3.6 / 4.0
    for nm in ("Trimpot", "Trimpot_Screw", "Trimpot_Slot"):
        o = _find(nm)
        if o is not None:
            o.location.x -= 3.6 * K.MM
            o.location.y += 2.4 * K.MM
    for i in range(5):
        o = _find(f"PinLabel_{i}")
        if o is not None:
            o.scale.x = 0.62


def _fix_e18(cfg):
    # Archetype built a squat vertical puck; E18-D80NK is a threaded
    # horizontal M18 barrel with hex nuts, front lens and a rear 3-wire lead.
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    zc = 11.75
    body = I.dark("E18_Body")
    steel = I.steel("E18_Nut")
    K.cyl("E18_Barrel", 9.0, 28.0, (-0.5, 0, zc), body, rot=(0, 90, 0), verts=32, bevel=0.4)
    # Thread ridges along the barrel.
    for k in range(10):
        x = -12.6 + k * 2.6
        K.ring(f"E18_Thread_{k}", 9.35, 8.85, 0.8, (x, 0, zc), body, rot=(0, 90, 0), verts=28)
    # Two hex mounting nuts.
    K.ring("E18_Nut_A", 11.75, 9.1, 3.2, (-8.2, 0, zc), steel, rot=(0, 90, 0), verts=6)
    K.ring("E18_Nut_B", 11.75, 9.1, 3.2, (7.6, 0, zc), steel, rot=(0, 90, 0), verts=6)
    # Front sensing face: dark bezel + lens + slim cyan sense ring.
    K.cyl("E18_Face", 9.2, 1.2, (14.1, 0, zc), I.black("E18_Face"), rot=(0, 90, 0), verts=32, bevel=0.25)
    K.cyl("E18_Lens", 4.0, 0.4, (14.75, 0, zc),
          I.M("E18_Glass", "#101726", roughness=0.1, coat=0.9), rot=(0, 90, 0), verts=28, bevel=0.1)
    K.ring("ANIM_Sense", 4.35, 4.05, 0.18, (14.82, 0, zc),
           I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), rot=(0, 90, 0), verts=28)
    # Rear cap + orange indicator LED on top of barrel.
    K.cyl("E18_RearCap", 9.0, 1.2, (-15.0, 0, zc), I.black("E18_Rear"), rot=(0, 90, 0), verts=32, bevel=0.2)
    I.led_node("ANIM_LED_Orange", -11.6, 0, zc + 8.85, "Orange", "#F59E0B", r=0.75, h=0.7)
    # Label sticker on top of barrel.
    K.box("E18_Label", (8.4, 3.0, 0.2), (-1.0, 0, zc + 9.48), I.white("E18_Label"), bevel=0.05)
    I.label("E18-D80NK", 0.85, -1.0, 0, zc + 9.60, "#1A1A1A", extrude=0.02, bold=True)
    # Three-wire pigtail exiting the rear cap, curving back and to +Y.
    for i, (col, off_y, off_z) in enumerate((("#7A4A2B", -1.2, 0.0), ("#1F4FA8", 0.0, 0.5), ("#18181B", 1.2, -0.5))):
        pts = [
            (-15.6, off_y, zc + off_z),
            (-17.2, 3.0 + off_y, zc - 1.2 + off_z),
            (-18.0, 10.5 + off_y, zc - 3.4 + off_z),
            (-17.4, 16.2 + off_y, zc - 6.0 + off_z),
        ]
        I.wire(f"E18_Wire_{i}", pts, 0.5, col)


def _fix_rcwl(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Replace the big red ANIM_Sense slab with a slim cyan frame around the
    # 2x2 patch antenna grid.
    _delete_prefixes(["ANIM_Sense"])
    mat = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.45)
    px, py = w * 0.15, 3.3
    pw, pd = w * 0.22, 4.6
    x0, x1 = -(px + pw / 2) - 0.25, (px + pw / 2) + 0.25
    y0, y1 = -(py + pd / 2) - 0.25, (py + pd / 2) + 0.25
    zf = t + 0.57
    bw = 0.32
    K.box("ANIM_Sense_T", (x1 - x0, bw, 0.16), (0, y1, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_B", (x1 - x0, bw, 0.16), (0, y0, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, y1 - y0 - 2 * bw, 0.16), (x0, 0, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, y1 - y0 - 2 * bw, 0.16), (x1, 0, zf), mat, bevel=0.04)
    # Shrink patch height slightly so pin labels are visible above them.
    for o in _model_objs():
        if o.name.startswith("Radar_Patch_"):
            sx = 1 if o.location.x > 0 else -1
            sy = 1 if o.location.y > 0 else -1
            o.scale.y *= 4.6 / 6.0
            o.location.y = sy * 3.3 * K.MM
    # Trimpot overlapped the bottom-left hole: shrink and move inboard.
    old = (-11.0, -5.5)
    new = (-10.4, -3.6)
    s = 0.8
    for nm in ("RadarPot", "RadarPot_Screw", "RadarPot_Slot"):
        o = _find(nm)
        if o is not None:
            ox, oy, oz = o.location.x / K.MM, o.location.y / K.MM, o.location.z / K.MM
            o.location.x = (new[0] + s * (ox - old[0])) * K.MM
            o.location.y = (new[1] + s * (oy - old[1])) * K.MM
            o.location.z = (t + s * (oz - t)) * K.MM
            o.scale = (s, s, s)
    # LED overlapped the top-left hole: move slightly right.
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = -9.7 * K.MM
        led.location.y = 6.2 * K.MM
    # Replace default P1..P4 labels with the real RCWL-0516 pin names.
    _delete_prefixes(["PinLabel_"])
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(("3V3", "GND", "OUT", "CDS")):
        lb = I.label(pid, 0.72, xs[i], 6.50, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.72
    # Move the RCWL IC clear of the right-hand antenna patches and frame.
    _move(["Radar_IC"], dx=2.6)
    # Board marking at the front edge.
    I.label("RCWL-0516", 1.15, 0, -d / 2 + 1.8, t + 0.08, bold=True)


def _fix_am312(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Rebuild the oversized Fresnel dome smaller so it no longer covers the
    # header labels, chip and board edges.
    _delete_prefixes(["PIR_Dome", "PIR_Rib_"])
    base_r, dome_r = 6.4, 6.0
    cy, cz = 1.4, t + 1.2 + 4.4
    K.cyl("PIR_Dome_Base", base_r, 1.2, (0, cy, t + 0.6), I.white("PIR_White"), verts=36, bevel=0.2)
    K.sphere("PIR_Dome", dome_r, (0, cy, cz),
             I.M("ANIM_Sense_Dome", "#F2F2EA", roughness=0.35, alpha=0.92),
             scale=(1, 1, 0.82), segments=32, rings=16)
    for k in range(5):
        K.ring(f"PIR_Rib_{k}", 5.85 - k * 0.12, 5.6 - k * 0.12, 0.16, (0, cy, t + 2.8 + k * 0.78),
               I.white("PIR_Rib"), verts=32)
    # AM312 has no trimpots (that's HC-SR501); remove them.
    _delete_prefixes(["Trimpot_A", "Trimpot_B"])
    # Rebuild the controller chip smaller and fully on the board.
    _delete_prefixes(["BISS0001"])
    I.chip("BISS0001", 3.4, 2.2, 1.2, 0, -6.8, t, label_text="BISS0001", pins=8)
    # Header inboard with labels on the free strip above it.
    _delete_prefixes(["Header_", "PinLabel_"])
    xs = I.header_xs(3, w, margin=4.5)
    I.header("Header", xs, 7.0, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(("VCC", "OUT", "GND")):
        lb = I.label(pid, 0.72, xs[i], 8.82, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.78
    # Correct marking.
    _delete_prefixes(["Text_"])
    I.label("AM312", 0.95, 0, -9.05, t + 0.08, bold=True)
    # Move LED clear of the corner hole and dome.
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = -4.6 * K.MM
        led.location.y = -4.4 * K.MM


def _fix_ld2410(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Replace red ANIM_Sense slab with a slim cyan frame around the patches.
    _delete_prefixes(["ANIM_Sense"])
    mat = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.45)
    px, py = w * 0.15, 3.5
    pw, pd = w * 0.22, 4.8
    x0, x1 = -(px + pw / 2) - 0.25, (px + pw / 2) + 0.25
    y0, y1 = -(py + pd / 2) - 0.25, (py + pd / 2) + 0.25
    zf = t + 0.57
    bw = 0.30
    K.box("ANIM_Sense_T", (x1 - x0, bw, 0.16), (0, y1, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_B", (x1 - x0, bw, 0.16), (0, y0, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, y1 - y0 - 2 * bw, 0.16), (x0, 0, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, y1 - y0 - 2 * bw, 0.16), (x1, 0, zf), mat, bevel=0.04)
    for o in _model_objs():
        if o.name.startswith("Radar_Patch_"):
            sx = 1 if o.location.x > 0 else -1
            sy = 1 if o.location.y > 0 else -1
            o.scale.y *= 4.8 / 6.6
            o.location.y = sy * 3.5 * K.MM
    # Move IC clear of right patches.
    _move(["Radar_IC"], dx=1.8)
    # Shrink/move trimpot clear of bottom-left hole and antenna frame.
    old = (-6.5, -6.5)
    new = (-7.75, -4.0)
    s = 0.8
    for nm in ("RadarPot", "RadarPot_Screw", "RadarPot_Slot"):
        o = _find(nm)
        if o is not None:
            ox, oy, oz = o.location.x / K.MM, o.location.y / K.MM, o.location.z / K.MM
            o.location.x = (new[0] + s * (ox - old[0])) * K.MM
            o.location.y = (new[1] + s * (oy - old[1])) * K.MM
            o.location.z = (t + s * (oz - t)) * K.MM
            o.scale = (s, s, s)
    # Move LED clear of top-left hole.
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = -8.6 * K.MM
        led.location.y = 4.6 * K.MM
    # Rebuild header as LD2410's 5-pin row with real pin names.
    _delete_prefixes(["Header_", "PinLabel_"])
    xs = I.header_xs(5, w, margin=3.2)
    I.header("Header", xs, 9.2, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(("5V", "GND", "OUT", "RX", "TX")):
        lb = I.label(pid, 0.70, xs[i], 7.2, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.66
    # Board marking at the front edge.
    I.label("LD2410", 1.1, 0, -d / 2 + 1.7, t + 0.08, bold=True)


def _fix_hb100(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # ANIM_Sense was buried inside the metal can (red slivers at its base);
    # replace with a slim cyan ring around the can base on the PCB.
    _delete_prefixes(["ANIM_Sense"])
    can_x = -w * 0.15
    can_r = min(w, d) * 0.22
    K.ring("ANIM_Sense", can_r + 0.28, can_r + 0.02, 0.18, (can_x, 0, t + 0.11),
           I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.45), verts=36)
    # Move LED clear of top-left hole.
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = -11.5 * K.MM
        led.location.y = 10.5 * K.MM
    # Shrink/move trimpot clear of bottom-left hole and can.
    old = (-w / 2 + 4.5, -d / 2 + 4.5)
    new = (-13.0, -9.0)
    s = 0.8
    for nm in ("RadarPot", "RadarPot_Screw", "RadarPot_Slot"):
        o = _find(nm)
        if o is not None:
            ox, oy, oz = o.location.x / K.MM, o.location.y / K.MM, o.location.z / K.MM
            o.location.x = (new[0] + s * (ox - old[0])) * K.MM
            o.location.y = (new[1] + s * (oy - old[1])) * K.MM
            o.location.z = (t + s * (oz - t)) * K.MM
            o.scale = (s, s, s)
    # Replace generic P1..P4 labels with HB100 pinout.
    _delete_prefixes(["PinLabel_"])
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(("+5V", "GND", "IF", "GND")):
        lb = I.label(pid, 0.82, xs[i], d / 2 - 4.1, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.75


def _fix_tfmini(cfg):
    # Archetype buried the optics, text, cable and sense node inside the body,
    # leaving a blank black brick with an empty label. Rebuild properly.
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    bw, bd, bh = w - 0.6, d - 1.0, 12.4
    body = I.M("Lidar_Black", "#1B1C20", roughness=0.45)
    K.box("Lidar_Body", (bw, bd, bh), (0, 0, bh / 2), body, bevel=1.0)
    yf = -bd / 2
    glass = I.M("Lidar_Glass", "#0E1626", roughness=0.1, coat=0.9)
    glass2 = I.M("Lidar_Glass2", "#241636", roughness=0.12, coat=0.8)
    # Front dual optics: large lens + smaller emitter lens.
    K.cyl("Lidar_Optic_L", 4.0, 1.2, (-9.5, yf - 0.25, 6.4), glass, rot=(90, 0, 0), verts=28, bevel=0.2)
    K.ring("Lidar_Optic_L_Ring", 4.55, 3.95, 0.7, (-9.5, yf - 0.2, 6.4), I.black("Lidar_Bezel"), rot=(90, 0, 0), verts=28)
    K.cyl("Lidar_Optic_R", 2.5, 1.2, (9.5, yf - 0.25, 6.4), glass2, rot=(90, 0, 0), verts=24, bevel=0.15)
    K.ring("Lidar_Optic_R_Ring", 2.95, 2.45, 0.7, (9.5, yf - 0.2, 6.4), I.black("Lidar_Bezel2"), rot=(90, 0, 0), verts=24)
    # Slim cyan sense ring around the large lens.
    K.ring("ANIM_Sense", 4.35, 4.08, 0.18, (-9.5, yf - 0.62, 6.4),
           I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.45), rot=(90, 0, 0), verts=28)
    # Top label with marking.
    K.box("Lidar_Label", (17.5, 5.2, 0.14), (-3.0, 0.8, bh + 0.07),
          I.white("Lidar_Label"), bevel=0.05)
    I.label("TFmini Plus", 1.35, -3.0, 0.8, bh + 0.16, "#1A1A1A", extrude=0.02, bold=True)
    # Rear 4-pin connector with short wire pigtail.
    yb = bd / 2
    K.box("Lidar_Connector", (7.2, 2.6, 3.4), (0, yb + 0.6, 7.0), I.black("Cable_Black"), bevel=0.3)
    for i, (col, ox) in enumerate((("#D22B2B", -1.5), ("#1A1A1A", -0.5), ("#22C55E", 0.5), ("#E5E7EB", 1.5))):
        pts = [
            (ox, yb + 1.9, 7.0),
            (ox, yb + 2.3, 4.8),
            (ox + 0.4, yb + 2.1, 2.4),
            (ox + 0.6, yb + 1.5, 1.2),
        ]
        I.wire(f"Lidar_Wire_{i}", pts, 0.36, col)


def _fix_rplidar(cfg):
    # Giant gold spin disc covered the whole turret, optic/sense/USB were
    # buried inside, and height missed target. Rebuild properly.
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    r = min(w, d) / 2 - 1.0
    black = I.black("RPL_Black")
    K.cyl("RPL_Base", r, 8.0, (0, 0, 4.0), black, verts=48, bevel=0.6)
    K.cyl("RPL_Body", r - 3.0, 17.0, (0, 0, 16.5), I.dark("RPL_Dark"), verts=48, bevel=0.4)
    turret_z = 29.9
    K.cyl("RPL_Turret", r - 5.5, 11.2, (0, 0, turret_z),
          I.M("RPL_Turret", "#2A3040", roughness=0.4), verts=48, bevel=0.4)
    # Front optic window on +X side of turret: dark bezel + glass + cyan frame.
    K.box("RPL_Bezel", (2.4, 13.0, 7.0), (r - 6.2, 0, turret_z), I.black("RPL_BezelMat"), bevel=0.5)
    K.box("RPL_Optic", (0.8, 10.0, 4.6), (r - 4.8, 0, turret_z),
          I.M("RPL_Glass", "#101B30", roughness=0.1, coat=0.9), bevel=0.2)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.45)
    fx = r - 4.32
    K.box("ANIM_Sense_T", (0.12, 10.6, 0.26), (fx, 0, turret_z + 2.43), cyan, bevel=0.04)
    K.box("ANIM_Sense_B", (0.12, 10.6, 0.26), (fx, 0, turret_z - 2.43), cyan, bevel=0.04)
    K.box("ANIM_Sense_F", (0.12, 0.26, 4.6), (fx, 5.17, turret_z), cyan, bevel=0.04)
    K.box("ANIM_Sense_K", (0.12, 0.26, 4.6), (fx, -5.17, turret_z), cyan, bevel=0.04)
    # Small gold spin indicator on the turret top instead of a full disc.
    top_z = turret_z + 5.6
    gold = I.M("Spin_Mark", "#D4A437", roughness=0.3)
    K.cyl("ANIM_Spin_Y_RPL_Turret", 2.6, 0.6, (0, 0, top_z + 0.3), gold, verts=24, bevel=0.12)
    K.box("ANIM_Spin_Y_Arrow", (6.0, 1.2, 0.35), (4.6, 0, top_z + 0.18), gold, bevel=0.08)
    K.box("ANIM_Spin_Y_ArrowTip", (1.6, 1.2, 0.35), (8.2, 0, top_z + 0.18), gold, bevel=0.08, rot=(0, 0, 25))
    # Top marking.
    I.label("RPLIDAR A1", 2.2, 0, -11.0, top_z + 0.04, "#C9CCD0", extrude=0.03, bold=True)
    # Side connector/USB tab protruding from the base (-X).
    K.box("RPL_Usb", (3.2, 9.0, 4.2), (-r - 0.2, 0, 5.2), I.black("RPL_UsbBody"), bevel=0.4)
    K.box("RPL_UsbPort", (0.5, 5.5, 2.0), (-r - 1.78, 0, 5.2), I.metal("RPL_UsbPort"), bevel=0.1)


def _fix_amg8833(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Amber ANIM_Sense slab covered the IR pixel grid; replace with a slim
    # amber frame around the sensor window.
    _delete_prefixes(["ANIM_Sense"])
    can_w = min(w, d) * 0.55
    win = can_w * 0.62
    half = win / 2 + 0.14
    bw = 0.28
    zf = t + 3.72
    mat = I.M("ANIM_Sense_Amber", "#F59E0B", roughness=0.45)
    K.box("ANIM_Sense_T", (2 * half, bw, 0.18), (0, half - bw / 2, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * half, bw, 0.18), (0, -half + bw / 2, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * half - 2 * bw, 0.18), (-half + bw / 2, 0, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * half - 2 * bw, 0.18), (half - bw / 2, 0, zf), mat, bevel=0.04)
    # Real pin names on visible strip between can and header.
    _delete_prefixes(["PinLabel_"])
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(("VIN", "GND", "SCL", "SDA")):
        lb = I.label(pid, 0.82, xs[i], 5.45, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.74
    # Board marking.
    _delete_prefixes(["Text_"])
    I.label("AMG8833", 1.25, 0, -d / 2 + 2.1, t + 0.08, bold=True)


def _fix_mlx90640(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense"])
    can_w = min(w, d) * 0.55
    win = can_w * 0.62
    half = win / 2 + 0.14
    bw = 0.28
    zf = t + 3.72
    mat = I.M("ANIM_Sense_Amber", "#F59E0B", roughness=0.45)
    K.box("ANIM_Sense_T", (2 * half, bw, 0.18), (0, half - bw / 2, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * half, bw, 0.18), (0, -half + bw / 2, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * half - 2 * bw, 0.18), (-half + bw / 2, 0, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * half - 2 * bw, 0.18), (half - bw / 2, 0, zf), mat, bevel=0.04)
    _delete_prefixes(["PinLabel_"])
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(("VIN", "GND", "SCL", "SDA")):
        lb = I.label(pid, 0.95, xs[i], d / 2 - 4.1, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.75
    _delete_prefixes(["Text_"])
    I.label("MLX90640", 1.35, 0, -d / 2 + 2.1, t + 0.08, bold=True)


def _fix_max30102(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Red ANIM_Sense slab covered the optical window; replace with small
    # red/IR apertures on the dark glass + slim red frame.
    _delete_prefixes(["ANIM_Sense"])
    red = I.M("ANIM_Sense_Red", "#EF4444", roughness=0.35, emission="#EF4444", emission_strength=0.35)
    ir = I.M("Bio_IR", "#3B1A4E", roughness=0.15, coat=0.6)
    K.cyl("MAX_RedLED", 1.35, 0.14, (-2.1, 0, t + 0.85), red, verts=20, bevel=0.04)
    K.cyl("MAX_Detector", 1.35, 0.14, (2.1, 0, t + 0.85), ir, verts=20, bevel=0.04)
    w2, d2 = w * 0.28, d * 0.28
    halfx, halfy = w2 / 2 + 0.12, d2 / 2 + 0.12
    bw = 0.24
    zf = t + 0.84
    K.box("ANIM_Sense_T", (2 * halfx, bw, 0.16), (0, halfy - bw / 2, zf), red, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * halfx, bw, 0.16), (0, -halfy + bw / 2, zf), red, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * halfy - 2 * bw, 0.16), (-halfx + bw / 2, 0, zf), red, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * halfy - 2 * bw, 0.16), (halfx - bw / 2, 0, zf), red, bevel=0.04)
    # Real pin names.
    _delete_prefixes(["PinLabel_"])
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(("VIN", "GND", "SCL", "SDA")):
        lb = I.label(pid, 0.95, xs[i], d / 2 - 4.1, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.75


def _fix_max30102_bio(cfg):
    """bio_board MAX30102: floating red sense slab covered the optical window.
    Replace with a slim red frame + LED/IR apertures on the glass, real pins."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense"])
    red = I.M("ANIM_Sense_Red", "#EF4444", roughness=0.35, emission="#EF4444", emission_strength=0.35)
    ir = I.M("Bio_IR", "#3B1A4E", roughness=0.15, coat=0.6)
    # Bio_Window2 top is at t + 0.8 = 2.4; seat optics just above it.
    zw = t + 0.8
    K.cyl("MAX_RedLED", 1.35, 0.14, (-2.1, 0, zw + 0.07), red, verts=20, bevel=0.04)
    K.cyl("MAX_Detector", 1.35, 0.14, (2.1, 0, zw + 0.07), ir, verts=20, bevel=0.04)
    halfx, halfy = 3.6, 2.8
    bw = 0.24
    zf = zw + 0.08
    K.box("ANIM_Sense_T", (2 * halfx, bw, 0.16), (0, halfy - bw / 2, zf), red, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * halfx, bw, 0.16), (0, -halfy + bw / 2, zf), red, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * halfy - 2 * bw, 0.16), (-halfx + bw / 2, 0, zf), red, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * halfy - 2 * bw, 0.16), (halfx - bw / 2, 0, zf), red, bevel=0.04)
    _delete_prefixes(["PinLabel_"])
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(("VIN", "GND", "SCL", "SDA")):
        lb = I.label(pid, 0.9, xs[i], d / 2 - 4.2, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.75


def _fix_ad8232(cfg):
    """bio_board electrode: red sense slab buried the AFE chip; replace with a
    slim frame around the chip, and rebuild header with real AD8232 pinout."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense"])
    mat = I.M("ANIM_Sense_Red", "#EF4444", roughness=0.4, emission="#EF4444", emission_strength=0.3)
    hx, hy, bw = 2.5, 2.0, 0.28
    zf = t + 0.12
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (0, hy - bw / 2, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (0, -hy + bw / 2, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (-hx + bw / 2, 0, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (hx - bw / 2, 0, zf), mat, bevel=0.04)
    _delete_prefixes(["Header_", "PinLabel_"])
    xs = I.header_xs(6, w, margin=3.2)
    y = d / 2 - 1.8
    I.header("Header", xs, y, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(("GND", "3V3", "OUT", "LO-", "LO+", "SDN")):
        lb = I.label(pid, 0.9, xs[i], y - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.72
    # Front board marking sat under the middle electrode jack; chip is already marked.
    _delete_prefixes(["Text_AD8232"])


def _fix_gsr(cfg):
    """GSR module: red sense slab buried the AFE chip; use a slim frame, two
    electrode leads instead of three ECG leads, and a 3-pin VCC/GND/SIG header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense"])
    mat = I.M("ANIM_Sense_Red", "#EF4444", roughness=0.4, emission="#EF4444", emission_strength=0.3)
    hx, hy, bw = 2.5, 2.0, 0.28
    zf = t + 0.12
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (0, hy - bw / 2, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (0, -hy + bw / 2, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (-hx + bw / 2, 0, zf), mat, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (hx - bw / 2, 0, zf), mat, bevel=0.04)
    _delete_prefixes(["ECG_Cable_0"])
    _delete_prefixes(["Header_", "PinLabel_"])
    xs = I.header_xs(3, w, margin=4.5)
    y = d / 2 - 1.8
    I.header("Header", xs, y, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(("VCC", "GND", "SIG")):
        lb = I.label(pid, 0.95, xs[i], y - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.75


def _fix_max9814(cfg):
    """MAX9814 mic board: red slab hid the mic; build a proper electret capsule
    with dark mesh top, MAX9814 amp chip, slim sense ring, 5-pin real header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense", "Mic_Hole", "MEMS"])
    mx, my = -w * 0.22, 0.2
    metal = I.metal("Mic_Metal")
    K.cyl("Mic_Capsule", 2.8, 3.6, (mx, my, t + 1.8), metal, verts=28, bevel=0.3)
    K.cyl("Mic_Mesh", 2.3, 0.35, (mx, my, t + 3.6 + 0.17), I.dark("Mic_Dark"), verts=24, bevel=0.08)
    K.ring("Mic_Rim", 2.95, 2.55, 0.35, (mx, my, t + 3.45), I.M("Mic_Rim", "#3A3F47", roughness=0.35), verts=28)
    red = I.M("ANIM_Sense_Red", "#EF4444", roughness=0.4, emission="#EF4444", emission_strength=0.3)
    K.ring("ANIM_Sense", 2.98, 2.82, 0.22, (mx, my, t + 0.12), red, verts=28)
    I.chip("MAX9814_IC", 4.2, 3.2, 1.2, w * 0.24, 0, t, label_text="MAX9814", pins=8)
    _delete_prefixes(["Header_", "PinLabel_"])
    xs = I.header_xs(5, w, margin=2.6)
    y = d / 2 - 1.8
    I.header("Header", xs, y, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(("VCC", "GND", "OUT", "AGC", "GAIN")):
        lb = I.label(pid, 0.85, xs[i], y - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.66


def _fix_inmp441(cfg):
    """INMP441 I2S MEMS mic: replace red slab with a metal-lid MEMS mic can
    + acoustic port, slim sense ring, and 6-pin I2S header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense", "Mic_Hole", "MEMS"])
    mx, my = -w * 0.20, -0.4
    K.box("MEMS_Can", (4.2, 3.6, 1.8), (mx, my, t + 0.9),
          I.M("MEMS_Lid", "#C9CCD2", metallic=0.85, roughness=0.3), bevel=0.45)
    K.cyl("MEMS_Port", 0.65, 0.14, (mx, my, t + 1.87), I.dark("MEMS_PortDark"), verts=20, bevel=0.02)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.3)
    K.ring("ANIM_Sense", 1.05, 0.78, 0.18, (mx, my, t + 1.86), cyan, verts=24)
    # Small decoupling cap beside the mic.
    K.cyl("MEMS_Cap", 0.9, 1.6, (mx + 4.6, my - 1.2, t + 0.8), I.M("MEMS_CapMat", "#8B6B3E", roughness=0.5), verts=16, bevel=0.15)
    _delete_prefixes(["Header_", "PinLabel_"])
    xs = I.header_xs(6, w, margin=2.2)
    y = d / 2 - 1.8
    I.header("Header", xs, y, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(("VDD", "GND", "SD", "WS", "SCK", "L/R")):
        lb = I.label(pid, 0.85, xs[i], y - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.62


def _fix_sph0645(cfg):
    """SPH0645 I2S MEMS mic: replace red slab with metal MEMS can + port,
    slim cyan sense ring, decoupling cap, and 6-pin I2S header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense", "Mic_Hole", "MEMS"])
    mx, my = -w * 0.20, -0.4
    K.box("MEMS_Can", (4.2, 3.6, 1.8), (mx, my, t + 0.9),
          I.M("MEMS_Lid", "#C9CCD2", metallic=0.85, roughness=0.3), bevel=0.45)
    K.cyl("MEMS_Port", 0.65, 0.14, (mx, my, t + 1.87), I.dark("MEMS_PortDark"), verts=20, bevel=0.02)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.3)
    K.ring("ANIM_Sense", 1.05, 0.78, 0.18, (mx, my, t + 1.86), cyan, verts=24)
    K.cyl("MEMS_Cap", 0.9, 1.6, (mx + 4.6, my - 1.2, t + 0.8), I.M("MEMS_CapMat", "#8B6B3E", roughness=0.5), verts=16, bevel=0.15)
    _delete_prefixes(["Header_", "PinLabel_"])
    xs = I.header_xs(6, w, margin=2.2)
    y = d / 2 - 1.8
    I.header("Header", xs, y, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(("VIN", "GND", "BCLK", "LRCL", "DOUT", "SEL")):
        lb = I.label(pid, 0.85, xs[i], y - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.56


def _fix_ina219(cfg):
    """INA219 current monitor: blue sense box swallowed the sensor can; build
    proper INA219 breakout (chip, R100 shunt, 2-pin terminal, clear LED)."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["Sensor_Can", "Sensor_Vent", "ANIM_Sense"])
    mark = cfg.get("marking", "INA219")
    I.chip(f"{mark}_IC", 4.4, 3.4, 1.3, 1.0, 2.4, t, label_text=mark, pins=8)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.3)
    hx, hy, bw = 2.55, 2.05, 0.26
    zf = t + 0.12
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (1.0, 2.4 + hy - bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (1.0, 2.4 - hy + bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (1.0 - hx + bw / 2, 2.4, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (1.0 + hx - bw / 2, 2.4, zf), cyan, bevel=0.04)
    # Shunt resistor R100 (2512 package) on right-front.
    sx, sy = 5.6, -4.2
    K.box("Shunt_Body", (6.0, 3.0, 1.8), (sx, sy, t + 0.9), I.M("Shunt_Body", "#1A1C20", roughness=0.5), bevel=0.2)
    for i, ex in enumerate((-2.55, 2.55)):
        K.box(f"Shunt_End_{i}", (0.9, 3.05, 1.84), (sx + ex, sy, t + 0.92), I.metal("Shunt_Metal"), bevel=0.1)
    I.label("R100", 0.95, sx, sy, t + 1.84, "#D9DCE0", extrude=0.02, bold=True)
    # 2-pin screw terminal for VIN+/VIN- on left.
    I.screw_terminal("PWR_TERM", -4.6, -3.4, t, poles=2, color=I.BLUE_TERM, pitch=4.2,
                     height=6.2, depth=5.0, width=8.4, entry_side="-x")
    I.label("IN+", 0.8, -6.3, -0.2, t + 0.08, name="TermLabel_0")
    I.label("IN-", 0.8, -2.9, -0.2, t + 0.08, name="TermLabel_1")
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = 9.0 * K.MM
        led.location.y = 4.6 * K.MM


def _fix_ina226(cfg):
    _fix_ina219(cfg)


def _fix_ina3221(cfg):
    """INA3221 3-channel monitor: remove covering sense box; build labelled IC
    with slim cyan frame, three R100 channel shunts (CH1-3), clear LED."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["Sensor_Can", "Sensor_Vent", "ANIM_Sense"])
    I.chip("INA3221_IC", 4.4, 3.4, 1.3, 1.0, 2.4, t, label_text="INA3221", pins=8)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.3)
    hx, hy, bw = 2.55, 2.05, 0.26
    zf = t + 0.12
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (1.0, 2.4 + hy - bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (1.0, 2.4 - hy + bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (1.0 - hx + bw / 2, 2.4, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (1.0 + hx - bw / 2, 2.4, zf), cyan, bevel=0.04)
    for i, cx in enumerate((-6.0, 0.0, 6.0)):
        K.box(f"Shunt_Body_{i}", (4.6, 2.6, 1.6), (cx, -4.6, t + 0.8),
              I.M("Shunt_Body", "#1A1C20", roughness=0.5), bevel=0.18)
        for j, ex in enumerate((-1.85, 1.85)):
            K.box(f"Shunt_End_{i}_{j}", (0.9, 2.65, 1.64), (cx + ex, -4.6, t + 0.82),
                  I.metal("Shunt_Metal"), bevel=0.08)
        I.label("R100", 0.8, cx, -4.6, t + 1.64, "#D9DCE0", extrude=0.02, bold=True)
        I.label(f"CH{i + 1}", 0.85, cx, -2.4, t + 0.08, name=f"ChLabel_{i}")
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = 9.0 * K.MM
        led.location.y = 4.6 * K.MM


def _fix_zmpt101b(cfg):
    """ZMPT101B AC voltage module: rebuild the featureless blue brick as an
    open-frame transformer (laminated core + copper coil + blue bobbin),
    add LM358 + calibration trimpot, real header, and move LED off the hole."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ZMPT_Transformer", "ZMPT_IC", "ANIM_Sense", "Header_", "PinLabel_", "ANIM_LED_Green"])
    tx, ty = -6.0, 0.5
    core = I.M("ZMPT_Core", "#4A5058", metallic=0.5, roughness=0.45)
    bob = I.M("ZMPT_Bobbin", "#1F4FA0", roughness=0.5)
    copper = I.M("ZMPT_Copper", "#B87333", metallic=0.75, roughness=0.35)
    # Laminated E-I core frame: two legs + top/bottom yokes (24.6 tall -> z top 26.2).
    for sx in (-1, 1):
        K.box(f"ZMPT_Leg_{sx}", (3.8, 11.0, 24.6), (tx + sx * 5.1, ty, t + 12.3), core, bevel=0.35)
    for sz, zc in ((1, t + 2.0), (-1, t + 22.6)):
        K.box(f"ZMPT_Yoke_{sz}", (14.0, 11.0, 4.0), (tx, ty, zc), core, bevel=0.35)
    # Copper winding in the core window with bobbin flanges.
    K.cyl("ZMPT_Coil", 2.6, 12.0, (tx, ty, t + 12.3), copper, verts=24, bevel=0.25)
    for k in range(5):
        K.ring(f"ZMPT_Turn_{k}", 2.78, 2.58, 0.45, (tx, ty, t + 7.4 + k * 2.4), I.M("ZMPT_Turn", "#D18B48", metallic=0.8, roughness=0.3), verts=24)
    for k, zf in enumerate((t + 6.3, t + 18.3)):
        K.cyl(f"ZMPT_Flange_{k}", 3.5, 0.8, (tx, ty, zf), bob, verts=24, bevel=0.15)
    # Top label sticker on the top yoke.
    K.box("ZMPT_Label", (9.6, 3.4, 0.14), (tx, ty, t + 24.66), I.white("ZMPT_Label"), bevel=0.04)
    I.label("ZMPT101B", 1.2, tx, ty, t + 24.74, "#1A1A1A", extrude=0.02, bold=True)
    # Subtle amber sense frame around transformer footprint on the PCB.
    amber = I.M("ANIM_Sense_Amber", "#F59E0B", roughness=0.4, emission="#F59E0B", emission_strength=0.25)
    x0, x1, y0, y1 = tx - 7.2, tx + 7.2, ty - 5.7, ty + 5.7
    bw = 0.3
    zf = t + 0.11
    K.box("ANIM_Sense_T", (x1 - x0, bw, 0.14), (tx, y1 - bw / 2, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_B", (x1 - x0, bw, 0.14), (tx, y0 + bw / 2, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, y1 - y0 - 2 * bw, 0.14), (x0 + bw / 2, ty, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, y1 - y0 - 2 * bw, 0.14), (x1 - bw / 2, ty, zf), amber, bevel=0.04)
    # Op-amp + calibration trimpot.
    I.chip("LM358", 5.0, 3.6, 1.4, 10.5, 2.0, t, label_text="LM358", pins=8)
    I.trim_pot("Trim", 15.5, -5.5, t, size=4.8)
    I.label("CAL", 0.75, 15.5, -8.6, t + 0.08, name="CalLabel")
    # Rebuild 4-pin header at right edge with real pinout.
    hx = 14.0
    hy = d / 2 - 1.8
    xs = [hx + x for x in I.header_xs(4, w, margin=3.2)]
    I.header("Header", xs, hy, t, pin_h=8.0)
    for i, pid in enumerate(("VCC", "GND", "OUT", "NC")):
        lb = I.label(pid, 0.9, xs[i], hy - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.72
    # Status LED clear of the top-right mounting hole.
    I.led_node("ANIM_LED_Green", 19.6, 5.0, t, "Green", "#22C55E", r=0.65, h=0.65)
    # Board marking at the front edge.
    I.label("ZMPT101B", 1.5, 9.5, -d / 2 + 2.4, t + 0.08, bold=True, name="BoardMark")


def _fix_sct013(cfg):
    """SCT-013-030 split-core CT: original lead/latch were buried inside the
    torus and the body was under target bbox. Rebuild a proper clamp: thick
    black toroid, visible hinge + red latch, cable boot, top marking, slim band."""
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    R, r_in, thick = 22.7, 9.5, 10.2
    zc = thick / 2
    black = I.M("CT_Plast", "#14161C", roughness=0.55)
    K.ring("CT_Torus", R, r_in, thick, (0, 0, zc), black, verts=56)
    # Hinge (+X) and red latch (-X), protruding just past the torus edge.
    K.box("CT_Hinge", (3.2, 11.0, 4.6), (21.9, 0, zc), I.dark("CT_Hinge"), bevel=0.5)
    K.cyl("CT_HingePin", 0.7, 11.4, (21.9, 0, zc), I.metal("CT_Pin"), rot=(90, 0, 0), verts=16, bevel=0.1)
    K.box("CT_Latch", (3.2, 10.0, 4.0), (-21.9, 0, zc), I.M("CT_Latch", "#C2412F", roughness=0.45), bevel=0.5)
    K.box("CT_LatchClip", (1.2, 4.0, 1.2), (-22.4, 0, zc + 2.3), I.M("CT_LatchClip", "#8F2B1F", roughness=0.5), bevel=0.25)
    # Short cable strain-relief boot exiting the latch side.
    K.cyl("CT_Boot", 2.0, 2.2, (-24.1, 0, zc), I.M("CT_Rubber", "#1A1B1F", roughness=0.7), rot=(0, 90, 0), verts=20, bevel=0.35)
    # Slim amber sense band around the outer equator.
    amber = I.M("ANIM_Sense_Amber", "#F59E0B", roughness=0.4, emission="#F59E0B", emission_strength=0.25)
    K.ring("ANIM_Sense", R + 0.12, R - 0.12, 0.45, (0, 0, zc), amber, verts=56)
    # Flat part marking on the top face.
    I.label("SCT-013", 1.7, 0, -16.2, thick + 0.05, "#D0D0D0", extrude=0.03, bold=True)
    I.label("30A", 1.0, 0, -12.6, thick + 0.05, "#9AA0A8", extrude=0.02)


def _fix_pzem(cfg):
    """PZEM-004T energy meter: terminal overhung the board (out of bbox),
    header pins were 25 mm tall, and the amber slab floated over the IC.
    Rebuild: blue PCB, 4-pin AC terminal, upright CT with window, IC, header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE))
    I.silk_border(w, d, t)
    # 4-pole AC screw terminal, kept within board width.
    tx, ty = -19.2, -d / 2 + 4.0
    I.screw_terminal("PWR_TERM", tx, ty, t, poles=4, color=I.BLUE_TERM, pitch=4.0,
                     height=9.5, depth=8.0, width=18.0, entry_side="+x")
    for i, pid in enumerate(("L", "N", "L'", "N'")):
        I.label(pid, 0.8, tx - 6.0 + i * 4.0, ty + 4.9, t + 0.08, name=f"TermLabel_{i}")
    # Upright current-transformer bobbin with a cable window.
    cx, cy, cz = 2.5, 0.0, t + 12.5
    R, rin, depth = 12.5, 5.5, 6.5
    K.ring("PZEM_CT", R, rin, depth, (cx, cy, cz), I.M("PZEM_CT", "#181A1F", roughness=0.5),
           rot=(90, 0, 0), verts=48)
    copper = I.M("PZEM_Copper", "#B87333", metallic=0.75, roughness=0.35)
    for i, yy in enumerate((cy - depth / 2 - 0.2, cy + depth / 2 + 0.2)):
        K.ring(f"PZEM_Winding_{i}", 9.6, 7.0, 0.45, (cx, yy, cz), copper, rot=(90, 0, 0), verts=40)
    amber = I.M("ANIM_Sense_Amber", "#F59E0B", roughness=0.4, emission="#F59E0B", emission_strength=0.25)
    K.ring("ANIM_Sense", rin + 0.55, rin + 0.22, 0.3, (cx, cy - depth / 2 - 0.35, cz), amber,
           rot=(90, 0, 0), verts=40)
    # Meter IC + electrolytic cap.
    I.chip("PZEM_IC", 6.0, 4.0, 1.4, 20.0, 0.0, t, label_text="PZEM", pins=16)
    K.cyl("PZEM_Cap", 1.9, 4.2, (18.0, -4.8, t + 2.1),
          I.M("PZEM_CapMat", "#1F4E9A", roughness=0.45), verts=20, bevel=0.25)
    K.cyl("PZEM_CapTop", 1.55, 0.25, (18.0, -4.8, t + 4.2), I.metal("PZEM_CapTop"), verts=18, bevel=0.05)
    # 4-pin TTL header at right, real pinout.
    xs = [15.5 + x for x in I.header_xs(4, w, margin=3.2)]
    hy = d / 2 - 1.8
    I.header("Header", xs, hy, t, pin_h=8.0)
    for i, pid in enumerate(("5V", "RX", "TX", "GND")):
        lb = I.label(pid, 0.9, xs[i], hy - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.72
    I.led_node("ANIM_LED_Green", 21.5, 5.2, t, "Green", "#22C55E", r=0.6, h=0.6)
    I.label("PZEM-004T", 1.5, 2.0, -d / 2 + 2.2, t + 0.08, bold=True)


def _fix_max17043(cfg):
    """MAX17043 LiPo fuel gauge: remove covering sense box; build labelled IC
    with slim cyan frame, 2-pin JST battery connector, resistor, clear LED."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["Sensor_Can", "Sensor_Vent", "ANIM_Sense"])
    I.chip("MAX17043_IC", 5.0, 3.6, 1.2, 1.2, 2.4, t, label_text="MAX17043", pins=8)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.3)
    hx, hy, bw = 2.85, 2.15, 0.26
    zf = t + 0.12
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (1.2, 2.4 + hy - bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (1.2, 2.4 - hy + bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (1.2 - hx + bw / 2, 2.4, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (1.2 + hx - bw / 2, 2.4, zf), cyan, bevel=0.04)
    # 2-pin JST battery connector.
    jx, jy = -6.2, -3.4
    K.box("JST_Body", (6.2, 4.2, 3.2), (jx, jy, t + 1.6), I.white("JST_White"), bevel=0.4)
    K.box("JST_Opening", (4.6, 0.18, 1.7), (jx, jy - 2.13, t + 1.75), I.dark("JST_Dark"), bevel=0.05)
    for i, px in enumerate((-1.25, 1.25)):
        K.cyl(f"JST_Pin_{i}", 0.35, 1.2, (jx + px, jy - 1.7, t + 1.75), I.metal(), rot=(90, 0, 0), verts=8, bevel=0.03)
    I.label("B+", 0.75, jx - 1.4, jy - 2.9, t + 0.08, name="JstLabel_0")
    I.label("B-", 0.75, jx + 1.4, jy - 2.9, t + 0.08, name="JstLabel_1")
    # SMD resistor.
    rx, ry = 7.0, -4.2
    K.box("Res_Body", (3.2, 1.7, 0.8), (rx, ry, t + 0.4), I.M("Res_Body", "#1A1C20", roughness=0.5), bevel=0.1)
    for i, ex in enumerate((-1.35, 1.35)):
        K.box(f"Res_End_{i}", (0.5, 1.75, 0.84), (rx + ex, ry, t + 0.42), I.metal("Res_Metal"), bevel=0.05)
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = 9.0 * K.MM
        led.location.y = 4.6 * K.MM


def _fix_reed(cfg):
    """KY-025 reed switch module: generic board had no reed switch, oversized
    overflowing marking, sense box on hole and trimpot on hole. Rebuild."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    I.pcb(cfg, w, d, t, cfg.get("color", I.PCB_BLUE))
    I.silk_border(w, d, t)
    # 4-pin header (VCC GND DO AO).
    xs = I.header_xs(4, w, margin=3.2)
    hy = d / 2 - 2.0
    I.header("Header", xs, hy, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(("VCC", "GND", "DO", "AO")):
        lb = I.label(pid, 0.95, xs[i], hy - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.72
    # Glass reed switch tube with two internal metal reeds and end seals.
    rx, ry, rz = -8.4, -1.2, t + 1.35
    glass = I.M("Reed_Glass", "#CFE4F2", roughness=0.08, coat=0.85, alpha=0.35)
    K.cyl("Reed_Glass", 1.35, 11.0, (rx, ry, rz), glass, rot=(0, 90, 0), verts=24, bevel=0.0)
    for i, ex in enumerate((-4.9, 4.9)):
        K.cyl(f"Reed_Seal_{i}", 1.5, 1.0, (rx + ex, ry, rz), I.M("Reed_Seal", "#2A2D33", roughness=0.45),
              rot=(0, 90, 0), verts=20, bevel=0.15)
    for i, cx in enumerate((-2.3, 2.3)):
        K.cyl(f"Reed_Contact_{i}", 0.32, 4.2, (rx + cx, ry, rz), I.metal("Reed_Metal"),
              rot=(0, 90, 0), verts=10, bevel=0.05)
    # Axial leads to pads.
    for i, ex in enumerate((-6.1, 6.1)):
        K.cyl(f"Reed_Lead_{i}", 0.3, 2.4, (rx + ex, ry, rz - 0.4), I.metal("Reed_Lead"),
              rot=(0, 90, 0), verts=8, bevel=0.03)
    # Slim cyan sense frame around the reed tube footprint.
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.25)
    x0, x1, y0, y1 = rx - 5.9, rx + 5.9, ry - 1.9, ry + 1.9
    bw = 0.26
    zf = t + 0.11
    K.box("ANIM_Sense_T", (x1 - x0, bw, 0.14), (rx, y1 - bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_B", (x1 - x0, bw, 0.14), (rx, y0 + bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, y1 - y0 - 2 * bw, 0.14), (x0 + bw / 2, ry, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, y1 - y0 - 2 * bw, 0.14), (x1 - bw / 2, ry, zf), cyan, bevel=0.04)
    # LM393 comparator and trimpot clear of the mounting holes.
    I.chip("LM393", 4.2, 3.0, 1.2, 0.2, 0.8, t, label_text="LM393", pins=8)
    I.trim_pot("Trim", 8.8, -2.2, t, size=4.4)
    I.led_node("ANIM_LED_Green", 11.2, 2.9, t, "Green", "#22C55E", r=0.65, h=0.65)
    I.label("KY-025", 1.3, 0.0, -d / 2 + 1.7, t + 0.08, bold=True)


def _fix_lj12a3(cfg):
    """LJ12A3 inductive proximity switch: rebuild as a vertical M12 barrel with
    thread ridges, two hex nuts, black sensing cap with amber sense ring,
    indicator LED, side marking and a 3-wire cable stub."""
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    steel = I.steel("LJ_Steel")
    dark = I.M("LJ_Dark", "#16181D", roughness=0.45)
    body_r, body_h = 5.9, 13.8
    K.cyl("LJ_Barrel", body_r, body_h, (0, 0, body_h / 2), steel, verts=32, bevel=0.35)
    # Thread ridges along the barrel.
    for k in range(8):
        K.ring(f"LJ_Thread_{k}", body_r + 0.22, body_r - 0.15, 0.42, (0, 0, 1.4 + k * 1.45),
               I.steel("LJ_ThreadMat"), verts=28)
    # Two hex mounting nuts.
    for i, zc in enumerate((3.2, 6.2)):
        K.ring(f"LJ_Nut_{i}", 8.7, 5.95, 2.4, (0, 0, zc), I.M("LJ_Nut", "#A7ADB5", metallic=0.85, roughness=0.35), verts=6)
    # Black sensing cap + amber sense ring.
    K.cyl("LJ_Face", 5.9, 1.6, (0, 0, body_h + 0.8), dark, verts=32, bevel=0.3)
    K.cyl("LJ_FaceDisc", 3.8, 0.25, (0, 0, body_h + 1.72), I.M("LJ_FaceMat", "#7A241C", roughness=0.4), verts=24, bevel=0.08)
    amber = I.M("ANIM_Sense_Amber", "#F59E0B", roughness=0.4, emission="#F59E0B", emission_strength=0.3)
    K.ring("ANIM_Sense", 6.05, 5.55, 0.35, (0, 0, body_h + 1.45), amber, verts=32)
    # Orange indicator LED on the front of the barrel.
    K.cyl("ANIM_LED_Orange", 0.55, 0.5, (0, -body_r - 0.02, 11.8),
          I.M("ANIM_LED_OrangeMat", "#F59E0B", roughness=0.25, emission="#F59E0B", emission_strength=0.4, coat=0.3),
          rot=(90, 0, 0), verts=16, bevel=0.12)
    # Laser marking on the front flat of the upper nut.
    I.label("LJ12A3", 0.78, 0, -7.58, 6.2, "#1F2226", rot=(90, 0, 0), extrude=0.02, bold=True)
    # Cable strain-relief boot + 3-wire pigtail near the rear.
    K.cyl("LJ_Boot", 1.25, 1.7, (0, 7.5, 2.2), I.M("LJ_Rubber", "#1A1B1F", roughness=0.7),
          rot=(90, 0, 0), verts=20, bevel=0.3)
    for i, (col, ox) in enumerate((("#7A4A2B", -0.7), ("#1F4FA8", 0.0), ("#18181B", 0.7))):
        pts = [(ox, 8.25, 2.2), (ox, 8.35, 1.35), (ox * 0.8, 8.15, 0.55)]
        I.wire(f"LJ_Wire_{i}", pts, 0.34, col)


def _fix_anemometer(cfg):
    """3-cup anemometer: original flat drum cups, embedded cyan box and
    undersized bbox (29x32x50 vs 39x44x69). Rebuild with proper tangential
    conical cups on radial arms, taller mast, hub and slim sense ring."""
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    # Base flange + cable.
    dark = I.M("An_Hub", "#20242A", roughness=0.5)
    steel = I.M("An_Mast", "#8A9098", metallic=0.8, roughness=0.4)
    K.cyl("An_Mount", 4.6, 2.0, (0, 0, 1.0), dark, verts=24, bevel=0.35)
    for k in range(3):
        ang = math.radians(k * 120 + 60)
        K.cyl(f"An_BaseScrew_{k}", 0.55, 0.4, (math.cos(ang) * 3.4, math.sin(ang) * 3.4, 2.1),
              I.metal("An_Screw"), verts=10, bevel=0.08)
    I.wire("An_Cable", [(0, -3.6, 1.1), (0, -7.0, 0.7), (1.8, -10.5, 0.55)], 0.85, "#1A1A1A")
    K.cyl("An_CableBoot", 1.15, 1.6, (0, -4.0, 1.1), I.M("An_Rubber", "#1A1B1F", roughness=0.7),
          rot=(90, 0, 0), verts=16, bevel=0.25)
    # Tall mast + bearing collar.
    mast_h = 62.0
    K.cyl("An_Mast", 1.6, mast_h, (0, 0, 1.5 + mast_h / 2), steel, verts=24, bevel=0.25)
    K.cyl("An_Collar", 2.8, 3.0, (0, 0, 62.2), dark, verts=24, bevel=0.4)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.25)
    K.ring("ANIM_Sense", 2.95, 2.45, 0.4, (0, 0, 61.0), cyan, verts=28)
    # Hub + gold spin marker.
    zc = 64.5
    K.cyl("An_Hub", 3.2, 2.4, (0, 0, zc), dark, verts=24, bevel=0.5)
    gold = I.gold("Spin_Mark")
    K.cyl("ANIM_Spin_Z_An_Hub", 1.5, 0.9, (0, 0, zc + 1.55), gold, verts=20, bevel=0.15)
    K.box("ANIM_Spin_Z_Mark", (2.6, 0.45, 0.25), (0.9, 0, zc + 2.08), gold, bevel=0.06)
    # Three radial arms + tangential conical cups.
    r_arm = 19.8
    cup_mat = I.M("An_Cup", "#D94A38", roughness=0.5)
    cup_dark = I.M("An_CupInner", "#7E2A20", roughness=0.55)
    arm_m = I.M("An_Arm", "#9AA0A8", metallic=0.75, roughness=0.35)
    for k in range(3):
        a = math.radians(k * 120)
        ca, sa = math.cos(a), math.sin(a)
        # arm along radial direction
        r_mid = (2.2 + r_arm) / 2
        K.box(f"An_Arm_{k}", (r_arm - 2.2, 0.9, 0.85), (ca * r_mid, sa * r_mid, zc),
              arm_m, rot=(0, 0, math.degrees(a)), bevel=0.12)
        cx, cy = ca * r_arm, sa * r_arm
        # tangent (counterclockwise) = (-sin a, cos a)
        tx, ty = -sa, ca
        phi = math.degrees(a) + 180.0
        depth = 5.6
        K.cone(f"An_Cup_{k}", 2.8, 4.5, depth, (cx, cy, zc), cup_mat,
               rot=(90, 0, phi), verts=28, bevel=0.35)
        mx, my = cx + tx * (depth / 2 + 0.02), cy + ty * (depth / 2 + 0.02)
        K.cyl(f"An_CupInner_{k}", 3.85, 0.22, (mx, my, zc), cup_dark,
              rot=(90, 0, phi), verts=24, bevel=0.0)
        K.ring(f"An_CupRim_{k}", 4.62, 4.15, 0.5, (cx + tx * depth / 2, cy + ty * depth / 2, zc),
               cup_mat, rot=(90, 0, phi), verts=28)


def _fix_rain_gauge(cfg):
    """Tipping-bucket rain gauge: original funnel floated 15 mm above the
    body, cyan sense box poked through, cable/level were detached/buried and
    height missed target. Rebuild with connected body, tapered funnel, rim,
    recessed screen, drain, slim sense ring, label and attached cable."""
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    body_m = I.M("RG_Body", "#23272E", roughness=0.6)
    funnel_m = I.M("RG_Funnel", "#2C323B", roughness=0.5)
    dark = I.M("RG_Dark", "#12151A", roughness=0.55)
    # Base + body + top collar.
    K.box("RG_Base", (126, 126, 3.0), (0, 0, 1.5), I.M("RG_Base", "#14161A", roughness=0.6), bevel=0.8)
    K.box("RG_Body", (120, 120, 74.0), (0, 0, 37.0), body_m, bevel=2.0)
    K.box("RG_TopCap", (130, 130, 4.0), (0, 0, 76.0), funnel_m, bevel=1.0)
    # Tapered square funnel from 126 mm at z=78 to 160 mm at z=100.
    r_bot = 126.0 / math.sqrt(2.0)
    r_top = 160.0 / math.sqrt(2.0)
    K.cone("RG_Funnel", r_bot, r_top, 22.0, (0, 0, 89.0), funnel_m,
           rot=(0, 0, 45), verts=4, bevel=0.8)
    # Raised rim (z 100..103.5, outer 160).
    for i, (sx, sy, px, py) in enumerate(((160, 6, 0, 77), (160, 6, 0, -77),
                                           (6, 148, 77, 0), (6, 148, -77, 0))):
        K.box(f"RG_Rim_{i}", (sx, sy, 3.5), (px, py, 101.75), funnel_m, bevel=0.5)
    # Recessed dark screen area + drain + sieve grid.
    K.box("RG_Recess", (148, 148, 0.9), (0, 0, 99.85), dark, bevel=0.2)
    K.cyl("RG_Drain", 11.0, 0.7, (0, 0, 100.35), I.M("RG_DrainDark", "#05070A", roughness=0.6), verts=28, bevel=0.1)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.25)
    K.ring("ANIM_Sense", 14.4, 11.6, 0.32, (0, 0, 100.32), cyan, verts=28)
    sieve_m = I.M("RG_Sieve", "#3B424C", metallic=0.4, roughness=0.45)
    for k in range(5):
        off = -44 + k * 22
        K.box(f"RG_SieveX_{k}", (144, 1.2, 0.7), (0, off, 100.75), sieve_m, bevel=0.1)
        K.box(f"RG_SieveY_{k}", (1.2, 144, 0.7), (off, 0, 100.75), sieve_m, bevel=0.1)
    # Cable strain relief + lead attached to the lower front of the body.
    K.cyl("RG_Boot", 2.2, 4.0, (0, -61.0, 8.0), I.M("RG_Rubber", "#1A1B1F", roughness=0.7),
          rot=(90, 0, 0), verts=16, bevel=0.3)
    I.wire("RG_Cable", [(0, -62.5, 8.0), (0, -68.0, 5.5), (3.0, -73.0, 4.5)], 1.05, "#1A1A1A")
    # Front label plate.
    K.box("RG_Label", (52, 0.8, 13), (0, -60.4, 42), I.white("RG_LabelMat"), bevel=0.15)
    I.label("RAIN GAUGE", 4.6, 0, -60.9, 42, "#1A1A1A", rot=(90, 0, 0), extrude=0.12, bold=True)


def _fix_max6675(cfg):
    """MAX6675 thermocouple module: amber slab floated over the IC, generic
    P1..P4 header, stray black CT box, LED on hole ring. Rebuild details."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense", "CT_Jack", "Header_", "PinLabel_"])
    # Slim cyan sense frame around the MAX6675 IC.
    cx, cy = -w * 0.15, 0.0
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.3)
    hx, hy, bw = 3.85, 2.85, 0.3
    zf = t + 0.11
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (cx, cy + hy - bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (cx, cy - hy + bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (cx - hx + bw / 2, cy, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (cx + hx - bw / 2, cy, zf), cyan, bevel=0.04)
    # Electrolytic cap where the stray black box was.
    K.cyl("PZ_Cap", 2.2, 4.0, (w * 0.3, -d * 0.15, t + 2.0),
          I.M("PZ_CapMat", "#1F4E9A", roughness=0.45), verts=20, bevel=0.25)
    K.cyl("PZ_CapTop", 1.8, 0.25, (w * 0.3, -d * 0.15, t + 4.05), I.metal("PZ_CapTop"), verts=18, bevel=0.05)
    # 5-pin SPI header with real pinout.
    xs = I.header_xs(5, w, margin=4.0)
    hy_h = d / 2 - 1.8
    I.header("Header", xs, hy_h, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(("GND", "VCC", "SCK", "CS", "SO")):
        lb = I.label(pid, 0.9, xs[i], hy_h - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.66
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = 8.0 * K.MM
        led.location.y = 5.4 * K.MM
    I.label("MAX6675", 1.4, 4.5, -d / 2 + 2.2, t + 0.08, bold=True)


def _fix_max31865(cfg):
    """MAX31865 RTD module: 4-pole terminal overhung the board (42 vs 37 mm)
    and covered the left hole, amber slab hid the IC, header was generic.
    Rebuild with in-bounds terminal, labelled IC, Rref, 8-pin SPI header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_NONE", "ANIM_Sense", "CT_Jack", "Meter_IC", "PWR_TERM", "Header_", "PinLabel_", "ANIM_LED_Green"])
    # The original overhanging terminal shifted the whole PCB during I.build
    # normalization; anchor new parts to the actual PCB centre.
    pcb = _find("PCB")
    pcx = pcb.location.x / K.MM if pcb is not None else 0.0
    pcy = pcb.location.y / K.MM if pcb is not None else 0.0
    # In-bounds 4-pole PT100 terminal, clear of the left mounting holes.
    tx, ty = pcx - w / 2 + 9.3, pcy - 4.0
    I.screw_terminal("PWR_TERM", tx, ty, t, poles=4, color=I.BLUE_TERM, pitch=4.0,
                     height=9.5, depth=5.5, width=18.0, entry_side="+x")
    I.label("PT100", 0.8, tx, ty + 3.4, t + 0.08, name="TermLabel")
    # MAX31865 IC with slim cyan sense frame.
    cx, cy = pcx + 6.5, pcy + 0.5
    I.chip("MAX31865_IC", 6.5, 4.5, 1.4, cx, cy, t, label_text="MAX31865", pins=16)
    cyan = I.M("ANIM_Sense_Cyan", "#22D3EE", roughness=0.4, emission="#22D3EE", emission_strength=0.3)
    hx, hy, bw = 3.6, 2.6, 0.28
    zf = t + 0.11
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (cx, cy + hy - bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (cx, cy - hy + bw / 2, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (cx - hx + bw / 2, cy, zf), cyan, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (cx + hx - bw / 2, cy, zf), cyan, bevel=0.04)
    # Precision Rref resistor + decoupling cap.
    rx, ry = pcx + 6.5, pcy - 5.2
    K.box("Rref_Body", (3.4, 1.8, 0.8), (rx, ry, t + 0.4), I.M("Rref_Body", "#1A1C20", roughness=0.5), bevel=0.1)
    for i, ex in enumerate((-1.45, 1.45)):
        K.box(f"Rref_End_{i}", (0.5, 1.85, 0.84), (rx + ex, ry, t + 0.42), I.metal("Rref_Metal"), bevel=0.05)
    I.label("400R", 0.72, rx, ry, t + 0.84, "#D9DCE0", extrude=0.02, bold=True)
    K.cyl("Ref_Cap", 1.3, 2.2, (pcx + 11.8, pcy + 4.4, t + 1.1),
          I.M("Ref_CapMat", "#C9A227", roughness=0.5), verts=16, bevel=0.18)
    # 8-pin SPI header with real MAX31865 pinout.
    xs = [pcx + x for x in I.header_xs(8, w, margin=2.4)]
    hy_h = pcy + d / 2 - 1.8
    I.header("Header", xs, hy_h, t, pin_h=max(4.5, h - t - 2.0), base_size=2.1)
    for i, pid in enumerate(("VIN", "3V3", "GND", "CLK", "SDO", "SDI", "CS", "RDY")):
        lb = I.label(pid, 0.8, xs[i], hy_h - 2.35, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.52
    I.led_node("ANIM_LED_Green", pcx + 12.6, pcy + 1.6, t, "Green", "#22C55E", r=0.55, h=0.55)
    I.label("MAX31865", 1.4, pcx + 2.0, pcy - d / 2 + 2.2, t + 0.08, bold=True)


def _fix_pn532(cfg):
    """PN532 NFC V3: generic RFID board had RC522 marking, MFRC522 chip under
    an amber slab, unlabeled header, coil crossing corner holes, LED on hole.
    Rebuild as PN532 module with clear antenna coil, chip, DIP switch, labels."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense", "Ant_", "MFRC522", "Text_RC522", "ANIM_LED_Red", "Header_", "PinLabel_"])
    # Antenna coil inset inside the corner mounting holes.
    gold = I.gold("RFID_Antenna")
    for k, off in enumerate((5.6, 6.8, 8.0)):
        hx, hy = w / 2 - off, d / 2 - off
        K.box(f"Ant_Top_{k}", (2 * hx, 0.35, 0.08), (0, hy, t + 0.05), gold, bevel=0.0)
        K.box(f"Ant_Bot_{k}", (2 * hx, 0.35, 0.08), (0, -hy, t + 0.05), gold, bevel=0.0)
        K.box(f"Ant_L_{k}", (0.35, 2 * hy, 0.08), (-hx, 0, t + 0.05), gold, bevel=0.0)
        K.box(f"Ant_R_{k}", (0.35, 2 * hy, 0.08), (hx, 0, t + 0.05), gold, bevel=0.0)
    # PN532 controller IC + slim amber sense frame.
    cx, cy = 0.0, 0.6
    I.chip("PN532_IC", 6.0, 6.0, 1.4, cx, cy, t, label_text="PN532", pins=32)
    amber = I.M("ANIM_Sense_Amber", "#F59E0B", roughness=0.4, emission="#F59E0B", emission_strength=0.28)
    hx, hy, bw = 3.35, 3.35, 0.28
    zf = t + 0.11
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (cx, cy + hy - bw / 2, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (cx, cy - hy + bw / 2, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (cx - hx + bw / 2, cy, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (cx + hx - bw / 2, cy, zf), amber, bevel=0.04)
    # 2-position DIP switch for interface selection.
    dx, dy = 7.4, -7.0
    K.box("DIP_Body", (8.0, 4.2, 2.2), (dx, dy, t + 1.1), I.M("DIP_Red", "#B3232B", roughness=0.45), bevel=0.3)
    for i, ox in enumerate((-2.0, 2.0)):
        K.box(f"DIP_Slot_{i}", (2.4, 2.4, 0.5), (dx + ox, dy, t + 2.2), I.dark("DIP_Slot"), bevel=0.1)
        K.box(f"DIP_Slider_{i}", (1.2, 1.6, 0.7), (dx + ox + (0.5 if i == 0 else -0.5), dy, t + 2.5),
              I.white("DIP_Slider"), bevel=0.15)
    # Decoupling caps near IC.
    for i, (px, py) in enumerate(((-6.0, -5.6), (-8.4, -4.2))):
        K.cyl(f"PN532_Cap_{i}", 1.0, 2.0, (px, py, t + 1.0),
              I.M("PN532_CapMat", "#C9A227", roughness=0.5), verts=14, bevel=0.15)
    # 8-pin header with SPI/UART pin labels.
    xs = I.header_xs(8, w, margin=4.0, spacing=2.4)
    hy_h = d / 2 - 1.6
    I.header("Header", xs, hy_h, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(("SCK", "MISO", "MOSI", "SS", "VCC", "GND", "RST", "IRQ")):
        lb = I.label(pid, 0.8, xs[i], hy_h - 2.4, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.5
    I.led_node("ANIM_LED_Red", 12.6, -17.0, t, "Red", "#EF4444", r=0.55, h=0.55)
    I.label("PN532", 1.8, 0.0, -d / 2 + 3.0, t + 0.08, bold=True)
    I.label("NFC V3", 1.0, 0.0, -d / 2 + 1.4, t + 0.08, name="BoardSubMark")


def _fix_rdm6300(cfg):
    """RDM6300 125 kHz reader: generic RC522 board with hidden chip, unlabeled
    header, coil crossing holes, LED on hole. Rebuild for RDM6300."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ANIM_Sense", "Ant_", "MFRC522", "MFRC522", "Text_RC522", "ANIM_LED_Red",
                      "Header_", "PinLabel_", "Crystal"])
    gold = I.gold("RFID_Antenna")
    for k, off in enumerate((5.8, 7.0, 8.2)):
        hx, hy = w / 2 - off, d / 2 - off
        K.box(f"Ant_Top_{k}", (2 * hx, 0.35, 0.08), (0, hy, t + 0.05), gold, bevel=0.0)
        K.box(f"Ant_Bot_{k}", (2 * hx, 0.35, 0.08), (0, -hy, t + 0.05), gold, bevel=0.0)
        K.box(f"Ant_L_{k}", (0.35, 2 * hy, 0.08), (-hx, 0, t + 0.05), gold, bevel=0.0)
        K.box(f"Ant_R_{k}", (0.35, 2 * hy, 0.08), (hx, 0, t + 0.05), gold, bevel=0.0)
    cx, cy = 0.0, 0.4
    I.chip("RDM6300_IC", 6.0, 5.0, 1.4, cx, cy, t, label_text="RDM6300", pins=16)
    amber = I.M("ANIM_Sense_Amber", "#F59E0B", roughness=0.4, emission="#F59E0B", emission_strength=0.28)
    hx, hy, bw = 3.35, 2.85, 0.28
    zf = t + 0.11
    K.box("ANIM_Sense_T", (2 * hx, bw, 0.14), (cx, cy + hy - bw / 2, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_B", (2 * hx, bw, 0.14), (cx, cy - hy + bw / 2, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_L", (bw, 2 * hy - 2 * bw, 0.14), (cx - hx + bw / 2, cy, zf), amber, bevel=0.04)
    K.box("ANIM_Sense_R", (bw, 2 * hy - 2 * bw, 0.14), (cx + hx - bw / 2, cy, zf), amber, bevel=0.04)
    K.cyl("Crystal", 1.8, 1.2, (-6.5, 4.9, t + 0.6), I.metal("Crystal_Metal"), verts=20, bevel=0.2)
    K.cyl("RDM_Cap", 1.0, 2.0, (6.6, 4.9, t + 1.0), I.M("RDM_CapMat", "#C9A227", roughness=0.5), verts=14, bevel=0.15)
    # 4-pin UART header.
    xs = I.header_xs(4, w, margin=3.2)
    hy_h = d / 2 - 1.8
    I.header("Header", xs, hy_h, t, pin_h=max(4.5, h - t - 2.0))
    for i, pid in enumerate(("VCC", "GND", "TX", "RX")):
        lb = I.label(pid, 0.9, xs[i], hy_h - 2.35, t + 0.08, name=f"PinLabel_{i}")
        lb.scale.x = 0.72
    I.led_node("ANIM_LED_Red", 11.6, -13.0, t, "Red", "#EF4444", r=0.55, h=0.55)
    I.label("RDM6300", 1.6, 0.0, -d / 2 + 2.8, t + 0.08, bold=True)
    I.label("125kHz", 0.9, 0.0, -d / 2 + 1.2, t + 0.08, name="BoardSubMark")


def _fix_slide_pot(cfg):
    """Slide pot 10k module: undersized bbox (65.7x20.6 vs 70.1x23.3) and a
    chunky purple slab on the knob. Rebuild full-size body, track, knob with
    slim sense strip, mounting tabs, 3 pins and pin labels."""
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    base_m = I.M("SP_Black", "#14161C", roughness=0.6)
    track_m = I.M("SP_Track", "#2A2E35", roughness=0.4)
    # Full-size body, 20.5 deep.
    base_d = 20.5
    K.box("SP_Base", (66.5, base_d, 2.2), (0, 0, 1.1), base_m, bevel=0.35)
    # Raised track + resistive strip.
    K.box("SP_Track", (52.0, 5.0, 1.0), (0, -1.0, 2.7), track_m, bevel=0.12)
    K.box("SP_TrackLine", (50.5, 0.7, 0.12), (0, -1.0, 3.25),
          I.M("SP_TrackLine", "#8E949C", metallic=0.6, roughness=0.35), bevel=0.02)
    # Slider knob at left third.
    kx, ky = -19.6, -1.0
    K.box("SP_Knob", (8.0, 11.5, 5.6), (kx, ky, 5.0), I.M("SP_Knob", "#C8CCD2", roughness=0.45), bevel=1.2)
    K.box("SP_KnobGrip", (6.2, 3.0, 1.0), (kx, ky, 8.3), I.dark("SP_Grip"), bevel=0.2)
    purple = I.M("ANIM_Sense_Purple", "#A78BFA", roughness=0.4, emission="#A78BFA", emission_strength=0.25)
    K.box("ANIM_Sense", (5.6, 0.55, 0.2), (kx, ky - 2.1, 8.9), purple, bevel=0.05)
    # Scale ticks along the front edge of the body.
    tick_m = I.silk()
    for k in range(5):
        K.box(f"SP_Tick_{k}", (0.35, 1.2, 0.06), (-20.0 + k * 10.0, -5.4, 2.23), tick_m, bevel=0.0)
    # Metal mounting tabs reaching x = +/-35.05 (width 70.1).
    for i, sx in enumerate((-1, 1)):
        tx = sx * 33.95
        K.box(f"SP_Tab_{i}", (2.2, 4.0, 1.4), (tx, -9.65, 1.1), I.metal("SP_Tab"), bevel=0.12)
        K.cyl(f"SP_TabHole_{i}", 0.42, 0.08, (sx * 34.4, -9.65, 1.82), I.dark("SP_Hole"), verts=12, bevel=0.0)
    # 3 rear pins exiting the back edge to y = +11.65 (depth 23.3).
    for k, x in enumerate((-2.54, 0.0, 2.54)):
        K.cyl(f"SP_Pin_{k}", 0.32, 3.2, (x, 10.05, 1.0), I.metal("SP_PinMetal"),
              rot=(90, 0, 0), verts=8, bevel=0.03)
    for k, (x, pid) in enumerate(((-2.54, "GND"), (0.0, "SIG"), (2.54, "VCC"))):
        I.label(pid, 0.72, x, 8.4, 2.28, name=f"PinLabel_{k}")


def _fix_fsr402(cfg):
    """FSR-402 force sensor: original pad and tail were disconnected, red slab
    floated over the pad and bbox was undersized. Rebuild flat sensor with
    connected tail, interdigitated pad pattern, traces, 2-pin connector."""
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    pad_r = d / 2
    px = -w / 2 + pad_r
    # Sensing pad: dark base + film + interdigitated electrode rings.
    K.cyl("FSR_Base", pad_r, 1.2, (px, 0, 0.6), I.M("FSR_Base", "#1E2228", roughness=0.55), verts=36, bevel=0.25)
    K.cyl("FSR_Film", pad_r - 0.1, 0.35, (px, 0, 1.375), I.M("FSR_Film", "#2C323A", roughness=0.45), verts=36, bevel=0.08)
    trace_m = I.M("FSR_Trace", "#A33A2A", roughness=0.5)
    for k, r_out in enumerate((4.2, 3.1, 2.0)):
        K.ring(f"FSR_Ring_{k}", r_out, r_out - 0.38, 0.1, (px, 0, 1.6), trace_m, verts=32)
    K.cyl("FSR_Center", 0.95, 0.12, (px, 0, 1.61), trace_m, verts=20, bevel=0.02)
    red = I.M("ANIM_Sense_Red", "#EF4444", roughness=0.4, emission="#EF4444", emission_strength=0.25)
    K.ring("ANIM_Sense", pad_r - 0.22, pad_r - 0.48, 0.16, (px, 0, 1.62), red, verts=36)
    # Flexible tail connected to the pad, extending to x = +18.9.
    tx0, tx1 = px + pad_r - 0.7, w / 2
    tlen = tx1 - tx0
    tcx = (tx0 + tx1) / 2
    K.box("FSR_Tail", (tlen, 5.2, 0.9), (tcx, 0, 0.45), I.M("FS_Tail", "#20242A", roughness=0.6), bevel=0.2)
    silver = I.metal("FSR_Silver")
    for i, sy in enumerate((-0.8, 0.8)):
        K.box(f"FSR_Trace_{i}", (tlen - 5.5, 0.55, 0.08), (tcx - 2.6, sy, 0.94), silver, bevel=0.0)
    # 2-pin connector at the tail end (top z = 3.2).
    cx = w / 2 - 1.7
    K.box("FSR_Conn", (3.4, 4.8, 2.2), (cx, 0, 1.1), I.black("FSR_ConnMat"), bevel=0.3)
    for i, sy in enumerate((-1.27, 1.27)):
        K.cyl(f"FSR_Pin_{i}", 0.35, 1.0, (cx, sy, 2.7), silver, verts=10, bevel=0.04)
    I.label("FSR-402", 0.75, 4.0, 1.75, 0.96, "#C9CCD0", extrude=0.02, bold=True)


def _fix_flex22(cfg):
    """2.2-inch flex sensor: original was a thin rod with floating gold/red
    bars and undersized bbox (47.5x1.3 vs 51.6x3.2). Rebuild flat strip with
    interdigitated ink pattern, silver traces, slim sense frame, 2-pin connector."""
    w, d, h = cfg["bbox"]
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)
    K.box("FS_Strip", (w, d, 0.9), (0, 0, 0.45), I.M("FS_Strip", "#1A1E24", roughness=0.55), bevel=0.25)
    # Active ink area on left/middle.
    ax = -9.0
    K.box("FS_Active", (26.0, 2.3, 0.22), (ax, 0, 1.01), I.M("FS_InkPlate", "#555B63", metallic=0.35, roughness=0.45), bevel=0.1)
    ink = I.M("FS_InkDark", "#14171C", roughness=0.5)
    for k in range(10):
        fx = -20.0 + k * 2.25
        fy = 0.42 if k % 2 == 0 else -0.42
        K.box(f"FS_Finger_{k}", (0.42, 1.25, 0.06), (fx, fy, 1.15), ink, bevel=0.02)
    # Twin silver traces to the connector.
    silver = I.metal("FS_Silver")
    for i, sy in enumerate((-0.62, 0.62)):
        K.box(f"FS_Trace_{i}", (18.5, 0.42, 0.1), (13.2, sy, 0.95), silver, bevel=0.02)
    # Slim red sense frame around the active area.
    red = I.M("ANIM_Sense_Red", "#EF4444", roughness=0.4, emission="#EF4444", emission_strength=0.25)
    x0, x1, y0, y1 = ax - 13.15, ax + 13.15, -1.38, 1.38
    bw = 0.18
    zf = 0.96
    K.box("ANIM_Sense_T", (x1 - x0, bw, 0.1), (ax, y1 - bw / 2, zf), red, bevel=0.02)
    K.box("ANIM_Sense_B", (x1 - x0, bw, 0.1), (ax, y0 + bw / 2, zf), red, bevel=0.02)
    K.box("ANIM_Sense_L", (bw, y1 - y0 - 2 * bw, 0.1), (x0 + bw / 2, 0, zf), red, bevel=0.02)
    K.box("ANIM_Sense_R", (bw, y1 - y0 - 2 * bw, 0.1), (x1 - bw / 2, 0, zf), red, bevel=0.02)
    # 2-pin connector at right end (top of pins at z = 3.2).
    cx = w / 2 - 2.2
    K.box("FS_Conn", (3.8, 3.0, 1.6), (cx, 0, 1.7), I.black("FS_ConnMat"), bevel=0.3)
    for i, sy in enumerate((-0.9, 0.9)):
        K.cyl(f"FS_Pin_{i}", 0.35, 0.7, (cx, sy, 2.85), silver, verts=10, bevel=0.04)
    I.label("FLEX-2.2", 0.5, 11.2, 0.0, 0.95, "#C9CCD0", extrude=0.02)


FIXERS = {
    "flex-sensor-22": _fix_flex22,
    "fsr-402": _fix_fsr402,
    "slide-pot-10k": _fix_slide_pot,
    "rdm6300-rfid": _fix_rdm6300,
    "pn532-nfc": _fix_pn532,
    "max31865-rtd": _fix_max31865,
    "max6675-thermocouple": _fix_max6675,
    "rain-gauge-tipping": _fix_rain_gauge,
    "anemometer-3cup": _fix_anemometer,
    "lj12a3-inductive": _fix_lj12a3,
    "reed-switch-module": _fix_reed,
    "max17043": _fix_max17043,
    "pzem-004t": _fix_pzem,
    "sct-013-030": _fix_sct013,
    "zmpt101b": _fix_zmpt101b,
    "ina3221": _fix_ina3221,
    "ina226": _fix_ina226,
    "ina219": _fix_ina219,
    "sph0645": _fix_sph0645,
    "inmp441": _fix_inmp441,
    "max9814": _fix_max9814,
    "gsr-sensor": _fix_gsr,
    "ad8232": _fix_ad8232,
    "max30102": _fix_max30102_bio,
    "tcs3200": _fix_tcs3200,
    "rcwl-0516": _fix_rcwl,
    "am312-pir": _fix_am312,
    "ld2410-mmwave": _fix_ld2410,
    "hb100-radar": _fix_hb100,
    "tfmini-plus": _fix_tfmini,
    "rplidar-a1": _fix_rplidar,
    "amg8833": _fix_amg8833,
    "mlx90640": _fix_mlx90640,
    "jsn-sr04t": _fix_jsn_sr04t,
    "us-100": _fix_us100,
    "e18-d80nk": _fix_e18,
    "gp2y0a21yk": _fix_sharp_ir,
    "tilt-sw520d": _fix_tilt_sw520d,
    "vibration-sw420": _fix_vibration_sw420,
    "vl53l1x": _fix_tof,
    "vl6180x": _fix_tof,
    "mpx5010": _fix_mpx5010,
    "mpu9250": _fix_gy521,
    "bno055": _fix_gy521,
    "adxl335": _fix_gy521,
    "adxl345": _fix_gy521,
    "hmc5883l": _fix_gy521,
    "qmc5883l": _fix_gy521,
    "lis3dh": _fix_gy521,
    "lsm6ds3": _fix_gy521,
    "icm-20948": _fix_gy521,
    "l3g4200d": _fix_gy521,
    "bmi160": _fix_gy521,
}


def apply(cfg):
    fn = FIXERS.get(cfg.get("id"))
    if fn is not None:
        fn(cfg)
        _recenter()


def build_custom(cfg):
    """Full geometry for archetype == 'custom' models (build from K helpers)."""
    raise NotImplementedError(f"build_custom not written for {cfg['id']}")
