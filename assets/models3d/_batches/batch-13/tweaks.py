"""Per-batch model fixes for batch-13 (applied after iot_kit.build, before finalize)."""
from __future__ import annotations

import math

import bpy

import blender_kit as K
import iot_kit as I


def _clear():
    for o in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(o, do_unlink=True)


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


def _sense_mat(color="#38BDF8"):
    return I.M("ANIM_Sense_Mat", color, roughness=0.42,
               emission=color, emission_strength=0.22)


def _frame(name, cx, cy, w, d, z, color="#38BDF8", bar=0.3, thick=0.12):
    """Thin emissive rectangular outline (4 bars) centred at cx, cy."""
    m = _sense_mat(color)
    hw, hd = w / 2, d / 2
    K.box(f"{name}_T", (w + bar, bar, thick), (cx, cy + hd, z + thick / 2), m, bevel=0.04)
    K.box(f"{name}_B", (w + bar, bar, thick), (cx, cy - hd, z + thick / 2), m, bevel=0.04)
    K.box(f"{name}_L", (bar, d - bar, thick), (cx - hw, cy, z + thick / 2), m, bevel=0.04)
    K.box(f"{name}_R", (bar, d - bar, thick), (cx + hw, cy, z + thick / 2), m, bevel=0.04)


def _smd(name, x, y, z, w=1.3, d=0.8, h=0.45, color="#B08A5A"):
    K.box(name, (w, d, h), (x, y, z + h / 2),
          I.M(f"SMD_{color}", color, roughness=0.5), bevel=0.08)


