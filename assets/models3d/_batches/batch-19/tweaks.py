"""Batch-local model tweaks (owned by this batch's sub-agent).

`apply(cfg)` runs after iot_kit.build(cfg) — rename/replace/adjust objects for
specific model ids. `build_custom(cfg)` supplies full geometry when a model's
archetype is "custom". Keep everything inside `assets/models3d/_batches/batch-19/`.
"""
from __future__ import annotations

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


def _fix_alpha_display(cfg):
    """Replace the 4 red cubes with a real black 14-segment display face + digits."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["AL_Digit_", "AL_Seg_", "ANIM_Sense", "HT16K33", "PinLabel_"])
    face_w = w * 0.86
    face_d = d * 0.60
    fy = 1.2
    K.box("AL_Bezel", (face_w, face_d, 3.2), (0, fy, t + 1.6), I.dark("AL_Bezel"), bevel=0.5)
    K.box("AL_Face", (face_w - 2.0, face_d - 2.0, 0.3), (0, fy, t + 3.25),
          I.M("AL_Face", "#160707", roughness=0.35), bevel=0.1)
    seg_mat = I.M("ANIM_LED_Red", "#FF3B30", roughness=0.3, emission="#FF3B30", emission_strength=0.6)
    n = cfg.get("digits", 4)
    cell_w = (face_w - 6.0) / n
    hw = cell_w * 0.31
    hh = face_d * 0.31
    st = 0.85
    zc = t + 3.48
    # segment -> (dx/hw, dy/hh, w/hw_scale, h/hh_scale, rot)
    def seg_boxes():
        return {
            "a": (0.0, hh, 2 * hw * 0.78, st, 0),
            "d": (0.0, -hh, 2 * hw * 0.78, st, 0),
            "g1": (-hw * 0.50, 0.0, hw * 0.70, st, 0),
            "g2": (hw * 0.50, 0.0, hw * 0.70, st, 0),
            "f": (-hw, hh * 0.5, st, hh * 0.82, 0),
            "b": (hw, hh * 0.5, st, hh * 0.82, 0),
            "e": (-hw, -hh * 0.5, st, hh * 0.82, 0),
            "c": (hw, -hh * 0.5, st, hh * 0.82, 0),
            "m": (0.0, 0.0, st, hh * 0.9, 0),
            "h": (-hw * 0.5, hh * 0.5, st * 0.85, hh * 0.62, -45),
            "j": (hw * 0.5, hh * 0.5, st * 0.85, hh * 0.62, 45),
            "k": (-hw * 0.5, -hh * 0.5, st * 0.85, hh * 0.62, 45),
            "l": (hw * 0.5, -hh * 0.5, st * 0.85, hh * 0.62, -45),
        }
    char_map = {
        "T": ("a", "m"),
        "E": ("a", "f", "e", "d", "g1", "g2"),
        "S": ("a", "f", "g1", "g2", "c", "d"),
        "H": ("f", "b", "e", "c", "g1", "g2"),
        "P": ("a", "b", "f", "g1", "g2", "e"),
        "L": ("f", "e", "d"),
        "O": ("a", "b", "c", "d", "e", "f"),
        "4": ("f", "g1", "g2", "b", "c"),
        "2": ("a", "b", "g1", "g2", "e", "d"),
        "0": ("a", "b", "c", "d", "e", "f"),
        "1": ("b", "c"),
    }
    chars = "TEST"
    sb = seg_boxes()
    for k, ch in enumerate(chars[:n]):
        cx = -face_w / 2 + 3.0 + cell_w * (k + 0.5)
        for sname in char_map[ch]:
            dx, dy, sw, sh, rot = sb[sname]
            K.box(f"AL_Seg_{k}_{sname}", (sw, sh, 0.14), (cx + dx, fy + dy, zc),
                  seg_mat, bevel=0.0, rot=(0, 0, rot))
        # decimal point
        K.box(f"AL_Dot_{k}", (st * 0.9, st * 0.9, 0.14), (cx + hw * 1.35, fy - hh, zc),
              seg_mat, bevel=0.0)
    # HT16K33 backpack chip at front edge, clear of bezel and header.
    I.chip("HT16K33", 4.2, 2.8, 1.0, 0, -d * 0.37, t, label_text="HT16K33", pins=20)
    # Header labels: I2C backpack pins
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(["VCC", "GND", "SDA", "SCL"]):
        I.label(pid, 0.85, xs[i], d / 2 - 4.0, t + 0.08, name=f"PinLabel_{i}")
    I.label("14-SEG I2C", 1.1, -w * 0.28, -d * 0.37, t + 0.08, name="Text_14SEG")


def _fix_ws2812_matrix(cfg):
    """Flat 5050 LED packages, clean front, edge connector clear of LED grid."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["MX_Border", "PCB_Hole_", "PCB_Ring_", "MX_HUB", "MX_Jack_",
                      "ANIM_Screen_Px_", "Text_HUB75", "Text_WS2812"])
    cols, rows = cfg.get("cols", 8), cfg.get("rows", 8)
    pitch = min(w * 0.92 / cols, d * 0.8 / rows)
    pkg = I.M("LED_Pkg", "#1E2026", roughness=0.45)
    lens_m = I.M("ANIM_LED_Red", "#E23B3B", roughness=0.25, emission="#E23B3B", emission_strength=0.35)
    for gx in range(cols):
        for gy in range(rows):
            px = -((cols - 1) / 2 - gx) * pitch
            py = ((rows - 1) / 2 - gy) * pitch
            K.box(f"Px_Pkg_{gx}_{gy}", (pitch * 0.78, pitch * 0.78, 1.2), (px, py, t + 0.6), pkg, bevel=0.12)
            K.cyl(f"ANIM_Screen_Px_{gx}_{gy}", pitch * 0.27, 0.5, (px, py, t + 1.45), lens_m, verts=12, bevel=0.08)
    # 3-pin data connector at bottom edge, clear of bottom LED row
    y_hub = -d / 2 + 2.9
    K.box("MX_HUB", (8.5, 4.2, 5.0), (0, y_hub, t + 2.5), I.dark("MX_HUB"), bevel=0.35)
    for k in (-1, 0, 1):
        K.cyl(f"MX_Pin_{k}", 0.42, 4.9, (k * 2.54, y_hub, t + 7.45), I.metal("MX_Jack"), verts=8, bevel=0.04)
    I.label("WS2812 8x8", 1.5, 0, d / 2 - 2.4, t + 0.08, "#C8C8C8", name="Text_WS2812", bold=True)


def _fix_led_bar_graph(cfg):
    """Compact 10-segment LED bar array in a dark housing + subtle sense strip."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["BG_LED_", "ANIM_Sense"])
    house_w, house_d = w * 0.86, d * 0.52
    K.box("BG_Housing", (house_w, house_d, 4.6), (0, -0.6, t + 2.3), I.dark("BG_Housing"), bevel=0.45)
    mats = {
        "g": I.M("BG_Green", "#22C55E", roughness=0.25, emission="#22C55E", emission_strength=0.45),
        "y": I.M("BG_Yellow", "#FACC15", roughness=0.25, emission="#FACC15", emission_strength=0.45),
        "r": I.M("BG_Red", "#E23B3B", roughness=0.25, emission="#E23B3B", emission_strength=0.45),
    }
    pitch = 4.0
    for k in range(10):
        cx = (k - 4.5) * pitch
        key = "g" if k < 6 else ("y" if k < 8 else "r")
        K.box(f"BG_LED_{k}", (2.7, house_d * 0.66, 0.4), (cx, -0.6, t + 4.6 + 0.2),
              mats[key], bevel=0.14)
    K.box("ANIM_Sense", (w * 0.5, 0.5, 0.2), (0, -d / 2 + 1.0, t + 0.1),
          I.M("ANIM_Sense_Mat", "#22C55E", roughness=0.45), bevel=0.1)


def _fix_hub75(cfg):
    """Remove diamond border, flat LED packages, HUB75 IDC connector inside board."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["MX_Border", "PCB_Hole_", "PCB_Ring_", "MX_HUB", "MX_Jack_",
                      "ANIM_Screen_Px_", "Text_P2.5"])
    cols, rows = cfg.get("cols", 12), cfg.get("rows", 6)
    pitch = min(w * 0.92 / cols, d * 0.8 / rows)
    pkg = I.M("LED_Pkg", "#1E2026", roughness=0.45)
    lens_m = I.M("ANIM_LED_Red", "#E23B3B", roughness=0.25, emission="#E23B3B", emission_strength=0.35)
    for gx in range(cols):
        for gy in range(rows):
            px = -((cols - 1) / 2 - gx) * pitch
            py = ((rows - 1) / 2 - gy) * pitch
            K.box(f"Px_Pkg_{gx}_{gy}", (pitch * 0.78, pitch * 0.78, 1.4), (px, py, t + 0.7), pkg, bevel=0.12)
            K.cyl(f"ANIM_Screen_Px_{gx}_{gy}", pitch * 0.30, 0.5, (px, py, t + 1.65), lens_m, verts=12, bevel=0.08)
    # HUB75 16-pin shrouded IDC header, bottom centre, kept inside board footprint
    hy = -d / 2 + 4.1
    K.box("MX_HUB", (26.0, 7.0, 9.8), (0, hy, t + 4.9), I.dark("MX_HUB"), bevel=0.4)
    K.box("MX_HUB_Slot", (21.5, 3.4, 0.3), (0, hy, t + 9.78), I.dark("MX_Slot"), bevel=0.05)
    for r in (-1, 1):
        for c in range(8):
            K.box(f"MX_HUB_Pin_{r}_{c}", (0.6, 0.6, 0.5), ((c - 3.5) * 2.54, hy + r * 0.9, t + 9.7),
                  I.gold("MX_Pin"), bevel=0.04)
    I.label("P2.5 64x32", 1.7, 0, d / 2 - 2.6, t + 0.08, "#C8C8C8", name="Text_P2.5", bold=True)


