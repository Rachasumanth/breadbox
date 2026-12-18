"""Batch-03 visual fixes applied after iot_kit.build(cfg) and before finalize().

Each model is rebuilt with the shared primitives (K = blender_kit) to match the
real-world component look while keeping the exact target bounding box.
"""

from __future__ import annotations

import math

import bmesh
import bpy

import blender_kit as K
import iot_kit as I

MM = K.MM


# ───────────────────────────── helpers ─────────────────────────────


def _clear_model():
    """Delete everything iot_kit.build() produced (objects + materials)."""
    col = bpy.data.collections.get(K.MODEL_COLLECTION)
    if col is not None:
        for o in list(col.objects):
            bpy.data.objects.remove(o, do_unlink=True)
    K._MODEL_OBJECTS.clear()
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)
    for me in list(bpy.data.meshes):
        if me.users == 0:
            bpy.data.meshes.remove(me)


def _normalize():
    """Centre the model bbox on X/Y and put its base on Z=0."""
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


def _arc_shell(name, r_in, r_out, z0, z1, a0, a1, material, segs=16):
    """Curved strip wrapped around a cylinder (angles in degrees)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for z in (z0 * MM, z1 * MM):
        ring = []
        for i in range(segs + 1):
            a = math.radians(a0 + (a1 - a0) * i / segs)
            vi = bm.verts.new((math.cos(a) * r_in * MM, math.sin(a) * r_in * MM, z))
            vo = bm.verts.new((math.cos(a) * r_out * MM, math.sin(a) * r_out * MM, z))
            ring.append((vi, vo))
        rings.append(ring)
    for i in range(segs):
        bm.faces.new((rings[0][i][1], rings[0][i + 1][1], rings[1][i + 1][1], rings[1][i][1]))
        bm.faces.new((rings[0][i + 1][0], rings[0][i][0], rings[1][i][0], rings[1][i + 1][0]))
        bm.faces.new((rings[1][i][0], rings[1][i][1], rings[1][i + 1][1], rings[1][i + 1][0]))
        bm.faces.new((rings[0][i][1], rings[0][i][0], rings[0][i + 1][0], rings[0][i + 1][1]))
    bm.faces.new((rings[0][0][0], rings[0][0][1], rings[1][0][1], rings[1][0][0]))
    bm.faces.new((rings[0][segs][1], rings[0][segs][0], rings[1][segs][0], rings[1][segs][1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    K._register(obj)
    K._shade_smooth_by_angle(obj, 35.0)
    return obj


def _side_label(text, size, radius, angle_deg, z, color="#E8ECF2", bold=False, extrude=0.05, name=None):
    """Text stuck on a vertical cylinder side facing direction `angle_deg`."""
    a = math.radians(angle_deg)
    x = radius * math.cos(a)
    y = radius * math.sin(a)
    rz = 90.0 + angle_deg
    return I.label(text, size, x, y, z, color=color, rot=(90, 0, rz), extrude=extrude, bold=bold, name=name)


# ───────────────────────────── 1. electrolytic capacitor ─────────────────────────────


def _build_capacitor(cfg):
    blue = I.M("Cap_Blue", "#1E4E8C", roughness=0.34, coat=0.35)
    stripe_m = I.white("Cap_Stripe")
    ink = I.M("Cap_Ink", "#152238", roughness=0.55)
    # legs (base at Z=0)
    for i, x in enumerate((-2.5, 2.5)):
        K.cyl(f"Cap_Leg_{i}", 0.34, 2.7, (x, 0, 1.35), I.metal("Cap_Leg"), verts=10, bevel=0.03)
    # rubber bung at the bottom
    K.cyl("Cap_Bung", 4.55, 0.8, (0, 0, 2.15), I.M("Cap_Rubber", "#16181C", roughness=0.7), verts=32, bevel=0.15)
    # aluminium can with blue sleeve
    K.cyl("Cap_Body", 4.95, 9.0, (0, 0, 6.95), blue, verts=36, bevel=0.4)
    K.cyl("Cap_Top", 4.8, 0.36, (0, 0, 11.63), I.metal("Cap_Top"), verts=36, bevel=0.08)
    # white negative stripe wrapped on the -Y side
    _arc_shell("Cap_Stripe", 4.93, 5.03, 2.55, 11.35, -118, -72, stripe_m, segs=14)
    for i, z in enumerate((4.2, 6.2, 8.2, 10.2)):
        a = math.radians(-95)
        K.box(f"Cap_MinusMark_{i}", (1.5, 0.14, 0.32),
              (5.06 * math.cos(a), 5.06 * math.sin(a), z), ink, bevel=0.0, rot=(0, 0, -5))
    # printed rating on the blue sleeve (facing iso camera, stays inside silhouette)
    _side_label("470uF", 1.6, 4.99, -58, 7.5, color="#EEF2F8", bold=True, name="Cap_Mark_470uF")
    _side_label("16V", 1.3, 4.99, -58, 5.4, color="#EEF2F8", bold=False, name="Cap_Mark_16V")
    # top vent score + polarity marks
    K.box("Cap_Vent_A", (4.2, 0.26, 0.07), (0, 0, 11.82), I.dark("Cap_Vent"), bevel=0.0)
    K.box("Cap_Vent_B", (0.26, 4.2, 0.07), (0, 0, 11.82), I.dark("Cap_Vent"), bevel=0.0)
    a = math.radians(-95)
    K.box("Cap_TopMinus", (1.3, 0.28, 0.06), (3.9 * math.cos(a), 3.9 * math.sin(a), 11.82), ink, bevel=0.0, rot=(0, 0, -5))
    b = math.radians(85)
    px, py = 3.9 * math.cos(b), 3.9 * math.sin(b)
    K.box("Cap_TopPlus_A", (1.3, 0.28, 0.06), (px, py, 11.82), ink, bevel=0.0, rot=(0, 0, -5))
    K.box("Cap_TopPlus_B", (0.28, 1.3, 0.06), (px, py, 11.82), ink, bevel=0.0, rot=(0, 0, -5))


# ───────────────────────────── 2. 9V PP3 battery ─────────────────────────────


def _build_battery_9v(cfg):
    body_m = I.M("Battery_9V", "#1B1D22", roughness=0.5)
    band_m = I.M("Battery_Band", "#E8A81C", roughness=0.5, coat=0.2)
    label_m = I.M("Battery_Label", "#F2C230", roughness=0.5)
    ink = "#1A1A1A"
    K.box("Battery_9V", (47.6, 25.6, 14.8), (0, 0, 7.4), body_m, bevel=1.5)
    K.box("Battery_9V_Band", (48.0, 26.0, 8.2), (0, 0, 5.4), band_m, bevel=1.25)
    K.box("Battery_9V_Label", (38.0, 20.0, 0.16), (0, 0, 14.85), label_m, bevel=0.25)
    # front wrap label
    I.label("9V", 4.0, 0, -13.05, 6.0, ink, rot=(90, 0, 0), extrude=0.04, bold=True, name="Battery_Front_9V")
    I.label("ALKALINE", 1.1, 0, -13.05, 3.15, ink, rot=(90, 0, 0), extrude=0.04, name="Battery_Front_Alkaline")
    # top label
    I.label("9V", 4.8, 0, -3.8, 14.96, ink, extrude=0.04, bold=True, name="Battery_Top_9V")
    I.label("ALKALINE", 1.2, 0, -8.2, 14.96, ink, extrude=0.04, name="Battery_Top_Alkaline")
    I.label("+", 1.9, -8.5, 0.2, 14.96, ink, extrude=0.04, bold=True, name="Battery_Top_Plus")
    I.label("-", 1.9, 8.5, 0.2, 14.96, ink, extrude=0.04, bold=True, name="Battery_Top_Minus")
    # terminals: round positive stud, hexagonal negative stud
    K.cyl("Battery_Plus", 2.3, 2.0, (-8.5, 4.6, 15.85), I.metal("Battery_Term"), verts=20, bevel=0.25)
    K.cyl("Battery_Minus", 2.35, 2.0, (8.5, 4.6, 15.85), I.metal("Battery_Term"), verts=6, bevel=0.15)
    K.cyl("Battery_Plus_Dimple", 0.75, 0.08, (-8.5, 4.6, 16.87), I.dark("Battery_Dimple"), verts=14, bevel=0.0)
    # battery tester indicator (simulation pulse node)
    K.cyl("ANIM_Sense", 1.0, 0.3, (-15.5, -7.0, 14.95), I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.4),
          verts=18, bevel=0.08)
    I.label("TEST", 1.0, -12.2, -7.0, 14.96, ink, extrude=0.03, name="Battery_Test_Label")


# ───────────────────────────── 3. 2S 18650 pack ─────────────────────────────


def _build_battery_2s(cfg):
    black = I.M("Holder_Black", "#24262B", roughness=0.55)
    # holder tub
    K.box("Pack_Base", (74.0, 40.0, 3.8), (0, 0, 1.9), black, bevel=1.0)
    for side in (-1, 1):
        K.box(f"Pack_SideWall_{side}", (70.0, 2.0, 6.0), (0, side * 19.0, 3.0), black, bevel=0.55)
        K.box(f"Pack_EndWall_{side}", (2.4, 40.0, 16.5), (side * 35.8, 0, 8.25), black, bevel=0.65)
    K.box("Pack_Divider", (69.0, 1.2, 4.0), (0, 0, 5.8), black, bevel=0.25)
    # two 18650 cells (front green, back blue)
    cells = [
        (-9.6, I.M("Cell_Green", "#2D8A4F", roughness=0.34, coat=0.25), 1),   # + at +X
        (9.6, I.M("Cell_Blue", "#1F5FA8", roughness=0.34, coat=0.25), -1),    # + at -X
    ]
    for i, (y, mat, plus_dir) in enumerate(cells):
        K.cyl(f"Cell_{i}", 8.8, 64.0, (0, y, 12.6), mat, rot=(0, 90, 0), verts=28, bevel=0.5)
        # negative-end silver band
        neg_x = -plus_dir * 24.0
        K.cyl(f"Cell_{i}_Band", 8.86, 3.0, (neg_x, y, 12.6), I.M("Cell_Band", "#C9CED6", metallic=0.35, roughness=0.4),
              rot=(0, 90, 0), verts=28, bevel=0.05)
        # positive button top + negative end plate
        K.cyl(f"Cell_{i}_Plus", 3.0, 1.7, (plus_dir * 32.85, y, 12.6), I.metal("Cell_Term"),
              rot=(0, 90, 0), verts=18, bevel=0.2)
        K.cyl(f"Cell_{i}_NegPlate", 5.6, 0.35, (-plus_dir * 32.1, y, 12.6), I.metal("Cell_Term"),
              rot=(0, 90, 0), verts=20, bevel=0.06)
        I.label("18650 3.7V", 2.1, 0, y, 21.44, "#F2F4F0", extrude=0.04, bold=True, name=f"Cell_{i}_Mark")
    # end-wall metal contacts
    for sx in (-1, 1):
        for y in (-9.6, 9.6):
            K.box(f"Pack_Contact_{sx}_{y}", (0.6, 12.0, 10.0), (sx * 34.3, y, 12.6), I.metal("Pack_Contact"), bevel=0.12)
    # series bus bar across the -X end wall top
    K.box("Pack_BusBar", (1.6, 24.0, 0.5), (-35.8, 0, 16.75), I.metal("Pack_BusBar"), bevel=0.1)
    # 2-pin JST connector on +X end wall top (visible in iso) + red/black leads
    K.box("Pack_Connector", (5.0, 8.0, 4.6), (35.2, 0, 18.8), I.white("JST_White"), bevel=0.45)
    for y in (-1.6, 1.6):
        K.box(f"Pack_ConnSlot_{y}", (2.0, 0.9, 0.08), (35.2, y, 21.12), I.dark("JST_Slot"), bevel=0.0)
    I.wire("Pack_R", [(33.0, -9.6, 12.6), (34.5, -9.6, 16.0), (34.5, -6.0, 18.8), (32.55, -1.27, 18.8)], 0.55, "#D22B2B")
    I.wire("Pack_B", [(33.0, 9.6, 12.6), (34.8, 9.6, 17.0), (35.2, 8.5, 21.3), (35.2, 5.5, 21.9),
                      (35.2, 4.05, 19.6)], 0.55, "#0F1013")
    # front label + sense indicator
    I.label("2S 18650 7.4V", 2.25, -4.0, -20.05, 3.2, "#F2F2EC", rot=(90, 0, 0), extrude=0.04, bold=True, name="Pack_Label")
    I.label("Li-ion 2600mAh", 1.35, 25.0, -20.05, 3.2, "#C9CCD0", rot=(90, 0, 0), extrude=0.04, name="Pack_SubLabel")
    K.cyl("ANIM_Sense", 0.95, 0.35, (-31.5, -20.05, 3.2), I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.4),
          rot=(90, 0, 0), verts=18, bevel=0.06)


# ───────────────────────────── 4. 4xAA holder ─────────────────────────────


def _build_battery_4xaa(cfg):
    black = I.M("Holder_Black", "#24262B", roughness=0.55)
    K.box("AA_Base", (60.0, 55.0, 2.2), (0, 0, 1.1), black, bevel=0.8)
    for side in (-1, 1):
        K.box(f"AA_SideWall_{side}", (56.0, 1.6, 8.0), (0, side * 26.7, 4.0), black, bevel=0.5)
        K.box(f"AA_EndWall_{side}", (2.4, 55.0, 11.5), (side * 28.8, 0, 5.75), black, bevel=0.65)
    for i, y in enumerate((-13.0, 0.0, 13.0)):
        K.box(f"AA_Divider_{i}", (53.0, 0.4, 4.5), (0, y, 4.45), black, bevel=0.12)
    # 4 gold AA cells, alternating polarity
    ys = (-19.5, -6.5, 6.5, 19.5)
    plus_dirs = (1, -1, 1, -1)
    gold = I.M("AA_Gold", "#C9A227", metallic=0.55, roughness=0.32, coat=0.2)
    band = I.M("AA_Band", "#23252A", metallic=0.3, roughness=0.45)
    for i, (y, pd) in enumerate(zip(ys, plus_dirs)):
        K.cyl(f"AA_{i}", 6.2, 48.0, (0, y, 8.4), gold, rot=(0, 90, 0), verts=24, bevel=0.4)
        # dark band near positive end
        K.cyl(f"AA_{i}_Band", 6.24, 2.0, (pd * 20.5, y, 8.4), band, rot=(0, 90, 0), verts=24, bevel=0.05)
        K.cyl(f"AA_{i}_Tip", 2.6, 1.5, (pd * 24.7, y, 8.4), I.metal("AA_Term"), rot=(0, 90, 0), verts=16, bevel=0.18)
        K.cyl(f"AA_{i}_Neg", 5.9, 0.35, (-pd * 24.05, y, 8.4), I.metal("AA_Term"), rot=(0, 90, 0), verts=22, bevel=0.05)
        I.label("AA 1.5V", 1.75, 0, y, 14.65, "#2A2415", extrude=0.03, bold=True, name=f"AA_{i}_Mark")
    # metal contacts on end walls
    for sx in (-1, 1):
        for y in ys:
            K.box(f"AA_Contact_{sx}_{y}", (0.5, 10.0, 8.0), (sx * 27.3, y, 8.4), I.metal("AA_Contact"), bevel=0.1)
    # nickel series bus bars on the end-wall tops
    for y in (-13.0, 13.0):
        K.box(f"AA_Bus_{y}", (1.4, 14.0, 0.4), (28.8, y, 11.7), I.metal("AA_Bus"), bevel=0.08)
    K.box("AA_Bus_Series", (1.4, 14.0, 0.4), (-28.4, 0, 11.7), I.metal("AA_Bus"), bevel=0.08)
    # 2-pin connector resting on the front rail + leads
    K.box("AA_Connector", (7.0, 4.4, 4.0), (-14.0, -25.3, 10.0), I.white("JST_White"), bevel=0.4)
    for y in (-26.3, -24.3):
        K.box(f"AA_ConnSlot_{y}", (2.2, 0.9, 0.08), (-14.0, y, 12.02), I.dark("JST_Slot"), bevel=0.0)
    # red wraps over the -X end wall top, black runs directly to the front rail
    I.wire("AA_Red", [(-25.6, 19.5, 8.6), (-27.6, 19.5, 10.6), (-29.3, 18.0, 11.9), (-29.3, -20.0, 11.9),
                      (-28.0, -24.0, 10.6), (-27.0, -26.2, 8.5), (-17.4, -26.2, 8.7)], 0.42, "#D22B2B")
    I.wire("AA_Black", [(-25.6, -19.5, 8.6), (-27.6, -19.5, 10.6), (-28.4, -21.5, 11.85), (-28.4, -25.2, 11.85),
                        (-27.6, -26.9, 8.7), (-17.4, -26.9, 8.7)], 0.42, "#0F1013")
    # front label + sense indicator
    I.label("4xAA 6V", 2.4, 0, -27.55, 4.0, "#F2F2EC", rot=(90, 0, 0), extrude=0.04, bold=True, name="AA_Label")
    K.cyl("ANIM_Sense", 0.95, 0.35, (24.0, -27.45, 4.0), I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.4),
          rot=(90, 0, 0), verts=18, bevel=0.06)


# ───────────────────────────── 5. USB 5V adapter ─────────────────────────────


def _build_usb_adapter(cfg):
    white = I.white("Adapter_White")
    ink = "#22242A"
    K.box("Adapter_Body", (36.0, 28.0, 25.5), (0, -3.5, 12.75), white, bevel=3.0)
    # NEMA flat blades protruding from the back (+Y)
    for i, x in enumerate((-6.35, 6.35)):
        K.box(f"Adapter_Prong_{i}", (1.5, 8.4, 6.4), (x, 13.6, 13.0), I.metal("Prong_Metal"), bevel=0.3)
        K.box(f"Adapter_ProngHole_{i}", (1.56, 1.6, 1.6), (x, 15.9, 13.0), I.dark("Prong_Hole"), bevel=0.0)
    # USB-A receptacle on the front face (-Y)
    K.box("Adapter_USB_Frame", (13.6, 1.2, 7.2), (0, -18.0, 12.8), I.metal("USB_Shell"), bevel=0.3)
    K.box("Adapter_USB_Dark", (11.8, 0.2, 5.4), (0, -18.68, 12.8), I.dark("USB_Dark"), bevel=0.0)
    K.box("Adapter_USB_Tongue", (10.0, 0.35, 1.8), (0, -18.9, 11.8), I.M("USB_Tongue", "#D8DCE2", roughness=0.5), bevel=0.1)
    for i, x in enumerate((-3.6, -1.2, 1.2, 3.6)):
        K.box(f"Adapter_USB_Contact_{i}", (1.1, 0.1, 0.4), (x, -19.13, 12.2), I.gold("USB_Contact"), bevel=0.0)
    # labels: front + top
    I.label("5V 2A", 2.4, 0, -17.54, 20.2, ink, rot=(90, 0, 0), extrude=0.04, bold=True, name="Adapter_Front_5V2A")
    I.label("5V 2A", 6.0, 0, -4.5, 25.54, ink, extrude=0.04, bold=True, name="Adapter_Top_5V2A")
    I.label("USB POWER ADAPTER", 1.7, 0, 3.5, 25.54, "#4A4D55", extrude=0.03, name="Adapter_Top_Title")
    I.label("100-240V~ 50/60Hz", 1.4, 0, -11.5, 25.54, "#4A4D55", extrude=0.03, name="Adapter_Top_Input")
    # status LED (simulation pulse node)
    K.cyl("ANIM_Sense", 0.9, 0.35, (-12.8, -10.8, 25.54), I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.4), verts=18, bevel=0.08)
    I.label("PWR", 1.1, -12.8, -13.0, 25.54, "#4A4D55", extrude=0.03, name="Adapter_PWR_Label")


# ───────────────────────────── 6. mini breadboard ─────────────────────────────


def _build_breadboard(cfg):
    w, d, h = 82.0, 55.0, 10.0
    body_m = I.M("BB_White", "#F1F1EC", roughness=0.58)
    hole_m = I.dark("BB_Hole")
    body = K.box("BB_Body", (w, d, h), (0, 0, h / 2), body_m, bevel=0.9)
    # recessed centre channel (boolean groove)
    cutter = K.box("BB_ChannelCut", (78.0, 5.0, 3.2), (0, 0, h), None, bevel=0.0)
    K.cut(body, cutter)
    K.box("BB_ChannelFloor", (78.0, 4.7, 0.08), (0, 0, 8.44), I.M("BB_Channel", "#D9D9D2", roughness=0.75), bevel=0.0)
    I.label("BREADBOARD 400", 2.2, 0, 0, 8.51, "#6A6A64", extrude=0.03, name="BB_Label")
    # 16 x 5 tie-point grid per side
    cols = 16
    xs = [-36.0 + c * 4.8 for c in range(cols)]
    row_ys = [5.8 + r * 3.8 for r in range(5)]
    for side in (-1, 1):
        for r, yr in enumerate(row_ys):
            for c, x in enumerate(xs):
                K.box(f"BB_Hole_{side}_{r}_{c}", (0.78, 0.78, 0.14), (x, side * yr, 10.0), hole_m, bevel=0.0)
        # power rails: red outer line, blue inner line, with their own hole rows
        y_red, y_blue = side * 25.6, side * 23.3
        K.box(f"BB_Rail_R_{side}", (74.0, 0.5, 0.08), (0, y_red, 10.03), I.M("BB_Rail_R", "#D22B2B", roughness=0.6), bevel=0.0)
        K.box(f"BB_Rail_B_{side}", (74.0, 0.5, 0.08), (0, y_blue, 10.03), I.M("BB_Rail_B", "#1E5BC6", roughness=0.6), bevel=0.0)
        for c, x in enumerate(xs):
            K.box(f"BB_RailHole_R_{side}_{c}", (0.72, 0.72, 0.14), (x, y_red, 10.04), hole_m, bevel=0.0)
            K.box(f"BB_RailHole_B_{side}_{c}", (0.72, 0.72, 0.14), (x, y_blue, 10.04), hole_m, bevel=0.0)
        # rail polarity signs at the left end
        I.label("+", 1.9, -38.3, y_red, 10.04, "#D22B2B", extrude=0.02, bold=True, name=f"BB_RailPlus_{side}")
        I.label("-", 1.9, -38.3, y_blue, 10.04, "#1E5BC6", extrude=0.02, bold=True, name=f"BB_RailMinus_{side}")
    # row letters A-E (A outer edge, E nearest the channel)
    letters = ["E", "D", "C", "B", "A"]
    for side in (-1, 1):
        for r, yr in enumerate(row_ys):
            I.label(letters[r], 1.35, -38.7, side * yr, 10.03, "#7A7A74", extrude=0.02, name=f"BB_RowL_{side}_{r}")
            I.label(letters[r], 1.35, 38.7, side * yr, 10.03, "#7A7A74", extrude=0.02, name=f"BB_RowR_{side}_{r}")


_BUILDERS = {
    "capacitor-470uf": _build_capacitor,
    "battery-9v-pp3": _build_battery_9v,
    "battery-2s-18650": _build_battery_2s,
    "battery-4xaa": _build_battery_4xaa,
    "usb-power-5v": _build_usb_adapter,
    "mini-breadboard": _build_breadboard,
}


def apply(cfg):
    pid = cfg.get("id")
    fn = _BUILDERS.get(pid)
    if fn is None:
        return
    _clear_model()
    fn(cfg)
    _normalize()