# ───────────────────────────── fingerprint-r503 ─────────────────────────────
def _fingerprint(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 30 x 20 x 12
    body_h = 7.0
    K.box("FP_Body", (w, d, body_h), (0, 0, body_h / 2), I.black("FP_Black"), bevel=2.4)

    # Circular sensor window: metal bezel ring + recessed dark glass + gold ring
    cx, cy = 0.0, -1.5
    K.ring("FP_Bezel", 7.3, 5.95, 1.9, (cx, cy, body_h + 0.95),
           I.metal("FP_Bezel"), verts=40, bevel=0.35)
    K.cyl("FP_Glass", 5.95, 0.7, (cx, cy, body_h + 0.75),
          I.M("FP_Glass", "#0D1118", roughness=0.10, coat=0.9), verts=40, bevel=0.15)
    K.ring("FP_Ring", 6.05, 5.5, 0.35, (cx, cy, body_h + 1.85),
           I.gold("FP_Gold"), verts=40, bevel=0.08)
    K.ring("FP_InnerRing", 4.3, 4.05, 0.12, (cx, cy, body_h + 1.13),
           I.M("FP_InnerRing", "#3A4A66", metallic=0.4, roughness=0.35), verts=36)
    # Pulsing halo around bezel base (does not cover the glass)
    K.ring("ANIM_Sense_Ring", 7.78, 7.36, 0.32, (cx, cy, body_h + 0.18),
           _sense_mat("#38BDF8"), verts=40, bevel=0.05)

    # 4-pin header at back edge, top exactly 12 mm
    xs = I.header_xs(4, w, margin=7.0, spacing=2.54)
    hy = d / 2 - 2.2
    I.header("Header", xs, hy, body_h, pin_h=3.0, base_h=2.0, base_size=2.4)
    K.box("Header_Pin1_Mark", (0.55, 0.55, 0.08), (xs[0] - 0.75, hy, body_h + 0.04),
          I.silk(), bevel=0.0)

    # Label + LED
    I.label("R503", 1.7, -9.7, -6.6, body_h + 0.08, "#F5F5F0", extrude=0.05, bold=True)
    I.led_node("ANIM_LED_Blue", 10.5, -6.2, body_h, "Blue", "#3B82F6", r=0.75, h=0.75)
    _recenter()


# ───────────────────────────── irf520-mosfet-module ─────────────────────────────
def _mosfet(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 34 x 18 x 16
    t = 1.6
    I.pcb(cfg, w, d, t, I.PCB_BLUE, holes_inset=3.0)
    I.silk_border(w, d, t)

    # Blue 2-pin screw terminal on right side
    I.screw_terminal("Term", 10.6, 0.0, t, poles=2, color=I.BLUE_TERM,
                     height=9.2, depth=7.0, width=10.4, entry_side="+x")

    # TO-220 MOSFET: metal tab behind black epoxy body, mounting hole, 3 legs
    mx, my = -5.8, -0.4
    K.box("MOSFET_Tab", (8.4, 1.0, 12.8), (mx, my + 2.2, t + 6.4),
          I.metal("MOSFET_Tab"), bevel=0.18)
    K.cyl("MOSFET_TabHole", 1.25, 1.1, (mx, my + 2.2, 12.8),
          I.dark("MOSFET_Hole"), rot=(90, 0, 0), verts=20, bevel=0.0)
    K.box("MOSFET_Body", (8.4, 4.4, 8.6), (mx, my - 0.2, 3.3 + 4.3),
          I.black("MOSFET_Black"), bevel=0.5)
    for k in (-2.54, 0.0, 2.54):
        K.box(f"MOSFET_Leg_{k}", (0.9, 0.4, 1.9), (mx + k, my - 1.2, t + 0.95),
              I.metal(), bevel=0.08)
    I.label("IRF520", 1.05, mx, my - 2.44, 7.9, "#C9CCD0", rot=(90, 0, 0),
            extrude=0.04, bold=True)

    # 3-pin control header at back edge
    hx = -4.6
    xs = [hx - 2.54, hx, hx + 2.54]
    hy = d / 2 - 2.0
    I.header("Header", xs, hy, t, pin_h=6.2, base_h=2.2, base_size=2.4)
    for i, pid in enumerate(["SIG", "VIN", "GND"]):
        I.label(pid, 0.9, xs[i], hy - 2.15, t + 0.08, "#F5F5F0",
                extrude=0.04, name=f"PinLabel_{i}", bold=True)

    # PCB label + LED (clear of mounting hole and header)
    I.label("IRF520", 1.5, -3.4, -6.9, t + 0.08, "#F5F5F0", extrude=0.05, bold=True)
    I.led_node("ANIM_LED_Red", -10.6, 5.6, t, "Red", "#EF4444", r=0.65, h=0.65)

    # Small SMD passives
    _smd("SMD_R1", -11.8, 0.4, t)
    _smd("SMD_R2", -11.8, -3.6, t, color="#1A1B1F")
    _smd("SMD_C1", 2.6, 5.4, t, w=1.5, d=0.9, color="#8C6A43")
    _recenter()


# ───────────────────────────── mt3608-boost-converter ─────────────────────────────
def _mt3608(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 30 x 17 x 5
    t = 1.6
    I.pcb(cfg, w, d, t, I.PCB_BLUE, holes_inset=2.4)
    I.silk_border(w, d, t)

    # Copper-wound toroid inductor
    ix, iy = -7.9, 0.4
    copper = I.M("Inductor_Copper", "#B87333", metallic=0.72, roughness=0.34)
    copper_hi = I.M("Inductor_Copper_Hi", "#CE8440", metallic=0.75, roughness=0.3)
    K.ring("Inductor_Core", 3.6, 1.55, 2.5, (ix, iy, t + 1.25),
           I.M("Inductor_Ferrite", "#2A2E35", roughness=0.6), verts=36, bevel=0.12)
    K.ring("Inductor_Winding", 4.0, 1.45, 2.4, (ix, iy, t + 1.2), copper,
           verts=36, bevel=0.22)
    for k in range(20):
        a = 2 * math.pi * k / 20
        K.box(f"Inductor_Turn_{k}", (0.68, 0.55, 2.48),
              (ix + 4.02 * math.cos(a), iy + 4.02 * math.sin(a), t + 1.24),
              copper_hi, bevel=0.08, rot=(0, 0, math.degrees(a)))
    # Short inductor leads into PCB
    K.box("Inductor_Lead_A", (0.8, 0.5, 0.5), (ix - 2.4, iy - 3.9, t + 0.25),
          copper, bevel=0.06)
    K.box("Inductor_Lead_B", (0.8, 0.5, 0.5), (ix + 2.4, iy + 3.9, t + 0.25),
          copper, bevel=0.06)

    # MT3608 chip
    I.chip("MT3608", 4.8, 4.2, 1.4, 0.9, 1.2, t, label_text="MT3608", pins=6)

    # SS34 Schottky diode (SMB package with silver cathode band)
    dx, dy = 0.9, -3.7
    K.box("SS34_Body", (4.0, 2.6, 1.3), (dx, dy, t + 0.65),
          I.black("Diode_Black"), bevel=0.18)
    K.box("SS34_Band", (0.55, 2.64, 1.34), (dx + 1.35, dy, t + 0.65),
          I.metal("Diode_Band"), bevel=0.05)
    for sx in (-1, 1):
        K.box(f"SS34_Pad_{sx}", (1.0, 2.2, 0.22), (dx + sx * 2.25, dy, t + 0.11),
              I.metal("Diode_Pad"), bevel=0.05)
    I.label("SS34", 0.75, dx - 0.25, dy, t + 1.34, "#C9CCD0", extrude=0.03, bold=True)

    # Trim pot
    I.trim_pot("Trim", 8.2, 4.0, t, size=3.8)

    # 4 solder pads + labels (clear of pads and border)
    for i, (x, pid) in enumerate([(-8.8, "IN+"), (-4.8, "IN-"), (4.8, "OUT+"), (8.8, "OUT-")]):
        K.box(f"Pad_{i}", (2.8, 2.8, 0.25), (x, -4.6, t + 0.12),
              I.gold("Pad"), bevel=0.1)
        I.label(pid, 0.85, x, -7.0, t + 0.08, "#F5F5F0", extrude=0.04,
                name=f"PinLabel_{i}", bold=True)

    I.label("MT3608", 1.25, 0, 6.6, t + 0.08, "#F5F5F0", extrude=0.05, bold=True)
    I.led_node("ANIM_LED_Green", 11.6, 0.0, t, "Green", "#22C55E", r=0.55, h=0.55)

    # Small SMD passives
    _smd("SMD_C1", 4.6, 5.4, t, w=1.5, d=0.9, color="#8C6A43")
    _smd("SMD_R1", -1.2, -5.2, t, color="#1A1B1F")
    _smd("SMD_R2", -1.2, 5.4, t, w=1.2, d=0.7, color="#1A1B1F")
    _recenter()


# ───────────────────────────── lipo-battery-3v7 ─────────────────────────────
def _lipo(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 50 x 27 x 12
    pw, pd, ph = 44.0, 26.0, 11.4
    px = -3.0  # pouch spans x -25..19
    pouch = I.M("LiPo_Silver", "#C7CDD4", metallic=0.55, roughness=0.38)
    K.box("LiPo_Pouch", (pw, pd, ph), (px, 0, ph / 2), pouch, bevel=1.8)

    # Folded seam ridge around top perimeter
    seam = I.M("LiPo_Seam", "#D5DBE1", metallic=0.6, roughness=0.32)
    zs = ph + 0.14
    K.box("Seam_Top", (pw - 3.0, 0.9, 0.32), (px, pd / 2 - 0.9, zs), seam, bevel=0.12)
    K.box("Seam_Bottom", (pw - 3.0, 0.9, 0.32), (px, -pd / 2 + 0.9, zs), seam, bevel=0.12)
    K.box("Seam_Left", (0.9, pd - 3.0, 0.32), (px - pw / 2 + 0.9, 0, zs), seam, bevel=0.12)
    K.box("Seam_Right", (0.9, pd - 3.0, 0.32), (px + pw / 2 - 0.9, 0, zs), seam, bevel=0.12)

    # Blue label
    lz = ph + 0.07
    K.box("LiPo_Label", (24.0, 16.0, 0.14), (px, 0, lz),
          I.M("LiPo_Label", "#1E5BB8", roughness=0.5), bevel=0.25)
    I.label("3.7V LiPo", 2.7, px, 2.2, lz + 0.09, "#FFFFFF",
            extrude=0.05, bold=True)
    K.box("Label_Divider", (17.0, 0.22, 0.06), (px, -0.2, lz + 0.09),
          I.M("Ink_DCE7F8", "#DCE7F8", roughness=0.6), bevel=0.0)
    I.label("2000mAh", 1.75, px, -2.4, lz + 0.09, "#DCE7F8",
            extrude=0.04, bold=True)
    I.label("1S 7.4Wh", 0.95, px, -5.1, lz + 0.09, "#DCE7F8", extrude=0.03)

    # Subtle pulsing outline around the label
    _frame("ANIM_Sense_Frame", px, 0.0, 25.3, 17.3, ph + 0.0, "#38BDF8",
           bar=0.32, thick=0.14)

    # Kapton tape patch over the lead exit
    K.box("LiPo_Kapton", (3.2, 8.0, 0.16), (16.2, 0, ph + 0.08),
          I.M("Kapton_Tape", "#E8B21C", roughness=0.45), bevel=0.1)

    # Red / black leads exiting right end
    exit_x = px + pw / 2  # 19.0
    I.wire("LiPo_R", [(exit_x - 0.2, -1.8, 6.2), (20.8, -1.8, 6.2),
                      (22.0, -1.2, 6.2)], 0.55, "#D22B2B")
    I.wire("LiPo_B", [(exit_x - 0.2, 1.8, 6.2), (20.8, 1.8, 6.2),
                      (22.0, 1.2, 6.2)], 0.55, "#1B1B1F")

    # White 2-pin JST connector, mating face +X
    jx = 23.0
    K.box("JST_Body", (4.2, 5.6, 3.8), (jx, 0, 6.2),
          I.white("JST_White"), bevel=0.35)
    for sy in (-1, 1):
        K.box(f"JST_Cavity_{sy}", (0.34, 1.25, 1.5), (25.03, sy * 1.25, 6.35),
              I.dark("JST_Cavity"), bevel=0.05)
        K.box(f"JST_Contact_{sy}", (0.3, 0.65, 0.28), (25.15, sy * 1.25, 6.95),
              I.metal("JST_Contact"), bevel=0.03)
        K.box(f"JST_Rib_{sy}", (1.4, 0.7, 0.35), (jx, sy * 1.9, 8.2),
              I.white("JST_White"), bevel=0.08)
    _recenter()


# ───────────────────────────── breadboard-power-module ─────────────────────────────
def _bbps(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 53 x 32 x 12
    t = 1.6
    I.pcb(cfg, w, d, t, I.PCB_BLUE, holes_inset=3.84)
    I.silk_border(w, d, t)

    # DC barrel jack (opening faces front -Y so it reads clearly in iso)
    jx, jy = -19.6, 0.8
    K.box("Barrel_Jack", (10.2, 9.6, 9.8), (jx, jy, t + 4.9),
          I.black("Barrel_Black"), bevel=0.8)
    K.cyl("Barrel_Socket", 2.9, 0.5, (jx, jy - 4.82, 6.5),
          I.dark("Barrel_Dark"), rot=(90, 0, 0), verts=24, bevel=0.0)
    K.ring("Barrel_Ring", 3.35, 2.85, 0.3, (jx, jy - 4.92, 6.5),
           I.metal("Barrel_Ring"), rot=(90, 0, 0), verts=24, bevel=0.05)
    K.cyl("Barrel_Pin", 0.75, 1.5, (jx, jy - 4.7, 6.5),
          I.metal("Barrel_Pin"), rot=(90, 0, 0), verts=14, bevel=0.05)

    # USB-A port on right side, opening +X
    ux = 20.3
    K.box("USB_Shell", (10.6, 13.6, 5.6), (ux, 0, t + 2.8),
          I.metal("USB_Shell"), bevel=0.35)
    K.box("USB_Cavity", (0.32, 12.2, 4.0), (ux + 5.28, 0, 4.45),
          I.dark("USB_Cavity"), bevel=0.04)
    K.box("USB_Tongue", (0.5, 10.6, 1.2), (ux + 5.38, 0, 4.9),
          I.white("USB_Tongue"), bevel=0.08)
    for i, cy in enumerate((-4.5, -1.5, 1.5, 4.5)):
        K.box(f"USB_Contact_{i}", (0.9, 1.1, 0.14), (ux + 5.42, cy, 5.56),
              I.gold("USB_Contact"), bevel=0.03)

    # Two 3-pin rail headers (top / bottom)
    for j, hy in enumerate((7.3, -7.3)):
        xs = [-4.54, -2.0, 0.54]
        I.header(f"RailHdr_{j}", xs, hy, t, pin_h=5.0, base_h=2.3, base_size=2.4)
        for i, pid in enumerate(["+", "-", "+"]):
            I.label(pid, 0.85, xs[i], hy - (2.05 if hy > 0 else -2.05), t + 0.08,
                    "#F5F5F0", extrude=0.04, name=f"RailLabel_{j}_{i}", bold=True)

    # Two jumpers (2-pin header + black shunt) with voltage labels
    for j, (jx2, tag) in enumerate([(-7.4, "5V"), (7.4, "3.3V")]):
        I.header(f"JmpBase_{j}", [jx2 - 1.27, jx2 + 1.27], 0.8, t,
                 pin_h=4.6, base_h=2.3, base_size=2.4)
        K.box(f"Jumper_{j}", (4.6, 3.0, 4.0), (jx2, 0.8, t + 4.6),
              I.black("Jumper_Black"), bevel=0.4)
        I.label(tag, 0.9, jx2, -2.1, t + 0.08, "#F5F5F0",
                extrude=0.04, name=f"JmpLabel_{j}", bold=True)

    # Electrolytic capacitor in the centre
    K.cyl("Cap", 2.4, 6.2, (0, 0.8, t + 3.1),
          I.M("Cap_Can", "#2A2A2E", metallic=0.6, roughness=0.35), verts=24, bevel=0.25)
    K.cyl("Cap_Top", 2.2, 0.16, (0, 0.8, t + 6.28),
          I.metal("Cap_Top"), verts=24, bevel=0.05)
    K.box("Cap_Stripe", (1.0, 0.25, 5.4), (0, 0.8 - 2.36, t + 3.0),
          I.M("Cap_Stripe", "#D5DBE1", roughness=0.5), bevel=0.05)

    # Labels
    I.label("3.3V / 5V", 1.8, 0, -13.6, t + 0.08, "#F5F5F0",
            extrude=0.05, bold=True)
    I.label("DC 7-12V", 1.0, -19.0, -7.0, t + 0.08, "#F5F5F0", extrude=0.04)
    I.label("USB 5V", 1.0, 20.0, -8.6, t + 0.08, "#F5F5F0", extrude=0.04)

    # Status LED + label
    I.led_node("ANIM_LED_Red", 16.8, 11.3, t, "Red", "#EF4444", r=0.65, h=0.65)
    I.label("PWR", 0.75, 16.8, 9.6, t + 0.08, "#F5F5F0", extrude=0.03)

    # Small SMD parts near the jack
    _smd("SMD_C1", -12.2, 4.6, t, w=1.5, d=0.9, color="#8C6A43")
    _smd("SMD_R1", -12.2, -4.4, t, color="#1A1B1F")
    _recenter()


# ───────────────────────────── solar-panel-5v ─────────────────────────────
def _solar(cfg):
    _clear()
    w, d, h = cfg["bbox"]  # 110 x 70 x 5
    frame_m = I.M("Solar_Frame", "#B9BEC4", metallic=0.75, roughness=0.32)
    grid_m = I.M("Solar_Grid", "#B8C2D0", metallic=0.65, roughness=0.35)

    # Back plate + raised aluminum border frame
    K.box("Solar_Back", (w, d, 2.0), (0, 0, 1.0), frame_m, bevel=0.8)
    bh = 2.2
    zc = 2.0 + bh / 2
    K.box("Frame_Top", (w, 4.5, bh), (0, d / 2 - 2.25, zc), frame_m, bevel=0.35)
    K.box("Frame_Bottom", (w, 4.5, bh), (0, -d / 2 + 2.25, zc), frame_m, bevel=0.35)
    K.box("Frame_Left", (4.5, d - 9.0, bh), (-w / 2 + 2.25, 0, zc), frame_m, bevel=0.35)
    K.box("Frame_Right", (4.5, d - 9.0, bh), (w / 2 - 2.25, 0, zc), frame_m, bevel=0.35)

    # Dark backsheet inside frame opening
    K.box("Solar_Backsheet", (100.6, 60.6, 0.25), (0, 0, 2.125),
          I.M("Solar_Backsheet", "#101827", roughness=0.6), bevel=0.05)

    # 4 x 6 dark-blue solar cells with silver grid
    cell_colors = ["#0A1A3E", "#0C2148", "#0B1E44"]
    cell_mats = [I.M(f"Solar_Cell_{i}", c, roughness=0.22, coat=0.55)
                 for i, c in enumerate(cell_colors)]
    for r in range(4):
        for c in range(6):
            x = -42.0 + c * 16.8
            y = -22.8 + r * 15.2
            K.box(f"Solar_Cell_{r}_{c}", (16.0, 14.4, 0.42), (x, y, 2.46),
                  cell_mats[(r + c) % 3], bevel=0.22)
            for k, ox in enumerate((-4.6, 0.0, 4.6)):
                K.box(f"Cell_{r}_{c}_Bus_{k}", (0.34, 13.2, 0.06),
                      (x + ox, y, 2.70), grid_m, bevel=0.0)
            for k, oy in enumerate((-5.2, -2.6, 0.0, 2.6, 5.2)):
                K.box(f"Cell_{r}_{c}_Fin_{k}", (15.2, 0.12, 0.05),
                      (x, y + oy, 2.69), grid_m, bevel=0.0)

    # Subtle pulsing outline on the inner frame lip
    _frame("ANIM_Sense_Frame", 0, 0, 101.5, 61.5, 4.2, "#38BDF8",
           bar=0.45, thick=0.14)

    # Junction box on the back frame bar with terminal screws
    jx, jy = 41.0, 32.5
    K.box("Junction_Box", (9.5, 4.6, 1.4), (jx, jy, 4.2 + 0.7),
          I.black("Junction_Black"), bevel=0.3)
    K.box("Junction_Lid", (8.3, 3.6, 0.22), (jx, jy, 5.7),
          I.dark("Junction_Lid"), bevel=0.12)
    for k, ox in enumerate((-2.4, 2.4)):
        K.cyl(f"Junction_Screw_{k}", 0.5, 0.14, (jx + ox, jy, 5.86),
              I.metal("Junction_Screw"), verts=14, bevel=0.04)

    # Red / black output leads routed along frame top to stripped tinned tips
    wz = 4.2 + 0.45
    I.wire("Solar_Wire_R", [(45.4, 33.3, 4.8), (49.6, 33.3, wz),
                            (52.8, 31.5, wz), (52.8, 23.5, wz)], 0.45, "#D22B2B")
    I.wire("Solar_Wire_B", [(45.4, 31.7, 4.8), (49.2, 31.7, wz),
                            (52.2, 30.5, wz), (52.2, 17.0, wz)], 0.45, "#1B1B1F")
    K.cyl("Solar_Tip_R", 0.42, 1.4, (52.8, 22.8, wz),
          I.metal("Wire_Tin"), verts=12, bevel=0.04)
    K.cyl("Solar_Tip_B", 0.42, 1.4, (52.2, 16.3, wz),
          I.metal("Wire_Tin"), verts=12, bevel=0.04)

    # Rating label on front frame bar
    I.label("5V 1W", 1.95, 0, -32.75, 4.22, "#1A1B1F", extrude=0.05, bold=True)
    _recenter()


_HANDLERS = {
    "fingerprint-r503": _fingerprint,
    "irf520-mosfet-module": _mosfet,
    "mt3608-boost-converter": _mt3608,
    "lipo-battery-3v7": _lipo,
    "breadboard-power-module": _bbps,
    "solar-panel-5v": _solar,
}


def apply(cfg):
    fn = _HANDLERS.get(cfg["id"])
    if fn is not None:
        fn(cfg)