def _fix_nextion(cfg):
    """Shift bezel up to free bottom strip for header/labels; clearer screen; marking."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["NX_Bezel", "ANIM_Screen", "NX_IC", "NX_Hdr", "NXL_",
                      "PCB_Hole_", "PCB_Ring_"])
    by = 1.4
    K.box("NX_Bezel", (w * 0.94, d * 0.82, 2.0), (0, by, t + 1.0),
          I.M("NX_Bezel", "#1A1E24", roughness=0.5), bevel=0.8)
    I.screen_plane("ANIM_Screen", w * 0.82, d * 0.68, 0, by, t + 2.1, color="#0E1A2A")
    I.label("NEXTION", 1.1, 0, 22.0, t + 2.05, "#C8CCD2", name="Text_NEXTION", bold=True)
    xs = I.header_xs(4, w, margin=6.0)
    hy = -d / 2 + 2.3
    I.header("NX_Hdr", xs, hy, t, pin_h=max(4.5, h - t - 2.5))
    for i, pid in enumerate(["5V", "GND", "TX", "RX"]):
        I.label(pid, 0.95, xs[i], -d / 2 + 4.4, t + 0.08, name=f"NXL_{i}")
    I.led_node("ANIM_LED_Red", w / 2 - 8.0, hy, t, "Red", "#EF4444", r=0.5, h=0.5)


def _fix_oled_ssd1351(cfg):
    """Thin sense strip instead of slab on screen; clean corner holes; pin labels."""
    w, d, h = cfg["bbox"]
    t = 1.4
    _delete_prefixes(["ANIM_Sense", "PCB_Hole_", "PCB_Ring_", "PinLabel_"])
    for sx in (-1, 1):
        for sy in (-1, 1):
            hx, hy = sx * (w / 2 - 3.2), sy * (d / 2 - 3.0)
            K.cyl(f"PCB_Hole_{sx}_{sy}", 1.15, 0.06, (hx, hy, t + 0.02),
                  I.dark("Hole_Dark"), verts=16, bevel=0.0)
            K.ring(f"PCB_Ring_{sx}_{sy}", 1.7, 1.15, 0.10, (hx, hy, t + 0.04),
                   I.gold("Hole_Gold"), verts=18)
    K.box("ANIM_Sense", (w * 0.5, 0.5, 0.2), (0, -d / 2 + 1.75, t + 0.1),
          I.M("ANIM_Sense_Mat", "#60A5FA", roughness=0.45), bevel=0.1)
    xs = I.header_xs(4, w, margin=3.2)
    for i, pid in enumerate(["GND", "VCC", "SCL", "SDA"]):
        I.label(pid, 0.85, xs[i], d / 2 - 1.7 - 2.3, t + 0.08, name=f"PinLabel_{i}")
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = -13.5 * K.MM
        led.location.y = 12.8 * K.MM


def _fix_ws2811_strip(cfg):
    """Rebuild the mis-archetyped TFT as a proper 12V WS2811 LED strip."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["PCB", "Silk_", "TFT_Frame", "ANIM_Screen", "Header_",
                      "PinLabel_", "Text_ILI9341"])
    pm = bpy.data.materials.get("PCB_Main")
    if pm is not None:
        bpy.data.materials.remove(pm, do_unlink=True)
    K.box("Strip_PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat("#14161C"), bevel=0.4)
    cols = ["#EF4444", "#F59E0B", "#22C55E", "#06B6D4", "#3B82F6", "#8B5CF6", "#EC4899", "#FFFFFF"]
    n = 22
    x0, x1 = -122.0, 128.0
    pitch = (x1 - x0) / (n - 1)
    pkg = I.white("Pixel_White")
    for i in range(n):
        x = x0 + i * pitch
        K.box(f"Pixel_Base_{i}", (5.2, 5.2, 2.6), (x, 0, t + 1.3), pkg, bevel=0.4)
        col = cols[i % 8]
        m = I.M(f"ANIM_LED_RGB_{i}", col, roughness=0.2, emission=col, emission_strength=0.6, coat=0.5)
        K.box(f"ANIM_LED_RGB_{i}", (3.4, 3.4, 2.0), (x, 0, t + 2.6 + 1.0), m, bevel=0.3)
    # Input solder pads + labels at left end-zone
    for i, (x, pid) in enumerate([(-146.0, "12V"), (-140.5, "DIN"), (-135.0, "GND")]):
        K.box(f"Strip_Pad_{i}", (2.4, 2.8, 0.2), (x, -5.0, t + 0.1), I.gold("Strip_Pad"), bevel=0.1)
        I.label(pid, 0.85, x, 5.0, t + 0.08, name=f"PinLabel_{i}", bold=True)
    # Cut-line marks between groups of 3 LEDs
    for g in range(1, n // 3):
        x = x0 + (g * 3 - 0.5) * pitch
        K.box(f"Cut_{g}", (0.35, d - 2.4, 0.06), (x, 0, t + 0.03), I.white("Cut_Silk"), bevel=0.0)
    I.label("WS2811 12V", 0.95, 141.0, 0, t + 0.08, "#C8C8C8", rot=(0, 0, 90),
            name="Text_WS2811", bold=True)


def _fix_hc05_style(cfg, mark, pins):
    """Shield marking, shield clear of header/pin labels, LEDs clear of corner hole."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["HC05_Module", "HC05_Pad_", "Text_HC-05", "PinLabel_"])
    K.box("HC05_Module", (w * 0.62, d * 0.55, 3.2), (-1.5, -1.8, t + 1.6),
          I.metal("HC05_Shield"), bevel=0.4)
    I.label(mark, 1.7, -1.5, -1.8, t + 3.24, "#20242A", name=f"Text_{mark}", bold=True)
    xs = I.header_xs(6, w, margin=3.0)
    for i, pid in enumerate(pins):
        I.label(pid, 0.80, xs[i], 3.65, t + 0.08, name=f"PinLabel_{i}")
    red = _find("ANIM_LED_Red")
    if red is not None:
        red.location.x = 14.0 * K.MM
        red.location.y = -4.2 * K.MM
    blue = _find("ANIM_LED_Blue")
    if blue is not None:
        blue.location.x = 11.4 * K.MM
        blue.location.y = -4.2 * K.MM


def _fix_hc06(cfg):
    _fix_hc05_style(cfg, "HC-06", ["VCC", "GND", "TXD", "RXD", "STATE", "KEY"])


def _fix_hm10(cfg):
    _fix_hc05_style(cfg, "HM-10", ["VCC", "GND", "TXD", "RXD", "STATE", "BRK"])


def _fix_lora(cfg, title, sub):
    """Model-specific shield marking, pin labels, LED clear of corner hole."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["LoRa_Shield", "Text_Ra-02", "Text_SX1278", "PinLabel_"])
    cx, cy = -w * 0.10, 0.2
    K.box("LoRa_Shield", (w * 0.56, d * 0.54, 3.2), (cx, cy, t + 1.6),
          I.metal("LoRa_Shield"), bevel=0.4)
    I.label(title, 1.5, cx, cy + 1.2, t + 3.24, "#20242A", name=f"Text_{title}", bold=True)
    I.label(sub, 0.95, cx, cy - 1.4, t + 3.24, "#20242A", name=f"Text_{title}_Sub")
    xs = I.header_xs(4, w * 0.42, margin=1.0, spacing=2.4)
    top = ["VIN", "GND", "EN", "G0"]
    bot = ["SCK", "MISO", "MOSI", "CS"]
    for side, names in ((1, top), (-1, bot)):
        for i, pid in enumerate(names):
            I.label(pid, 0.72, xs[i] - w * 0.12, side * (d / 2 - 4.3), t + 0.08,
                    name=f"PinLabel_{side}_{i}")
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = (w / 2 - 7.5) * K.MM
        led.location.y = (d / 2 - 3.0) * K.MM


def _fix_sim_module(cfg, title, sub):
    """Correct shield marking; shrink/reposition shield and SIM slot clear of holes."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["SIM_Shield", "Text_SIM800L", "SIM_Slot"])
    cx, cy = -w * 0.13, d * 0.07
    K.box("SIM_Shield", (w * 0.48, d * 0.46, 3.4), (cx, cy, t + 1.7),
          I.metal("SIM_Shield"), bevel=0.4)
    I.label(title, 1.45, cx, cy + 0.9, t + 3.44, "#20242A", name=f"Text_{title}", bold=True)
    I.label(sub, 0.95, cx, cy - 1.8, t + 3.44, "#20242A", name=f"Text_{title}_Sub")
    K.box("SIM_Slot", (w * 0.22, d * 0.12, 1.2), (w * 0.19, -d * 0.24, t + 0.6),
          I.steel("SIM_Slot"), bevel=0.2)
    led = _find("ANIM_LED_Blue")
    if led is not None:
        led.location.x = (w / 2 - 8.0) * K.MM
        led.location.y = (-d / 2 + 2.8) * K.MM


def _fix_ethernet(cfg, marking, pin_names):
    """Realistic RJ45 magjack with front port/LEDs; 8-pin header; subtle sense strip."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["Eth_Jack", "Eth_Slot", "Eth_IC", "ANIM_LED_", "ANIM_Sense",
                      "Header_", "PinLabel_"])
    jw, jd, jh = 16.5, 21.0, 13.2
    jx, jy = -w * 0.20, -d * 0.06
    shell = I.M("Eth_Shell", "#B8BDC4", metallic=0.85, roughness=0.4)
    K.box("Eth_Jack", (jw, jd, jh), (jx, jy, t + jh / 2), shell, bevel=0.5)
    K.box("Eth_Slot", (jw * 0.74, 0.5, 6.2), (jx, jy - jd / 2 - 0.1, t + 4.6),
          I.dark("Eth_Slot"), bevel=0.2)
    for k in range(8):
        px = jx - jw * 0.30 + k * (jw * 0.60 / 7)
        K.box(f"Eth_Contact_{k}", (0.35, 0.35, 1.1), (px, jy - jd / 2 - 0.32, t + 6.7),
              I.gold("Eth_Contact"), bevel=0.0)
    for k, (nm, col) in enumerate((("Green", "#22C55E"), ("Amber", "#F59E0B"))):
        m = I.M(f"ANIM_LED_{nm}", col, roughness=0.25, emission=col, emission_strength=0.3)
        K.box(f"ANIM_LED_{nm}", (1.5, 0.35, 1.1),
              (jx + (-1 if k == 0 else 1) * jw * 0.34, jy - jd / 2 - 0.16, t + jh - 1.8),
              m, bevel=0.1)
    I.chip("Eth_IC", 8.0, 8.0, 1.4, w * 0.18, -d * 0.18, t, label_text=marking, pins=48)
    xs = I.header_xs(len(pin_names), w, margin=4.0, spacing=2.54)
    hy = d / 2 - 1.8
    I.header("Header", xs, hy, t, pin_h=6.0)
    for i, pid in enumerate(pin_names):
        I.label(pid, 0.62, xs[i], hy - 2.1, t + 0.08, name=f"PinLabel_{i}")
    K.box("ANIM_Sense", (w * 0.4, 0.5, 0.2), (0, -d / 2 + 1.6, t + 0.1),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.1)


