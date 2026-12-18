"""Batch-11 model fixes applied after iot_kit.build(cfg) and before finalize().

Defects addressed (from visual QA of the first pass):
  * max7219-led-matrix : pin labels hidden under bezel; blank matrix face (no 8x8 LED grid)
  * ili9341-tft-spi    : plain slab frame (add raised bezel lip around live screen)
  * lcd-20x4-i2c       : LED overlapping corner mounting hole; pin labels touching header base;
                         add 20x4 character-cell grid on the LCD face
  * bh1750-light       : ANIM_Sense cube completely hid BH1750 chip/window; LED on corner hole;
                         header pins made bbox 8.3 mm vs 6 mm target
  * vl53l0x-tof        : ANIM_Sense slab hid both optical windows; pin labels clipped by housings;
                         LED on corner hole; header pins 8.3 mm vs 6 mm target
  * hx711-load-cell    : load-cell bar hid the red HX711 PCB, floated 1 mm off ground;
                         strain gauge / sense overlapped; labels collided with header/chip;
                         rebuild bar + PCB side-by-side with clear features.
"""
from __future__ import annotations

import bpy

import blender_kit as K
import iot_kit as I


def _del(name: str) -> None:
    obj = bpy.data.objects.get(name)
    if obj is not None:
        bpy.data.objects.remove(obj, do_unlink=True)


def _del_prefix(prefix: str) -> None:
    for obj in list(bpy.data.objects):
        if obj.name.startswith(prefix):
            bpy.data.objects.remove(obj, do_unlink=True)


def _move_y(name: str, y_mm: float) -> None:
    obj = bpy.data.objects.get(name)
    if obj is not None:
        obj.location.y = y_mm * K.MM