def _fix_xbee(cfg, title, sub, pins):
    """Shield marking, flat castellation pads, IPEX connector, subtle sense strip."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["XB_Shield", "Text_CC2530", "Text_XBEE", "XB_Pad_", "XB_AntPad",
                      "ANIM_LED_Green", "ANIM_Sense", "PinLabel_"])
    sw, sd = w * 0.58, d * 0.54
    cx, cy = 0.0, -d * 0.04
    K.box("XB_Shield", (sw, sd, 3.2), (cx, cy, t + 1.6), I.metal("XB_Shield"), bevel=0.4)
    I.label(title, 1.35, cx, cy + 0.9, t + 3.25, "#20242A", name=f"Text_{title}", bold=True)
    I.label(sub, 0.85, cx, cy - 1.6, t + 3.25, "#20242A", name=f"Text_{title}_Sub")
    for k in range(10):
        px = -sw / 2 + 1.4 + k * (sw - 2.8) / 9
        for sy in (-1, 1):
            K.box(f"XB_Pad_{k}_{sy}", (1.4, 1.6, 0.25),
                  (px, cy + sy * (sd / 2 + 0.9), t + 0.125),
                  I.gold("XB_Pad"), bevel=0.05)
    # IPEX / u.FL antenna connector on right side
    ix = w / 2 - 4.6
    K.cyl("IPEX_Base", 1.35, 0.7, (ix, cy, t + 0.35), I.gold("IPEX_Gold"), verts=18, bevel=0.1)
    K.cyl("IPEX_Core", 0.65, 0.9, (ix, cy, t + 0.55), I.dark("IPEX_Dark"), verts=14, bevel=0.05)
    xs = I.header_xs(len(pins), w, margin=3.2)
    hy = d / 2 - 1.8
    for i, pid in enumerate(pins):
        I.label(pid, 0.72, xs[i], hy - 2.1, t + 0.08, name=f"PinLabel_{i}")
    led_x, led_y = w / 2 - 7.5, -d / 2 + 3.0
    I.led_node("ANIM_LED_Green", led_x, led_y, t, "Green", "#22C55E", r=0.55, h=0.55)
    K.box("ANIM_Sense", (w * 0.4, 0.5, 0.2), (0, -d / 2 + 1.6, t + 0.1),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.1)


def _fix_rf433_pair(cfg):
    """Clean side-by-side 433 MHz TX (green) + RX (blue) pair, no overlaps."""
    t = 1.6
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    # TX module (green, left)
    tx_x, tx_w, tx_d = -10.5, 12.5, 17.5
    K.box("PCB_TX", (tx_w, tx_d, t), (tx_x, 0, t / 2),
          I.M("PCB_TX_Mat", "#1E7A3C", roughness=0.42, coat=0.18), bevel=0.25)
    K.box("TX_SAW", (9.5, 4.5, 3.8), (tx_x, 3.0, t + 1.9), I.metal("TX_SAW"), bevel=0.3)
    K.cyl("TX_Ant", 0.35, 11.8, (tx_x + 4.4, 6.8, t + 5.9), I.metal("TX_Ant"), verts=8, bevel=0.02)
    txs = [tx_x - 2.54, tx_x, tx_x + 2.54]
    I.header("TX_Hdr", txs, -6.6, t, pin_h=5.0)
    for i, pid in enumerate(["VCC", "GND", "DAT"]):
        I.label(pid, 0.62, txs[i], -4.9, t + 0.08, name=f"TX_PinLabel_{i}")
    I.label("TX", 1.1, tx_x - 4.8, -6.8, t + 0.08, name="Text_TX", bold=True)
    # RX module (blue, right)
    rx_x, rx_w, rx_d = 7.8, 18.0, 19.0
    K.box("RX_Board", (rx_w, rx_d, t), (rx_x, 0, t / 2),
          I.M("PCB_RX_Mat", "#1553A0", roughness=0.42, coat=0.18), bevel=0.25)
    K.cyl("RX_Coil", 2.0, 3.2, (rx_x - 4.6, 2.5, t + 1.6),
          I.M("RX_Coil", "#14161C", roughness=0.5), verts=18, bevel=0.3)
    K.box("RX_Can", (6.5, 5.0, 3.6), (rx_x + 2.7, 3.5, t + 1.8), I.metal("RX_Can"), bevel=0.3)
    K.box("RX_Trim", (3.0, 3.0, 2.4), (rx_x + 5.0, -0.8, t + 1.2),
          I.M("RX_Trim", "#1D4ED8", roughness=0.45), bevel=0.25)
    K.cyl("RX_Trim_Screw", 0.8, 0.35, (rx_x + 5.0, -0.8, t + 2.55),
          I.gold("RX_Trim_Screw"), verts=14, bevel=0.05)
    rxs = [rx_x - 3.81, rx_x - 1.27, rx_x + 1.27, rx_x + 3.81]
    I.header("RX_Hdr_A", rxs, -7.6, t, pin_h=5.0)
    I.header("RX_Hdr_B", rxs, -5.06, t, pin_h=5.0)
    K.cyl("RX_AntPad", 0.9, 0.25, (rx_x - 6.8, 7.2, t + 0.12), I.gold("RX_AntPad"), verts=14, bevel=0.05)
    K.cyl("RX_Ant", 0.32, 9.0, (rx_x - 6.8, 7.2, t + 4.5), I.metal("TX_Ant"), verts=8, bevel=0.02)
    I.label("RX", 1.1, rx_x - 6.6, -7.2, t + 0.08, name="Text_RX", bold=True)
    I.led_node("ANIM_LED_Green", rx_x + 7.6, 0.5, t, "Green", "#22C55E", r=0.5, h=0.5)
    K.box("ANIM_Sense", (8.0, 0.35, 0.2), (tx_x, -8.3, t + 0.1),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.08)


def _fix_max485(cfg):
    """Rebuild mis-archetyped USB-TTL board as a MAX485 TTL-to-RS485 module."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    K.box("PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat("#1553A0"), bevel=0.35)
    I.silk_border(w, d, t)
    cx, cy = -2.0, 0.4
    I.chip("MAX485", 9.5, 5.0, 3.6, cx, cy, t, label_text="MAX485", pins=0)
    for sy in (-1, 1):
        for p in range(4):
            px = cx - 3.6 + p * 2.4
            K.box(f"MAX485_Leg_{sy}_{p}", (0.55, 1.0, 2.2), (px, cy + sy * 3.1, t + 1.1),
                  I.metal("DIP_Leg"), bevel=0.02)
    xs = [-w / 2 + 3.4 + i * 2.54 for i in range(4)]
    hy = d / 2 - 1.8
    I.header("Header", xs, hy, t, pin_h=6.5)
    for i, pid in enumerate(["VCC", "A", "B", "GND"]):
        I.label(pid, 0.75, xs[i], hy - 2.1, t + 0.08, name=f"PinLabel_{i}")
    I.screw_terminal("Term_AB", w / 2 - 6.0, 0, t, poles=2, color=I.BLUE_TERM,
                     height=10.5, depth=8.0, width=11.0, entry_side="+x")
    I.label("A", 0.85, w / 2 - 9.6, -d / 2 + 2.2, t + 0.08, name="Text_TermA")
    I.label("B", 0.85, w / 2 - 6.0, -d / 2 + 2.2, t + 0.08, name="Text_TermB")
    I.label("MAX485 RS485", 1.0, -1.5, -4.8, t + 0.08, name="Text_MAX485", bold=True)
    I.led_node("ANIM_LED_Red", -w / 2 + 3.0, -d / 2 + 3.0, t, "Red", "#EF4444", r=0.55, h=0.55)
    K.box("ANIM_Sense", (w * 0.45, 0.5, 0.2), (0, -5.85, t + 0.1),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.1)


def _fix_max3232(cfg):
    """Rebuild mis-archetyped USB-TTL board as a MAX3232 RS232-TTL module."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    K.box("PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat("#1553A0"), bevel=0.35)
    I.silk_border(w, d, t)
    I.chip("MAX3232", 7.6, 5.0, 1.4, 0, 0.2, t, label_text="MAX3232", pins=16)
    for i, (x, y) in enumerate([(-8.8, 1.6), (-8.8, -2.0), (8.8, 1.6), (8.8, -2.0)]):
        K.box(f"Cap_{i}", (2.4, 1.5, 1.0), (x, y, t + 0.5),
              I.M("Cap_Tan", "#C9B37E", roughness=0.5), bevel=0.12)
        for sx in (-1, 1):
            K.box(f"Cap_{i}_Pad_{sx}", (0.5, 1.7, 0.12), (x + sx * 1.45, y, t + 0.06),
                  I.metal("Cap_Pad"), bevel=0.0)
    hy = d / 2 - 1.8
    xsL = [-w / 2 + 2.6 + i * 2.54 for i in range(4)]
    I.header("Header_L", xsL, hy, t, pin_h=6.0)
    for i, pid in enumerate(["VCC", "GND", "TX", "RX"]):
        I.label(pid, 0.72, xsL[i], hy - 2.1, t + 0.08, name=f"PinLabel_L_{i}")
    xsR = [w / 2 - 8.2 + i * 2.54 for i in range(3)]
    I.header("Header_R", xsR, hy, t, pin_h=6.0)
    for i, pid in enumerate(["TX", "RX", "GND"]):
        I.label(pid, 0.72, xsR[i], hy - 2.1, t + 0.08, name=f"PinLabel_R_{i}")
    I.label("MAX3232 RS232", 0.95, 0, -d / 2 + 2.2, t + 0.08, name="Text_MAX3232", bold=True)
    I.led_node("ANIM_LED_Red", w / 2 - 2.8, -d / 2 + 2.6, t, "Red", "#EF4444", r=0.5, h=0.5)


def _fix_mcp2515(cfg):
    """MCP2515 + TJA1050 CAN module with SPI header, screw terminal, crystal."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    K.box("PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat("#1553A0"), bevel=0.35)
    I.silk_border(w, d, t)
    # MCP2515 DIP-18 style controller (left)
    cx, cy = -16.0, 0.5
    I.chip("MCP2515", 16.0, 7.0, 3.6, cx, cy, t, label_text="MCP2515", pins=0)
    for sy in (-1, 1):
        for p in range(9):
            px = cx - 6.4 + p * 1.6
            K.box(f"MCP_Leg_{sy}_{p}", (0.55, 1.1, 2.2), (px, cy + sy * 4.05, t + 1.1),
                  I.metal("DIP_Leg"), bevel=0.02)
    # TJA1050 CAN transceiver (SOIC-8)
    I.chip("TJA1050", 5.0, 4.0, 1.5, 4.0, 2.0, t, label_text="TJA1050", pins=8)
    # Crystal + termination resistor
    K.box("Crystal", (4.5, 2.0, 1.5), (-4.8, 5.5, t + 0.75), I.metal("Crystal_Can"), bevel=0.35)
    K.box("Term_R", (2.4, 1.4, 0.8), (4.0, -4.0, t + 0.4),
          I.M("Res_Tan", "#C9B37E", roughness=0.5), bevel=0.1)
    # SPI header (top edge)
    pins = ["VCC", "GND", "CS", "SO", "SI", "SCK", "INT"]
    xs = I.header_xs(len(pins), w, margin=4.0, spacing=2.54)
    hy = d / 2 - 1.8
    I.header("Header", xs, hy, t, pin_h=6.0)
    for i, pid in enumerate(pins):
        I.label(pid, 0.68, xs[i], hy - 2.1, t + 0.08, name=f"PinLabel_{i}")
    # 2-pole CAN screw terminal (right edge)
    I.screw_terminal("Term_CAN", w / 2 - 6.0, 0, t, poles=2, color=I.BLUE_TERM,
                     height=11.4, depth=8.5, width=11.0, entry_side="+x")
    I.label("H", 0.9, w / 2 - 8.0, -6.2, t + 0.08, name="Text_CAN_H")
    I.label("L", 0.9, w / 2 - 3.0, -6.2, t + 0.08, name="Text_CAN_L")
    I.label("MCP2515 CAN", 1.1, 0, -13.8, t + 0.08, name="Text_MCP2515", bold=True)
    I.led_node("ANIM_LED_Green", -w / 2 + 8.0, -d / 2 + 3.0, t, "Green", "#22C55E", r=0.55, h=0.55)
    K.box("ANIM_Sense", (w * 0.4, 0.5, 0.2), (0, -d / 2 + 1.6, t + 0.1),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.1)
    for sx in (-1, 1):
        for sy in (-1, 1):
            hx, hy2 = sx * (w / 2 - 3.5), sy * (d / 2 - 3.5)
            K.cyl(f"PCB_Hole_{sx}_{sy}", 1.15, 0.06, (hx, hy2, t + 0.02),
                  I.dark("Hole_Dark"), verts=16, bevel=0.0)
            K.ring(f"PCB_Ring_{sx}_{sy}", 1.7, 1.15, 0.10, (hx, hy2, t + 0.04),
                   I.gold("Hole_Gold"), verts=18)


def _fix_gps(cfg, marking, mark_size):
    """Patch antenna clear of cell/chip; subtle sense strip; UART labels; LED clear."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["GPS_Patch", "GPS_Cell", "GPS_MCU", "ANIM_LED_Red", "ANIM_Sense",
                      "PinLabel_"])
    p = min(w, d) * 0.52
    px, py = -w * 0.16, -d * 0.02
    K.box("GPS_Patch", (p, p, 4.0), (px, py, t + 2.0),
          I.M("GPS_Patch", "#2A2E35", roughness=0.6), bevel=0.3)
    K.box("GPS_PatchTop", (p * 0.8, p * 0.8, 0.4), (px, py, t + 4.2),
          I.M("GPS_PatchTop", "#3A4048", roughness=0.55), bevel=0.1)
    cr = min(3.5, min(w, d) * 0.10)
    K.cyl("GPS_Cell", cr, 2.2, (w / 2 - 5.2, -d * 0.06, t + 1.1),
          I.metal("GPS_Cell"), verts=24, bevel=0.2)
    cx, cy = w * 0.19, -d * 0.36
    I.chip("GPS_MCU", w * 0.18, 4.0, 1.0, cx, cy, t, pins=16)
    I.label(marking, mark_size, cx, cy, t + 1.04, "#C9CCD0",
            name="GPS_MCU_Mark", bold=True)
    xs = I.header_xs(4, w, margin=3.2)
    hy = d / 2 - 1.8
    for i, pid in enumerate(["VCC", "GND", "TX", "RX"]):
        I.label(pid, 0.78, xs[i], hy - 2.1, t + 0.08, name=f"PinLabel_{i}")
    I.led_node("ANIM_LED_Red", -w / 2 + 8.5, -d / 2 + 2.8, t, "Red", "#EF4444", r=0.5, h=0.5)
    K.box("ANIM_Sense", (w * 0.32, 0.5, 0.2), (-w * 0.10, -d / 2 + 1.6, t + 0.1),
          I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), bevel=0.1)


def _fix_ir_receiver(cfg):
    """HX1838 receiver dome + compact remote; subtle sense strip; clean labels."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    I.pcb(cfg, w, d, t, cfg.get("color", "#1553A0"))
    I.silk_border(w, d, t)
    rx0 = -w * 0.28
    K.box("IR_Dome", (6.8, 5.4, 6.2), (rx0, 0.5, t + 3.1),
          I.M("IR_Dome", "#14161C", roughness=0.55), bevel=0.6)
    K.cyl("IR_DomeLens", 2.5, 1.4, (rx0, 0.5, t + 6.9),
          I.M("IR_Lens_Dark", "#1B1226", roughness=0.12, coat=0.85), verts=20, bevel=0.4)
    K.cyl("IR_DomeLensCore", 1.5, 0.3, (rx0, 0.5, t + 7.65),
          I.dark("IR_Lens_Core"), verts=16, bevel=0.05)
    I.label("HX1838", 1.0, rx0, -5.6, t + 0.08, name="Text_HX1838", bold=True)
    # small IR remote sitting on right side of carrier
    rx, ry, rw, rd = 13.2, -0.4, 17.5, 18.9
    K.box("IR_Remote", (rw, rd, 5.0), (rx, ry, t + 2.5),
          I.M("IR_Remote", "#14161C", roughness=0.6), bevel=0.8)
    for k in range(9):
        row, col = k // 3, k % 3
        I.button_node(f"ANIM_Button_R{k}", rx - 4.6 + col * 4.6, -6.6 + row * 3.6,
                      t + 5.0, r=1.25, h=1.0)
    K.cyl("IR_RemoteLed", 1.9, 1.3, (rx, 6.6, t + 5.0 + 0.65),
          I.M("IR_Led_Dark", "#1B1226", roughness=0.1, coat=0.85), verts=18, bevel=0.2)
    I.chip("IR_IC", 4.0, 2.6, 1.0, 1.2, 2.2, t, pins=8)
    xs = I.header_xs(3, w, margin=4.0)
    hy = d / 2 - 1.8
    I.header("IR_Hdr", xs, hy, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["VCC", "GND", "OUT"]):
        I.label(pid, 0.78, xs[i], hy - 2.1, t + 0.08, name=f"PinLabel_{i}")
    I.led_node("ANIM_LED_Red", -19.5, -8.2, t, "Red", "#EF4444", r=0.5, h=0.5)
    K.box("ANIM_Sense", (w * 0.30, 0.5, 0.2), (-8.0, -d / 2 + 1.6, t + 0.1),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.1)


def _fix_ir_emitter(cfg):
    """KY-005 IR emitter: single 5mm IR LED + resistor + 3-pin header."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    I.pcb(cfg, w, d, t, cfg.get("color", "#1553A0"))
    I.silk_border(w, d, t)
    lx = -w * 0.25
    for i, off in enumerate((-1.25, 1.25)):
        K.cyl(f"IR_LED_Leg_{i}", 0.28, 1.6, (lx + off, 0, t + 0.8),
              I.metal("LED_Leg"), verts=8, bevel=0.02)
    K.cyl("IR_Emit", 2.4, 3.4, (lx, 0, t + 1.4 + 1.7),
          I.M("IR_Emit_Dark", "#1B1F3A", roughness=0.12, coat=0.9), verts=20, bevel=0.35)
    K.sphere("IR_Emit_Dome", 2.4, (lx, 0, t + 4.8), I.M("IR_Emit_Dark", "#1B1F3A", roughness=0.12, coat=0.9),
             scale=(1, 1, 0.55), segments=18, rings=10)
    K.cyl("IR_Emit_Rim", 2.65, 0.5, (lx, 0, t + 1.4 + 0.25),
          I.M("IR_Emit_Dark", "#1B1F3A", roughness=0.12, coat=0.9), verts=20, bevel=0.1)
    # axial resistor
    K.box("Res_Body", (3.2, 1.4, 1.0), (0.0, -3.2, t + 0.55),
          I.M("Res_Tan", "#C9B37E", roughness=0.5), bevel=0.15)
    for sx in (-1, 1):
        K.box(f"Res_Lead_{sx}", (1.4, 0.3, 0.3), (sx * 2.2, -3.2, t + 0.3),
              I.metal("LED_Leg"), bevel=0.0)
    xs = [w * 0.20 - 2.54, w * 0.20, w * 0.20 + 2.54]
    hy = d / 2 - 1.8
    I.header("Header", xs, hy, t, pin_h=max(4.0, h - t - 2.0))
    for i, pid in enumerate(["SIG", "VCC", "GND"]):
        I.label(pid, 0.68, xs[i], hy - 2.1, t + 0.08, name=f"PinLabel_{i}")
    I.label("KY-005 IR", 0.95, 0.5, -5.2, t + 0.08, name="Text_KY005", bold=True)
    I.led_node("ANIM_LED_Red", 9.5, -4.4, t, "Red", "#EF4444", r=0.5, h=0.5)
    K.box("ANIM_Sense", (w * 0.4, 0.5, 0.2), (0, -d / 2 + 1.6, t + 0.1),
          I.M("ANIM_Sense_Mat", "#A78BFA", roughness=0.45), bevel=0.1)


def _fix_nrf24(cfg):
    """SMA antenna connector, readable chip/marking, LED clear of corner hole."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["NRF24_Mark", "Ant_", "Text_nRF24L01", "ANIM_LED_Green"])
    I.label("NRF24L01+", 0.68, 0, 0.5, t + 1.24, "#C9CCD0", name="NRF24_Mark", bold=True)
    I.label("nRF24L01+ PA+LNA", 0.9, 0, -4.3, t + 0.08, "#F5F5F0", name="Text_nRF24L01", bold=True)
    # PA+LNA chip
    I.chip("PA_LNA", 4.0, 4.0, 1.0, 7.5, 0.5, t, label_text="PA+LNA", pins=12)
    # SMA edge connector at +X
    sx = w / 2 - 4.5
    gold = I.gold("SMA_Gold")
    K.cyl("SMA_Nut", 3.7, 1.2, (sx, 0.5, t + 0.6), gold, verts=6, bevel=0.15)
    K.cyl("SMA_Barrel", 3.0, 7.2, (sx, 0.5, t + 1.2 + 3.6), gold, verts=20, bevel=0.25)
    K.cyl("SMA_Diel", 1.9, 0.4, (sx, 0.5, t + 8.35), I.white("SMA_Diel"), verts=16, bevel=0.05)
    K.cyl("SMA_Pin", 0.5, 0.8, (sx, 0.5, t + 8.5), gold, verts=10, bevel=0.05)
    I.led_node("ANIM_LED_Green", 13.0, 5.3, t, "Green", "#22C55E", r=0.55, h=0.55)