# ───────────────────────────── max7219-led-matrix ─────────────────────────────
def _max7219(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    _del("Matrix_Bezel")
    _del("ANIM_Screen")
    # Smaller bezel shifted forward leaves room for readable pin labels at the back edge.
    K.box("Matrix_Bezel", (30.0, 30.0, 3.4), (0, -1.2, t + 1.7), I.dark("Matrix_Dark"), bevel=0.5)
    screen_z = t + 3.4 + 0.04  # 5.04, cleanly above bezel top (5.00)
    I.screen_plane("ANIM_Screen", 26.4, 26.4, 0, -1.2, screen_z, color="#260A0A")
    # Static 8x8 LED grid sits below the runtime overlay (which is +0.14 mm above the plane).
    dot_mat = I.M("Matrix_LED_Dot", "#3A0F0F", roughness=0.25, coat=0.4,
                  emission="#B91C1C", emission_strength=0.35)
    pitch = 26.4 / 8.0
    for r in range(8):
        for c in range(8):
            x = -11.55 + c * pitch
            y = -1.2 - 11.55 + r * pitch
            K.cyl(f"Matrix_Dot_{r}_{c}", 1.05, 0.06, (x, y, screen_z + 0.03),
                  dot_mat, verts=12, bevel=0.12)
    for i in range(5):
        _move_y(f"PinLabel_{i}", 16.15)


# ───────────────────────────── ili9341-tft-spi ─────────────────────────────
def _tft(cfg):
    w, d, h = cfg["bbox"]
    frame_top = 1.6 + 4.0  # TFT_Frame top = 5.6
    rim_mat = I.dark("TFT_Rim")
    z = frame_top + 0.2
    # Raised lip around the screen opening; leaves >=0.35 mm clearance for the 4% larger overlay.
    K.box("TFT_Rim_Top", (55.8, 1.4, 0.4), (0, 0.6 + 17.65, z), rim_mat, bevel=0.2)
    K.box("TFT_Rim_Bottom", (55.8, 1.4, 0.4), (0, 0.6 - 17.65, z), rim_mat, bevel=0.2)
    K.box("TFT_Rim_Left", (1.2, 33.9, 0.4), (-27.9, 0.6, z), rim_mat, bevel=0.2)
    K.box("TFT_Rim_Right", (1.2, 33.9, 0.4), (27.9, 0.6, z), rim_mat, bevel=0.2)


# ───────────────────────────── lcd-20x4-i2c ─────────────────────────────
def _lcd20x4(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Move LED off the corner mounting hole to the free right-hand strip.
    led = bpy.data.objects.get("ANIM_LED_Green")
    if led is not None:
        led.location.x = 46.4 * K.MM
        led.location.y = 0.0
    # Lift pin labels clear of both bezel and header base.
    for i in range(4):
        _move_y(f"PinLabel_{i}", 16.05)
    # Subtle 20x4 character-cell grid on the LCD face (stays under the runtime overlay).
    plane_z = t + 4.84  # 6.44
    pw, ph = w * 0.78, d * 0.58
    pitch_x = pw / 20.0
    pitch_y = ph / 4.0
    cell_mat = I.M("LCD_Cell", "#081F5E", roughness=0.3, emission="#081F5E", emission_strength=0.05)
    for r in range(4):
        for c in range(20):
            cx = -pw / 2 + pitch_x * (c + 0.5)
            cy = -1.0 - ph / 2 + pitch_y * (r + 0.5)
            K.box(f"LCD_Cell_{r}_{c}", (3.0, 4.0, 0.06), (cx, cy, plane_z + 0.03),
                  cell_mat, bevel=0.0)


# ───────────────────────────── bh1750-light ─────────────────────────────
def _bh1750(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Remove the oversized sense cube that hid the chip and optical window.
    _del("ANIM_Sense")
    _del("BH1750_Mark")
    # Make the optical window the pulsing sense node so the chip stays visible.
    win = bpy.data.objects.get("BH1750_Window")
    if win is not None:
        win.name = "ANIM_Sense_Window"
        win.data.materials.clear()
        win.data.materials.append(I.M("ANIM_Sense_Glass", "#1B3A5C", roughness=0.15, coat=0.7,
                                       emission="#60A5FA", emission_strength=0.25))
    # Move LED off the corner mounting hole to the free right-hand strip.
    led = bpy.data.objects.get("ANIM_LED_Green")
    if led is not None:
        led.location.x = 8.3 * K.MM
        led.location.y = 1.5 * K.MM
    # Lower-profile header to meet the 6 mm target height (was 8.3 mm).
    _del_prefix("Header_Base_")
    _del_prefix("Header_Pin_")
    xs = I.header_xs(4, w, margin=3.2)
    I.header("Header", xs, d / 2 - 1.7, t, pin_h=2.6, base_h=1.8)


# ───────────────────────────── vl53l0x-tof ─────────────────────────────
def _vl53l0x(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # Rebuild optical housings forward so pin labels are readable between housing and header.
    _del_prefix("ToF_Window_")
    _del_prefix("ToF_Lens_")
    _del("ANIM_Sense")
    _del("Text_VL53L0X")
    _del_prefix("Header_Base_")
    _del_prefix("Header_Pin_")
    _del_prefix("PinLabel_")
    _del("ANIM_LED_Green")

    lens_mat = I.M("ANIM_Sense_Lens", "#141A24", roughness=0.12, coat=0.8,
                   emission="#22D3EE", emission_strength=0.18)
    hy = -0.9
    for i, (dx, col) in enumerate([(-2.6, "#10141C"), (2.6, "#18233E")]):
        K.box(f"ToF_Window_{i}", (4.2, 4.4, 3.2), (dx, hy, t + 1.6),
              I.M(f"ToF_Housing_{i}", "#22242A", roughness=0.35), bevel=0.5)
        K.ring(f"ToF_LensRing_{i}", 1.65, 1.35, 0.16, (dx, hy, t + 3.28),
               I.steel("ToF_Ring"), verts=24)
        K.cyl(f"ANIM_Sense_Lens{i}", 1.35, 0.25, (dx, hy, t + 3.32),
              lens_mat, verts=20, bevel=0.05)
    xs = I.header_xs(4, w, margin=3.2)
    I.header("Header", xs, d / 2 - 1.6, t, pin_h=2.6, base_h=1.8)
    for i, pid in enumerate(["VCC", "GND", "SCL", "SDA"]):
        I.label(pid, 0.95, xs[i], 2.55, t + 0.08, name=f"PinLabel_{i}")
    I.label("VL53L0X", 1.6, 0, -4.5, t + 0.08, bold=True)
    I.led_node("ANIM_LED_Green", 7.5, 0.2, t, "Green", "#22C55E", r=0.55, h=0.55)


# ───────────────────────────── hx711-load-cell ─────────────────────────────
def _hx711(cfg):
    w, d, h = cfg["bbox"]
    # Clear the kit build completely and lay out bar (back) + PCB (front) side by side.
    for obj in list(bpy.data.collections[K.MODEL_COLLECTION].objects):
        bpy.data.objects.remove(obj, do_unlink=True)

    t = 1.6
    bar_y = 5.8
    bar_h = 8.4
    pcb_y = -5.8
    # ── silver load-cell bar (rests on ground, spans full width) ──
    K.box("LoadCell_Bar", (w, 10.4, bar_h), (0, bar_y, bar_h / 2),
          I.metal("LoadCell_Alu"), bevel=0.9)
    # milled pocket + amber Kapton strain gauge (the ANIM_Sense node)
    K.box("LoadCell_Pocket", (15.0, 5.6, 0.16), (-11.5, bar_y, bar_h),
          I.M("LoadCell_Pocket", "#6E747C", metallic=0.8, roughness=0.4), bevel=0.2)
    K.box("ANIM_Sense_Gauge", (10.5, 4.0, 0.22), (-11.5, bar_y, bar_h + 0.19),
          I.M("Strain_Gauge", "#D8B12A", roughness=0.45,
              emission="#F59E0B", emission_strength=0.18), bevel=0.25)
    grid_mat = I.M("Strain_Grid", "#8A5A18", roughness=0.5)
    for k in range(5):
        gx = -15.1 + k * 1.8
        K.box(f"Gauge_Grid_{k}", (0.28, 3.2, 0.05), (gx, bar_y, bar_h + 0.325),
              grid_mat, bevel=0.0)
    # mounting holes (dark bore + chamfer ring) near both ends, plus centre tapped hole
    hole_mat = I.dark("Hole_Dark")
    for name, hx, hr in [("L", -21.5, 2.2), ("R", 21.5, 2.2), ("C", 5.5, 2.0)]:
        K.cyl(f"LoadCell_Hole_{name}", hr, 0.12, (hx, bar_y, bar_h + 0.04),
              hole_mat, verts=24, bevel=0.0)
        K.ring(f"LoadCell_HoleRing_{name}", hr + 0.55, hr, 0.14, (hx, bar_y, bar_h + 0.05),
               I.metal("LoadCell_Ring"), verts=24)
    K.box("LoadCell_Line", (9.0, 0.18, 0.05), (-1.5, bar_y, bar_h + 0.02),
          I.dark("LoadCell_Line"), bevel=0.0)
    I.label("5kg", 1.8, 14.0, bar_y, bar_h + 0.03, "#2A2D33", extrude=0.04, bold=True)

    # ── red HX711 PCB (front half, rests on ground) ──
    K.box("HX711_PCB", (34.0, 10.4, t), (-4.0, pcb_y, t / 2),
          I.pcb_mat(I.PCB_RED), bevel=0.4)
    I.chip("HX711", 7.0, 5.0, 1.4, -11.0, -6.0, t, label_text="HX711", pins=16)
    # small SMD passives for board realism
    K.box("SMD_Cap_0", (1.5, 0.9, 0.5), (-6.2, -8.9, t + 0.25),
          I.M("SMD_Ceramic", "#B08A5A", roughness=0.5), bevel=0.1)
    K.box("SMD_Res_0", (1.2, 0.7, 0.4), (-6.2, -3.1, t + 0.2),
          I.black("Resistor_Black"), bevel=0.1)
    # 4-pin MCU header (VCC GND DT SCK) with readable labels
    xs = [x + 4.5 for x in I.header_xs(4, 11.0, margin=1.0, spacing=2.6)]
    I.header("Header", xs, -2.1, t, pin_h=5.0, base_h=2.0, base_size=2.4)
    for i, pid in enumerate(["VCC", "GND", "DT", "SCK"]):
        I.label(pid, 0.95, xs[i], -4.05, t + 0.08, name=f"PinLabel_{i}")
    # 4-pin load-cell header along the left edge (E+ E- A+ A-)
    ys = [-9.1, -6.9, -4.7, -2.5]
    for i, y in enumerate(ys):
        K.box(f"LC_Header_Base_{i}", (2.2, 2.2, 1.8), (-19.4, y, t + 0.9),
              I.black(), bevel=0.18)
        K.cyl(f"LC_Header_Pin_{i}", 0.32, 4.8, (-19.4, y, t + 1.8 + 2.4),
              I.metal(), verts=8, bevel=0.03)
    for i, pid in enumerate(["E+", "E-", "A+", "A-"]):
        I.label(pid, 0.72, -16.9, ys[i], t + 0.08, name=f"LC_PinLabel_{i}")
    I.label("HX711 + 5kg", 1.5, 3.0, -8.5, t + 0.08, bold=True)
    I.label("LOAD CELL AMP", 1.0, 4.2, -6.3, t + 0.08)
    I.led_node("ANIM_LED_Green", 11.2, -9.0, t, "Green", "#22C55E", r=0.55, h=0.55)


FIXES = {
    "max7219-led-matrix": _max7219,
    "ili9341-tft-spi": _tft,
    "lcd-20x4-i2c": _lcd20x4,
    "bh1750-light": _bh1750,
    "vl53l0x-tof": _vl53l0x,
    "hx711-load-cell": _hx711,
}


def apply(cfg):
    fn = FIXES.get(cfg.get("id"))
    if fn is not None:
        fn(cfg)