def _fix_esp12f(cfg):
    """Bare ESP-12F SMD module: shield can, meander PCB antenna, castellations."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    K.box("PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat("#1553A0"), bevel=0.3)
    # metal shield can
    sw, sd = 15.0, 10.6
    cy = 1.4
    K.box("ESP_Shield", (sw, sd, 2.8), (0, cy, t + 1.4), I.metal("ESP_Shield"), bevel=0.4)
    I.label("ESP-12F", 1.35, 0, cy + 1.2, t + 2.84, "#20242A", name="Text_ESP-12F", bold=True)
    I.label("AI-THINKER", 0.72, 0, cy - 1.2, t + 2.84, "#20242A", name="Text_AITHINKER")
    # meander PCB antenna (bottom)
    ant = I.gold("Antenna")
    for k in range(4):
        K.box(f"Ant_{k}", (10.4, 0.4, 0.1), (0, -8.0 + k * 1.05, t + 0.07), ant, bevel=0.0)
    for k, x in enumerate((5.0, -5.0, 5.0)):
        K.box(f"Ant_Link_{k}", (0.4, 1.05, 0.1), (x, -7.48 + k * 1.05, t + 0.07), ant, bevel=0.0)
    # castellated pads: 8 each side + 6 top
    for i in range(8):
        py = -3.0 + i * 1.285
        for sx in (-1, 1):
            K.box(f"Pad_S_{sx}_{i}", (2.4, 1.0, 0.3), (sx * (w / 2 - 1.7), py, t + 0.15),
                  I.gold("ESP_Pad"), bevel=0.05)
    for i in range(6):
        px = -5.0 + i * 2.0
        K.box(f"Pad_T_{i}", (1.3, 2.0, 0.3), (px, d / 2 - 1.2, t + 0.15),
              I.gold("ESP_Pad"), bevel=0.05)
    I.led_node("ANIM_LED_Blue", -10.0, -5.2, t, "Blue", "#3B82F6", r=0.5, h=0.5)


def _fix_pill(cfg):
    """Dark micro-USB opening on the connector front face."""
    w, d, h = cfg["bbox"]
    t = 1.6
    usb = _find("Pill_USB")
    if usb is not None:
        x_left = usb.location.x / K.MM - (w * 0.13) / 2
        K.box("USB_Opening", (0.16, d * 0.26, 2.2), (x_left - 0.06, 0, t + 2.3),
              I.dark("USB_Opening"), bevel=0.05)


def _fix_pro_mini(cfg):
    """Arduino Pro Mini: 12-pin side headers, 6-pin FTDI end header, no USB."""
    w, d, h = cfg["bbox"]
    t = 1.6
    for o in _model_objs():
        bpy.data.objects.remove(o, do_unlink=True)
    K.box("PCB", (w, d, t), (0, 0, t / 2), I.pcb_mat("#116b73"), bevel=0.35)
    I.silk_border(w, d, t)
    # ATmega328P TQFP-32
    I.chip("ATmega328P", 7.0, 7.0, 1.4, 0, 0, t, pins=32)
    I.label("ATMEGA328P", 0.82, 0, 0, t + 1.44, "#C9CCD0", name="ATmega_Mark", bold=True)
    K.box("Crystal", (4.0, 2.0, 1.4), (-8.5, 2.5, t + 0.7), I.metal("Crystal"), bevel=0.35)
    I.button_node("ANIM_Button_RESET", -11.5, -3.5, t, r=1.3, h=1.0)
    # 12-pin side headers
    xs = I.header_xs(12, w, margin=4.0, spacing=2.4)
    for side in (-1, 1):
        I.header(f"Header_{side}", xs, side * (d / 2 - 1.6), t, pin_h=5.5)
    # 6-pin FTDI header on right end
    fxs = w / 2 - 1.55
    for i in range(6):
        py = -6.35 + i * 2.54
        K.box(f"FTDI_Base_{i}", (2.3, 2.3, 2.2), (fxs, py, t + 1.1),
              I.black("FTDI_Base"), bevel=0.12)
        K.cyl(f"FTDI_Pin_{i}", 0.30, 5.5, (fxs, py, t + 2.2 + 2.75),
              I.metal("FTDI_Pin"), verts=8, bevel=0.03)
    I.label("PRO MINI", 1.2, 0, -5.0, t + 0.08, "#F5F5F0", name="Text_PROMINI", bold=True)
    I.led_node("ANIM_LED_Green", 10.5, -4.3, t, "Green", "#22C55E", r=0.5, h=0.5)
    I.led_node("ANIM_LED_Red", 8.5, -4.3, t, "Red", "#EF4444", r=0.5, h=0.5)


def _fix_pico_w(cfg):
    """Low-poly 2x20 headers + short marking so the GLB fits the 900 KB budget."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["Header_-1_", "Header_1_", "Text_Raspberry"])
    xs = I.header_xs(20, w, margin=3.5, spacing=2.2)
    y = d / 2 - 1.4
    pin_h = max(4.5, h - t - 2.0)
    pm = I.metal()
    plastic = I.black()
    for side in (-1, 1):
        for i, x in enumerate(xs):
            K.box(f"Header_{side}_Base_{i}", (2.2, 2.2, 1.8), (x, side * y, t + 0.9), plastic, bevel=0.12)
            K.cyl(f"Header_{side}_Pin_{i}", 0.30, pin_h, (x, side * y, t + 1.8 + pin_h / 2), pm, verts=6, bevel=0.0)
    is_w = cfg["id"].endswith("-w")
    mark = "Pico W" if is_w else "Pico 2"
    K.text("Mark_PiPicoW", mark, 2.0, (12.5, 0.0, t + 0.08),
           I.M("Ink_#F5F5F0", "#F5F5F0", roughness=0.6), extrude=0.04, bold=True)
    if not is_w:
        # Pico 2 uses the RP2350, not RP2040
        _delete_prefixes(["RP2040", "RP2040_Mark"])
        I.chip("RP2350", 5.2, 5.2, 1.3, 1.0, 0.5, t, pins=56)
        I.label("RP2350", 0.95, 1.0, 0.5, t + 1.34, "#C9CCD0",
                name="RP2350_Mark", bold=True)
    # Move BOOTSEL clear of the RP2040 chip (between flash/crystal and chip)
    base = _find("ANIM_Button_BOOTSEL_Base")
    if base is not None:
        base.name = "Button_BOOTSEL_Base"
    for o in _model_objs():
        if o.name == "ANIM_Button_BOOTSEL" or o.name == "Button_BOOTSEL_Base":
            o.location.x += -6.0 * K.MM
            o.location.y += -1.6 * K.MM
    # Dark opening on the micro-USB shell (-X face)
    usb = _find("USB_Micro")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.13) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.26, 2.2), (ux, 0, t + 2.3),
              I.dark("USB_Opening"), bevel=0.05)


FIXERS = {
    "ht16k33-14seg": _fix_alpha_display,
    "ws2812-matrix-8x8": _fix_ws2812_matrix,
    "led-bar-graph-10": _fix_led_bar_graph,
    "hub75-64x32": _fix_hub75,
    "nextion-28": _fix_nextion,
    "ssd1351-15-color-oled": _fix_oled_ssd1351,
    "ws2811-strip-12v": _fix_ws2811_strip,
    "hc-06-bluetooth": _fix_hc06,
    "hm-10-ble": _fix_hm10,
    "rfm95w-lora": lambda cfg: _fix_lora(cfg, "RFM95W", "SX1276 868/915MHz"),
    "rfm69hcw": lambda cfg: _fix_lora(cfg, "RFM69HCW", "SX1231 433/915MHz"),
    "lora-e5-module": lambda cfg: _fix_lora(cfg, "LoRa-E5", "STM32WLE5JC 868MHz"),
    "sim7600-4g": lambda cfg: _fix_sim_module(cfg, "SIM7600G-H", "4G LTE Cat-4"),
    "a7670-4g": lambda cfg: _fix_sim_module(cfg, "A7670E", "4G LTE Cat-1"),
    "sim7080-catm1": lambda cfg: _fix_sim_module(cfg, "SIM7080G", "Cat-M1 / NB2"),
    "w5500-ethernet": lambda cfg: _fix_ethernet(
        cfg, "W5500", ["3V3", "GND", "MISO", "MOSI", "SCK", "CS", "RST", "INT"]),
    "enc28j60-ethernet": lambda cfg: _fix_ethernet(
        cfg, "ENC28J60", ["VCC", "GND", "SO", "SI", "SCK", "CS", "RST", "INT"]),
    "cc2530-zigbee": lambda cfg: _fix_xbee(
        cfg, "CC2530", "Zigbee 2.4GHz", ["VCC", "GND", "TXD", "RXD"]),
    "xbee-s2c": lambda cfg: _fix_xbee(
        cfg, "XBee S2C", "Zigbee 2.4GHz", ["3V3", "GND", "DOUT", "DIN"]),
    "rf-433mhz-pair": _fix_rf433_pair,
    "max485-rs485": _fix_max485,
    "max3232-rs232": _fix_max3232,
    "mcp2515-can": _fix_mcp2515,
    "neo-m8n-gps": lambda cfg: _fix_gps(cfg, "NEO-M8N", 1.05),
    "atgm336h-gps": lambda cfg: _fix_gps(cfg, "ATGM336H", 0.80),
    "ir-receiver-hx1838": _fix_ir_receiver,
    "ir-emitter-ky005": _fix_ir_emitter,
    "nrf24l01-pa-lna": _fix_nrf24,
    "esp-12f-module": _fix_esp12f,
    "stm32-blue-pill": _fix_pill,
    "stm32-black-pill": _fix_pill,
    "arduino-pro-mini": _fix_pro_mini,
}


def _fix_leonardo(cfg):
    """Arduino Leonardo: ATmega32U4 board (not UNO R4 WiFi) — drop ESP32/LED matrix."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["Text_UNO", "ESP32_Shield", "ESP32_Shield", "Text_ESP32-S3",
                      "RA4M1", "LEDMatrix_Back", "ANIM_Screen"])
    # ATmega32U4 TQFP-44 main MCU
    I.chip("ATmega32U4", 9.5, 9.5, 1.3, 2.0, -2.0, t, pins=44)
    I.label("ATMEGA32U4", 0.80, 2.0, -2.0, t + 1.34, "#C9CCD0",
            name="ATmega_Mark", bold=True)
    # 16 MHz crystal
    K.box("Crystal", (5.0, 2.2, 1.8), (12.0, 6.0, t + 0.9), I.metal("Crystal"), bevel=0.4)
    # 2x3 ICSP header on the right side
    for r in range(2):
        for c in range(3):
            x = w * 0.28 - 2.54 + c * 2.54
            y = -5.0 - r * 2.54
            K.box(f"ICSP_Base_{r}_{c}", (2.2, 2.2, 2.0), (x, y, t + 1.0),
                  I.black(), bevel=0.15)
            K.cyl(f"ICSP_Pin_{r}_{c}", 0.32, 5.5, (x, y, t + 2.0 + 2.75),
                  I.metal(), verts=6, bevel=0.0)
    # Proper board marking
    I.label("ARDUINO LEONARDO", 1.9, 4.0, d * 0.24, t + 0.08, "#F5F5F0",
            name="Text_LEONARDO", bold=True)
    # Dark opening on the USB-B shell (-X face)
    usb = _find("USB_C")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.14) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.15, 3.0), (ux, d * 0.12, t + 3.0),
              I.dark("USB_Opening"), bevel=0.05)


def _fix_nano33_iot(cfg):
    """Arduino Nano 33 IoT: SAMD21 + NINA-W10 shield, micro-USB, correct marking."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["ATmega328P", "ATmega_Mark", "Text_NANO", "USB_Mini"])
    # SAMD21G18 ARM Cortex-M0+ MCU
    I.chip("SAMD21", 6.8, 6.8, 1.3, -4.0, 0.6, t, pins=48)
    I.label("SAMD21", 0.95, -4.0, 0.6, t + 1.34, "#C9CCD0", name="SAMD_Mark", bold=True)
    # u-blox NINA-W102 Wi-Fi/BT module (metal shield) on right side
    sx, sy = w * 0.22, 0.4
    K.box("NINA_Shield", (11.0, 8.4, 2.6), (sx, sy, t + 1.3), I.metal("NINA_Shield"), bevel=0.35)
    I.label("NINA-W102", 0.95, sx, sy + 1.3, t + 2.64, "#20242A", name="Text_NINA", bold=True)
    I.label("u-blox", 0.75, sx, sy - 1.2, t + 2.64, "#20242A", name="Text_ublox")
    # micro-USB connector at -X
    K.box("USB_Micro", (4.8, d * 0.38, 2.8), (-w / 2 + 1.8, 0, t + 1.4), I.metal("USB_Micro"), bevel=0.35)
    K.box("USB_Opening", (0.16, d * 0.27, 1.5), (-w / 2 - 0.62, 0, t + 1.4),
          I.dark("USB_Opening"), bevel=0.05)
    # Board marking
    I.label("NANO 33 IoT", 1.5, -2.0, -4.9, t + 0.08, "#F5F5F0",
            name="Text_NANO33", bold=True)
    # Move status LED clear of the NINA shield and the board marking
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = w * 0.36 * K.MM
        led.location.y = -4.7 * K.MM


def _fix_microbit(cfg):
    """Move the micro:bit wordmark clear of the 5x5 LED matrix."""
    w, d, h = cfg["bbox"]
    lbl = _find("Text_micro:bit")
    if lbl is not None:
        lbl.location.y = -7.6 * K.MM
        lbl.location.z = 1.68 * K.MM


def _fix_teensy41(cfg):
    """Teensy 4.1: add board wordmark + micro-USB opening."""
    w, d, h = cfg["bbox"]
    t = 1.6
    I.label("TEENSY 4.1", 1.5, 7.0, -4.6, t + 0.08, "#F5F5F0",
            name="Text_TEENSY", bold=True)
    usb = _find("TNS_USB")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.08) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.24, 2.0), (ux, 0, t + 2.1),
              I.dark("USB_Opening"), bevel=0.05)


def _fix_wemos_d1_mini(cfg):
    """Wemos D1 Mini: 8-pin side headers, ESP-12F shield marking, WEMOS wordmark."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["Header_-1_", "Header_1_", "Text_ESP8266", "Text_NodeMCU"])
    # 2x8 headers (D1 Mini footprint), low-poly pins
    xs = I.header_xs(8, w, margin=6.0, spacing=2.54)
    y = d / 2 - 1.5
    pin_h = max(4.5, h - t - 2.0)
    pm = I.metal()
    plastic = I.black()
    for side in (-1, 1):
        for i, x in enumerate(xs):
            K.box(f"Header_{side}_Base_{i}", (2.2, 2.2, 1.8),
                  (x, side * y, t + 0.9), plastic, bevel=0.12)
            K.cyl(f"Header_{side}_Pin_{i}", 0.30, pin_h,
                  (x, side * y, t + 1.8 + pin_h / 2), pm, verts=6, bevel=0.0)
    # Shield marking + board wordmark
    I.label("ESP-12F", 1.25, w * 0.08, 0.6, t + 3.04, "#20242A",
            name="Text_ESP12F", bold=True)
    I.label("WEMOS D1 mini", 0.90, 0, -9.2, t + 0.08, "#F5F5F0",
            name="Text_WEMOS", bold=True)
    # LED clear of shield
    led = _find("ANIM_LED_Blue")
    if led is not None:
        led.location.x = -10.1 * K.MM
        led.location.y = 7.8 * K.MM
    # micro-USB opening
    usb = _find("USB_Micro")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.13) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.28, 2.2), (ux, 0, t + 2.5),
              I.dark("USB_Opening"), bevel=0.05)


def _fix_supermini(cfg):
    """ESP32-C3/C6 Super Mini + XIAO: shield marking, cleaner meander antenna, USB opening."""
    w, d, h = cfg["bbox"]
    t = 1.2
    _delete_prefixes(["SM_Ant_"])
    mark = cfg.get("marking", "ESP32-C3")
    # Shield marking
    I.label(mark, 1.0 if len(mark) > 8 else 1.15, w * 0.12, 0.0, t + 3.04,
            "#20242A", name="Text_SUPERMINI", bold=True)
    # Clean meander PCB antenna at +X end
    ant = I.gold("SM_Ant")
    x0 = w / 2 - 5.0
    x3 = w / 2 - 1.4
    step = (x3 - x0) / 3.0
    half = d * 0.28
    for i in range(4):
        K.box(f"SM_Ant_Bar_{i}", (0.4, half * 2, 0.12),
              (x0 + i * step, 0, t + 0.06), ant, bevel=0.0)
    for i in range(3):
        yy = -half if i % 2 == 0 else half
        K.box(f"SM_Ant_Link_{i}", (step + 0.4, 0.4, 0.12),
              (x0 + (i + 0.5) * step, yy, t + 0.06), ant, bevel=0.0)
    # Feed trace from shield to antenna
    K.box("SM_Ant_Feed", (x0 - (w * 0.12 + w * 0.17) + 0.4, 0.4, 0.12),
          ((x0 + w * 0.12 + w * 0.17) / 2, 0, t + 0.06), ant, bevel=0.0)
    # USB-C opening on -X face
    usb = _find("SM_USB")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.22) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.22, 1.8), (ux, 0, t + 2.0),
              I.dark("USB_Opening"), bevel=0.05)


def _move_prefixes(prefixes, dx=0.0, dy=0.0, dz=0.0):
    for o in _model_objs():
        if any(o.name == p or o.name.startswith(p) for p in prefixes):
            o.location.x += dx * K.MM
            o.location.y += dy * K.MM
            o.location.z += dz * K.MM


def _recolor_pcb(color):
    m = bpy.data.materials.get("PCB_Main")
    if m is None or not m.use_nodes:
        return
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = K.hex_to_linear(color)
    m.diffuse_color = K.hex_to_linear(color)


def _fix_xiao_rp2040(cfg):
    """Seeed XIAO RP2040: blue 2x7-pin tiny board, bare RP2040 (no RF shield/antenna)."""
    w, d, h = cfg["bbox"]
    t = 1.2
    _delete_prefixes(["SM_Ant_", "SM_Shield", "Text_SUPERMINI", "Header_-1_", "Header_1_"])
    _recolor_pcb(cfg.get("color", "#1553A0"))
    # 2x7 castellated headers, low-poly pins
    xs = I.header_xs(7, w, margin=2.2, spacing=2.54)
    y = d / 2 - 1.3
    pin_h = max(4.0, h - t - 2.0)
    pm = I.metal()
    plastic = I.black()
    for side in (-1, 1):
        for i, x in enumerate(xs):
            K.box(f"Header_{side}_Base_{i}", (2.0, 2.0, 1.6),
                  (x, side * y, t + 0.8), plastic, bevel=0.12)
            K.cyl(f"Header_{side}_Pin_{i}", 0.28, pin_h,
                  (x, side * y, t + 1.6 + pin_h / 2), pm, verts=6, bevel=0.0)
    # Smaller corner holes tucked clear of the header bases
    _delete_prefixes(["PCB_Hole_", "PCB_Ring_"])
    for sx in (-1, 1):
        for sy in (-1, 1):
            hx, hy = sx * (w / 2 - 0.85), sy * (d / 2 - 0.85)
            K.cyl(f"PCB_Hole_{sx}_{sy}", 0.5, 0.06, (hx, hy, t + 0.02),
                  I.dark("Hole_Dark"), verts=14, bevel=0.0)
            K.ring(f"PCB_Ring_{sx}_{sy}", 0.85, 0.5, 0.10, (hx, hy, t + 0.04),
                   I.gold("Hole_Gold"), verts=16)
    # Bare RP2040 QFN + QSPI flash + crystal
    I.chip("RP2040", 5.4, 5.4, 1.0, 1.4, 0.2, t, pins=32)
    I.label("RP2040", 0.80, 1.4, 0.2, t + 1.04, "#C9CCD0", name="Text_RP2040", bold=True)
    I.chip("Flash", 3.0, 2.4, 0.8, 5.7, 2.6, t, pins=0)
    K.box("Crystal", (2.4, 1.6, 0.8), (-3.4, 2.8, t + 0.4), I.metal("Crystal"), bevel=0.2)
    # Buttons clear of headers
    _move_prefixes(["ANIM_Button_BOOT", "ANIM_Button_RST"], dy=1.0)
    # LED clear of header
    led = _find("ANIM_LED_Blue")
    if led is not None:
        led.location.x = 0.0
        led.location.y = 4.9 * K.MM
    # Board wordmark
    I.label("XIAO RP2040", 0.78, 2.0, -4.9, t + 0.08, "#F5F5F0",
            name="Text_XIAO", bold=True)
    # USB-C opening
    usb = _find("SM_USB")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.22) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.24, 1.8), (ux, 0, t + 2.0),
              I.dark("USB_Opening"), bevel=0.05)


def _fix_pi_zero_2w(cfg):
    """Pi Zero 2 W: WiFi shield clear of GPIO holes, microSD holder, port openings, wordmark."""
    w, d, h = cfg["bbox"]
    t = 1.4
    _delete_prefixes(["Text_Raspberry", "Z2W_USBPower"])
    # WiFi shield clear of the 40-pin GPIO holes
    wifi = _find("Z2W_Wifi")
    if wifi is not None:
        wifi.location.x = w * 0.18 * K.MM
        wifi.location.y = 7.0 * K.MM
    # microSD card holder on the left short edge (replaces mislabeled USB power box)
    K.box("Z2W_SD", (4.4, 11.6, 2.4), (-w / 2 + 2.2, -1.0, t + 1.2),
          I.steel("Z2W_SD"), bevel=0.3)
    K.box("Z2W_SD_Slot", (0.16, 9.8, 1.0), (-w / 2 + 0.02, -1.0, t + 1.2),
          I.dark("SD_Slot_Dark"), bevel=0.05)
    # Dark port openings on the right short edge (micro-USB + mini-HDMI)
    usb = _find("Z2W_USB")
    if usb is not None:
        ux = usb.location.x / K.MM + (w * 0.13) / 2 + 0.02
        K.box("USB_Opening", (0.16, 4.0, 1.8), (ux, d * 0.3, t + 1.7),
              I.dark("USB_Opening"), bevel=0.05)
    hdmi = _find("Z2W_HDMI")
    if hdmi is not None:
        hx = hdmi.location.x / K.MM + (w * 0.1) / 2 + 0.02
        K.box("HDMI_Opening", (0.16, 5.5, 2.2), (hx, -d * 0.18, t + 1.8),
              I.dark("HDMI_Opening"), bevel=0.05)
    # Wordmark in the clear left-middle area
    I.label("Raspberry Pi Zero 2 W", 1.0, -15.0, 1.8, t + 0.08, "#F5F5F0",
            name="Text_PI_ZERO2W", bold=True)


def _fix_jetson_nano(cfg):
    """Jetson Nano: real fan (ring + hub + blades), pull HDMI onto board."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["AI_Fan", "AI_FanBlade_"])
    cx, cy = w * 0.1, -d * 0.05
    # Fan housing sits on the heatsink fins
    K.ring("AI_Fan_Ring", 9.2, 7.7, 4.5, (cx, cy, h - 2.25),
           I.M("AI_Fan", "#20242A", roughness=0.6), verts=28)
    K.cyl("AI_Fan_Hub", 2.5, 1.4, (cx, cy, h - 1.5),
          I.M("AI_FanHub", "#2A3038", roughness=0.5), verts=20, bevel=0.2)
    blade_m = I.M("AI_Blade", "#3A4048", roughness=0.5)
    for k in range(7):
        ang = k * 2 * math.pi / 7
        K.box(f"AI_FanBlade_{k}", (5.0, 2.0, 0.35),
              (cx + math.cos(ang) * 4.9, cy + math.sin(ang) * 4.9, h - 0.75),
              blade_m, rot=(0, 0, math.degrees(ang) + 25), bevel=0.15)
    # HDMI was overhanging the board by 3.3 mm (bbox drift)
    hdmi = _find("AI_HDMI")
    if hdmi is not None:
        hdmi.location.y += 3.0 * K.MM


def _fix_feather_esp32(cfg):
    """Adafruit Feather ESP32: clear header overlaps, reposition parts/wordmark."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["Text_Feather"])
    # LiPo connector to left edge below USB, clear of top header
    lipo = _find("FT_LiPo")
    if lipo is not None:
        lipo.location.x = (-w / 2 + 3.4) * K.MM
        lipo.location.y = -4.8 * K.MM
    # Reset button clear of bottom header
    for o in _model_objs():
        if o.name.startswith("ANIM_Button_RST"):
            o.location.x += 1.4 * K.MM
            o.location.y += 2.6 * K.MM
    # User switch clear of bottom header
    sw = _find("FT_UserSw")
    if sw is not None:
        sw.location.x = 17.0 * K.MM
        sw.location.y = -6.3 * K.MM
    # LEDs clear of top header
    for nm in ("ANIM_LED_Blue", "ANIM_LED_Red"):
        led = _find(nm)
        if led is not None:
            led.location.y = 6.8 * K.MM
    # Shield marking + relocated wordmark
    I.label("ESP32-WROOM", 0.85, w * 0.16, 0.0, t + 3.04, "#20242A",
            name="Text_WROOM", bold=True)
    I.label("Feather ESP32", 1.4, -7.5, 3.0, t + 0.08, "#F5F5F0",
            name="Text_FEATHER", bold=True)
    # USB opening
    usb = _find("FT_USB")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.13) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.2, 2.2), (ux, d * 0.1, t + 2.2),
              I.dark("USB_Opening"), bevel=0.05)


def _fix_m5stack_core2(cfg):
    """M5Stack Core2: full-height body with visible front screen/bezel + logo."""
    w, d, h = cfg["bbox"]
    _delete_prefixes(["M5_Body", "M5_Bezel", "ANIM_Screen", "Text_M5Stack", "M5_SideBtn"])
    body_m = I.M("M5_Black", "#17181C", roughness=0.6)
    K.box("M5_Body", (w, d, h), (0, 0, h / 2), body_m, bevel=2.0)
    # Front touchscreen bezel + glass on top face
    K.box("M5_Bezel", (w * 0.90, d * 0.80, 0.8), (0, d * 0.07, h + 0.2),
          I.dark("M5_Bezel"), bevel=0.8)
    I.screen_plane("ANIM_Screen", w * 0.80, d * 0.68, 0, d * 0.07, h + 0.62,
                   color="#0E1A2A")
    # Side buttons, modest protrusion
    btn_m = I.M("M5_Btn", "#C03028", roughness=0.5)
    for sx in (-1, 1):
        K.cyl(f"M5_SideBtn_{sx}", 1.4, 1.4, (sx * (w / 2 + 0.3), d * 0.22, h * 0.42),
              btn_m, rot=(0, 90, 0), verts=16, bevel=0.2)
    # Lower front wordmark
    I.label("M5Stack", 1.6, 0, -d * 0.385, h + 0.08, "#B8BCC2",
            name="Text_M5Stack", bold=True)


def _fix_digispark(cfg):
    """Digispark: visible 6-pin header, clean USB-A plug face, no floating pad."""
    w, d, h = cfg["bbox"]
    t = 1.4
    _delete_prefixes(["DGS_Pin_", "DGS_Pad1"])
    # 1x6 I/O header on the right side, clear of corner holes
    hx = 10.2
    ys = [-5.5 + i * 2.2 for i in range(6)]
    pin_h = max(3.2, h - t - 1.8)
    for i, y in enumerate(ys):
        K.box(f"DGS_Hdr_Base_{i}", (1.9, 1.9, 1.6), (hx, y, t + 0.8),
              I.black(), bevel=0.12)
        K.cyl(f"DGS_Hdr_Pin_{i}", 0.28, pin_h, (hx, y, t + 1.6 + pin_h / 2),
              I.metal(), verts=6, bevel=0.0)
    # USB-A plug opening on -X face
    usb = _find("DGS_USBA")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.3) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.35, 2.2), (ux, 0, t + 2.1),
              I.dark("USB_Opening"), bevel=0.05)
        # 4 gold contacts just inside the plug mouth
        for k in range(4):
            K.box(f"USB_Contact_{k}", (0.4, 0.8, 0.12),
                  (ux - 0.12, -2.0 + k * 1.35, t + 2.6),
                  I.gold("USB_Contact"), bevel=0.0)


def _fix_nucleo(cfg):
    """Nucleo-64: ST-LINK/USB clear of top header, jumper block not intersecting ST-LINK."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["NUC_Programmer"])
    # Pull ST-LINK + USB 1.5 mm left so the top header base clears the ST-LINK box
    for nm in ("NUC_STLink", "NUC_USB"):
        o = _find(nm)
        if o is not None:
            o.location.x += -1.5 * K.MM
    # Proper white ST-LINK jumper block (CN2) below the ST-LINK, clear of headers
    K.box("NUC_Jumper", (8.5, 4.2, 1.6), (-24.5, 10.5, t + 0.8),
          I.white("NUC_Jumper"), bevel=0.2)
    for i, x in enumerate((-26.4, -22.6)):
        K.box(f"NUC_JumperCap_{i}", (1.6, 2.2, 1.4), (x, 10.5, t + 1.6 + 0.7),
              I.black(), bevel=0.15)
    # USB opening on -X face
    usb = _find("NUC_USB")
    if usb is not None:
        ux = usb.location.x / K.MM - (w * 0.1) / 2 - 0.02
        K.box("USB_Opening", (0.16, d * 0.14, 2.4), (ux, d * 0.36, t + 3.2),
              I.dark("USB_Opening"), bevel=0.05)


def _fix_18650_cell(cfg):
    """Bare 18650: correct 18 mm-diameter can, visible wrapper marking, subtle sense strip."""
    w, d, h = cfg["bbox"]
    _delete_prefixes(["Cell_Body", "Cell_Plus", "Cell_Minus", "Text_18650", "ANIM_Sense"])
    r = min(d, h) / 2
    length = w - 1.6
    wrap = I.M("Cell_Wrap", cfg.get("color", "#1A4B8C"), roughness=0.55)
    K.cyl("Cell_Body", r, length, (0, 0, r), wrap, rot=(0, 90, 0), verts=36, bevel=0.35)
    # Positive button terminal at -X
    K.cyl("Cell_Plus", r * 0.36, 1.4, (-length / 2 - 0.5, 0, r),
          I.metal("Cell_Plus"), rot=(0, 90, 0), verts=18, bevel=0.08)
    # Negative end plate/rim at +X
    K.cyl("Cell_Minus", r * 0.88, 0.5, (length / 2 + 0.1, 0, r),
          I.metal("Cell_Minus"), rot=(0, 90, 0), verts=28, bevel=0.08)
    K.cyl("Cell_MinusCore", r * 0.50, 0.3, (length / 2 + 0.32, 0, r),
          I.dark("Cell_MinusCore"), rot=(0, 90, 0), verts=24, bevel=0.05)
    # Wrapper marking on top of the can + polarity sign
    I.label("18650 3.7V", 1.9, -2.0, 0.0, r * 2 + 0.06, "#F0F0EA",
            name="Text_18650", bold=True)
    I.label("+", 2.4, -length / 2 + 3.2, 0.0, r * 2 + 0.06, "#F0F0EA",
            name="Text_CellPlus", bold=True)
    # Subtle sense strip near the negative end
    K.box("ANIM_Sense", (7.0, 1.2, 0.14), (length / 2 - 5.5, 0.0, r * 2 + 0.04),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.05)


def _fix_18650_holder(cfg):
    """18650 spring-contact holder: open cradle with visible cell(s), springs, tabs, leads."""
    w, d, h = cfg["bbox"]
    n = int(cfg.get("cells", 1))
    _delete_prefixes(["BH_", "ANIM_Sense", "Text_18650", "Text_CellPlus"])
    body_len = w - 4.2
    width = 22.4
    base_h = 4.5
    r = 8.5
    cz = 9.5
    cell_len = 65.0
    black_m = I.M("BH_Black", "#14161C", roughness=0.65)
    wrap_m = I.M("Cell_Wrap", cfg.get("color", "#1A4B8C"), roughness=0.55)
    # Base tray + side rails
    K.box("BH_Tray", (body_len, width, base_h), (0, 0, base_h / 2), black_m, bevel=1.0)
    for sy in (-1, 1):
        K.box(f"BH_Rail_{sy}", (body_len - 6.0, 2.4, 11.5),
              (0, sy * 10.0, base_h + 5.75), black_m, bevel=0.6)
    # End walls (+ centre divider for 2-cell)
    for sx in (-1, 1):
        K.box(f"BH_End_{sx}", (3.0, width, 11.5),
              (sx * (body_len / 2 - 1.5), 0, base_h + 5.75), black_m, bevel=0.5)
    if n > 1:
        K.box("BH_Divider", (2.4, width, 10.5), (0, 0, base_h + 5.25),
              black_m, bevel=0.5)
    centers = [0.0] if n == 1 else [-body_len / 4, body_len / 4]
    for k, cx in enumerate(centers):
        K.cyl(f"BH_Cell_{k}", r, cell_len, (cx, 0, cz), wrap_m,
              rot=(0, 90, 0), verts=32, bevel=0.3)
        top_z = cz + r + 0.06
        I.label("18650 3.7V", 1.7, cx - 1.5, 0.0, top_z, "#F0F0EA",
                name=f"Text_18650_{k}", bold=True)
        I.label("+", 2.0, cx - cell_len / 2 + 4.0, 0.0, top_z, "#F0F0EA",
                name=f"Text_CellPlus_{k}", bold=True)
        # Spring contact on -X side of cell, metal tab on +X side
        K.ring(f"BH_Spring_{k}", 4.2, 2.7, 2.5, (cx - cell_len / 2 - 1.7, 0, cz),
               I.metal("BH_Spring"), rot=(0, 90, 0), verts=18)
        K.box(f"BH_Tab_{k}", (1.2, 8.0, 6.0), (cx + cell_len / 2 + 0.7, 0, cz),
              I.metal("BH_Tab"), bevel=0.2)
    # Red/black leads exiting the left end
    for k, col in enumerate(("#D22B2B", "#1A1A1A")):
        x0 = -body_len / 2 + 0.4
        yy = -3.0 - k * 3.0
        I.wire(f"BH_Lead_{k}",
               [(x0, yy, 5.5), (-body_len / 2 - 2.0, yy - 1.2, 5.8),
                (-body_len / 2 - 4.2, yy - 2.0, 6.0)],
               radius=0.8, color=col)
    # Subtle sense strip near the negative end of the last cell
    K.box("ANIM_Sense", (6.0, 1.2, 0.14),
          (centers[-1] + 24.0, 0.0, cz + r + 0.04),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.05)


def _fix_cr2032_holder(cfg):
    """CR2032 holder: round plastic base, recessed coin cell with marking, clip, tabs."""
    w, d, h = cfg["bbox"]
    _delete_prefixes(["CR_", "Text_CR2032", "ANIM_Sense"])
    base_r = w / 2 - 0.5
    K.cyl("CR_Base", base_r, 4.0, (0, 0, 2.0), I.black("CR_Base"), verts=36, bevel=0.5)
    K.ring("CR_Wall", 11.9, 10.05, 4.4, (0, 0, 6.2), I.dark("CR_Wall"), verts=36, bevel=0.25)
    # Recessed CR2032 coin cell
    K.cyl("CR_Cell", 10.0, 3.2, (0, 0, 5.6), I.metal("CR_Cell"), verts=36, bevel=0.15)
    I.label("CR2032", 1.35, 0.0, 0.6, 7.24, "#1A1A1A", name="Text_CR2032", bold=True)
    I.label("+", 2.2, -6.0, 0.6, 7.24, "#1A1A1A", name="Text_CRPlus", bold=True)
    # Top contact clip over the cell edge
    K.box("CR_Clip", (7.0, 2.0, 0.45), (0, -9.0, 8.45), I.metal("CR_Clip"), bevel=0.15)
    # Solder tabs on front/back edges
    for sx, sy in ((-1, -1), (1, 1)):
        K.box(f"CR_Tab_{sx}", (2.6, 2.4, 1.6),
              (sx * 4.5, sy * 11.9, 1.0),
              I.metal("CR_Tab"), bevel=0.15)
    # Subtle sense strip on the wall top
    K.box("ANIM_Sense", (6.0, 0.9, 0.12), (0.0, 10.4, 8.45),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.05)


def _fix_ip5306(cfg):
    """IP5306 power bank: USB-A at board edge, micro-USB metal shell, clear inductor/marking."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["PB_USBMicro", "ANIM_Sense", "Text_IP5306"])
    # Move USB-A output flush with the right board edge
    usba = _find("PB_USBA")
    if usba is not None:
        usba.location.x = (w / 2 - w * 0.1) * K.MM
        usba.location.y = 2.8 * K.MM
        K.box("USB_A_Opening", (0.16, d * 0.32, 2.8), (w / 2 + 0.02, 2.8, t + 3.5),
              I.dark("USB_A_Opening"), bevel=0.05)
    # Micro-USB input: metal shell at left edge with dark opening
    K.box("PB_MicroShell", (6.0, d * 0.28, 3.2), (-w / 2 + 3.0, -d * 0.1, t + 1.6),
          I.metal("PB_MicroShell"), bevel=0.3)
    K.box("Micro_Opening", (0.16, d * 0.19, 1.6), (-w / 2 - 0.02, -d * 0.1, t + 1.6),
          I.dark("Micro_Opening"), bevel=0.05)
    # Board wordmark in open left-bottom area
    I.label("IP5306 2A", 1.25, -18.5, -8.2, t + 0.08, "#F5F5F0",
            name="Text_IP5306", bold=True)
    # Subtle sense strip along bottom edge
    K.box("ANIM_Sense", (10.0, 0.8, 0.14), (0.0, -d / 2 + 1.5, t + 0.07),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.05)


def _fix_bms(cfg):
    """BMS protection board: correct 2S/3S marking, visible balance header, subtle sense."""
    w, d, h = cfg["bbox"]
    t = 1.6
    is_2s = cfg["id"].startswith("bms-2s")
    _delete_prefixes(["BMS_Bal_", "ANIM_Sense", "Text_BMS"])
    # Old flat balance pins sat below Z=0 and shifted the whole board up during
    # build(); restore the PCB to Z=0 so tweak geometry lines up with the board.
    pcb = _find("PCB")
    if pcb is not None:
        shift_mm = pcb.location.z / K.MM - t / 2.0
        if abs(shift_mm) > 1e-4:
            for o in _model_objs():
                o.location.z -= shift_mm * K.MM
    # Visible balance header along bottom-left edge
    n = 3 if is_2s else 4
    x0 = -w * 0.30
    y = -d / 2 + 2.4
    pin_h = max(3.0, h - t - 1.8)
    for k in range(n):
        x = x0 + k * 2.4
        K.box(f"BMS_Bal_Base_{k}", (2.0, 2.0, 1.6), (x, y, t + 0.8),
              I.black(), bevel=0.12)
        K.cyl(f"BMS_Bal_Pin_{k}", 0.28, pin_h, (x, y, t + 1.6 + pin_h / 2),
              I.gold("BMS_Pin"), verts=6, bevel=0.0)
    # Board marking
    mark = "BMS 2S 3A" if is_2s else "BMS 3S 10A"
    I.label(mark, 1.3, -w * 0.20, -d * 0.10, t + 0.08, "#F5F5F0",
            name="Text_BMS", bold=True)
    # LED clear of the corner mounting hole
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = w * 0.36 * K.MM
        led.location.y = (-d / 2 + 3.0) * K.MM
    # Subtle sense strip along top edge
    K.box("ANIM_Sense", (12.0, 0.8, 0.14), (0.0, d / 2 - 1.4, t + 0.07),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.05)


def _fix_xl4015(cfg):
    """XL4015 buck module: correct XL4015 regulator marking + board wordmark."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["LM2596", "Text_XL4015"])
    I.chip("XL4015", 6.0, 5.0, 1.6, w * 0.10, 2.0, t, label_text="XL4015", pins=5)
    I.label("XL4015 5A", 1.2, 0.0, -d / 2 + 4.0, t + 0.08, "#F5F5F0",
            name="Text_XL4015", bold=True)


def _fix_mp1584(cfg):
    """MP1584 mini buck: tidy layout clear of corner holes, marking visible, subtle sense."""
    w, d, h = cfg["bbox"]
    t = 1.2
    _delete_prefixes(["Mini_Inductor", "MiniPot", "Mini_IC", "Mini_In_", "Mini_Out_",
                      "ANIM_Sense", "ANIM_LED_Red", "Text_MP1584"])
    # Old pads dipped below Z=0 and shifted the board up 0.15 mm during build().
    pcb = _find("PCB")
    if pcb is not None:
        shift_mm = pcb.location.z / K.MM - t / 2.0
        if abs(shift_mm) > 1e-4:
            for o in _model_objs():
                o.location.z -= shift_mm * K.MM
    # Shielded power inductor
    K.box("MP_Inductor", (6.6, 5.8, 3.2), (-1.2, 0.2, t + 1.6),
          I.M("Mini_Ind", "#14161C", roughness=0.55), bevel=0.5)
    I.label("MP1584", 1.0, -1.2, -0.4, t + 3.24, "#E8E8E2",
            name="Text_MP1584", bold=True)
    # SOIC-8 regulator
    I.chip("MP_IC", 3.8, 3.2, 1.2, -6.6, 1.6, t, pins=8)
    I.label("MP1584", 0.58, -6.6, 1.6, t + 1.24, "#C9CCD0",
            name="Text_MP1584_IC", bold=True)
    # Schottky diode + trimpot + input caps
    K.box("MP_Diode", (2.8, 2.0, 1.0), (3.8, 1.9, t + 0.5),
          I.M("MP_Diode", "#22242A", roughness=0.5), bevel=0.2)
    I.trim_pot("MiniPot", 6.0, -2.6, t, size=2.8)
    for i, (x, y) in enumerate(((-6.6, -3.5), (-4.0, -3.5))):
        K.box(f"MP_Cap_{i}", (2.0, 1.4, 1.0), (x, y, t + 0.5),
              I.M("Cap_Tan", "#C9B37E", roughness=0.5), bevel=0.12)
    # Solder pads: IN on top edge, OUT on bottom edge (clear of corner holes)
    for i, (x, y, pid) in enumerate(((-1.6, 6.8, "IN+"), (1.6, 6.8, "IN-"),
                                     (-1.6, -6.9, "OUT+"), (1.6, -6.9, "OUT-"))):
        K.cyl(f"MP_Pad_{i}", 0.70, 0.22, (x, y, t + 0.11),
              I.gold("MP_Pad"), verts=16, bevel=0.03)
        I.label(pid, 0.62, x, y + (1.25 if y < 0 else -1.25), t + 0.08,
                "#F5F5F0", name=f"PinLabel_{i}")
    # Status LED clear of corner hole
    I.led_node("ANIM_LED_Red", -4.6, -6.3, t, "Red", "#EF4444", r=0.4, h=0.4)
    # Subtle sense strip on the inductor top edge
    K.box("ANIM_Sense", (4.0, 0.7, 0.12), (-1.2, 2.6, t + 3.24),
          I.M("ANIM_Sense_Mat", "#F59E0B", roughness=0.45), bevel=0.05)


def _fix_xl6009(cfg):
    """XL6009 boost module: correct XL6009 marking and LED clear of corner hole."""
    w, d, h = cfg["bbox"]
    t = 1.6
    _delete_prefixes(["MT3608", "Text_MT3608", "Text_XL6009"])
    I.chip("XL6009", 4.6, 4.0, 1.3, w * 0.04, 1.0, t, label_text="XL6009", pins=6)
    I.label("XL6009", 1.2, 0.0, d / 2 - 2.0, t + 0.08, "#F5F5F0",
            name="Text_XL6009", bold=True)
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = 15.0 * K.MM
        led.location.y = 7.6 * K.MM


def _fix_solar_panel(cfg):
    """6V 2W solar panel: larger pseudo-square cells with thin gaps + busbars, subtle sense."""
    w, d, h = cfg["bbox"]
    _delete_prefixes(["Solar_Cell_", "Solar_Wire_", "ANIM_Sense"])
    cell_m = I.M("Solar_Cell", "#0B1B3F", roughness=0.22, coat=0.6)
    bus_m = I.metal("Solar_Busbar")
    cw, ch = 16.0, 17.6
    dx, dy = 17.6, 19.2
    z_cell = 3.85
    for r in range(4):
        for c in range(6):
            x = -2.5 * dx + c * dx
            y = -1.5 * dy + r * dy
            K.box(f"Solar_Cell_{r}_{c}", (cw, ch, 0.25), (x, y, z_cell),
                  cell_m, bevel=0.25)
            for bi, off in enumerate((-cw * 0.24, cw * 0.24)):
                K.box(f"Solar_Bus_{r}_{c}_{bi}", (0.22, ch * 0.92, 0.05),
                      (x + off, y, z_cell + 0.135), bus_m, bevel=0.0)
    # Subtle sense strip on the bottom white backsheet margin
    K.box("ANIM_Sense", (w * 0.28, 0.65, 0.12), (0.0, -d / 2 + 1.6, 3.66),
          I.M("ANIM_Sense_Mat", "#3B82F6", roughness=0.45), bevel=0.04)


def apply(cfg):
    if cfg["id"] == "solar-panel-6v-2w":
        _fix_solar_panel(cfg)
    if cfg["id"] == "xl6009-boost":
        _fix_xl6009(cfg)
    if cfg["id"] == "mp1584-buck":
        _fix_mp1584(cfg)
    if cfg["id"] == "xl4015-buck":
        _fix_xl4015(cfg)
    if cfg["id"] in ("bms-2s-protect", "bms-3s-protect"):
        _fix_bms(cfg)
    if cfg["id"] == "ip5306-powerbank-module":
        _fix_ip5306(cfg)
    if cfg["id"] == "cr2032-holder":
        _fix_cr2032_holder(cfg)
    if cfg["id"] in ("18650-holder-1s", "18650-holder-2s"):
        _fix_18650_holder(cfg)
    if cfg["id"] == "18650-cell":
        _fix_18650_cell(cfg)
    if cfg["id"] == "stm32-nucleo-f103rb":
        _fix_nucleo(cfg)
    if cfg["id"] == "digispark-attiny85":
        _fix_digispark(cfg)
    if cfg["id"] == "m5stack-core2":
        _fix_m5stack_core2(cfg)
    if cfg["id"] == "adafruit-feather-esp32":
        _fix_feather_esp32(cfg)
    if cfg["id"] == "jetson-nano-devkit":
        _fix_jetson_nano(cfg)
    if cfg["id"] == "raspberry-pi-zero-2-w":
        _fix_pi_zero_2w(cfg)
    if cfg["id"] == "seeed-xiao-rp2040":
        _fix_xiao_rp2040(cfg)
    if cfg["id"] in ("esp32-c3-supermini", "esp32-c6-supermini"):
        _fix_supermini(cfg)
    if cfg["id"] == "wemos-d1-mini":
        _fix_wemos_d1_mini(cfg)
    if cfg["id"] == "teensy-4-1":
        _fix_teensy41(cfg)
    if cfg["id"] == "microbit-v2":
        _fix_microbit(cfg)
    if cfg["id"] == "arduino-leonardo":
        _fix_leonardo(cfg)
    if cfg["id"] == "arduino-nano-33-iot":
        _fix_nano33_iot(cfg)
    if cfg["id"] in ("raspberry-pi-pico-w", "raspberry-pi-pico-2"):
        _fix_pico_w(cfg)
    fn = FIXERS.get(cfg["id"])
    if fn is not None:
        fn(cfg)
    return None


def build_custom(cfg):
    """Full geometry for archetype == 'custom' models (build from K helpers)."""
    raise NotImplementedError(f"build_custom not written for {cfg['id']}")
