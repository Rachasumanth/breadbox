"""Per-batch geometry fixes for batch-06, applied after iot_kit.build(cfg)
and before blender_kit.finalize(). All positions are local board mm with the
post-build PCB centring offset (ox, oy) added so tweaks stay centred.
"""
import math

import bpy

import blender_kit as K
import iot_kit as I


def _del(*names):
    for n in names:
        o = bpy.data.objects.get(n)
        if o is not None:
            bpy.data.objects.remove(o, do_unlink=True)


def _del_prefix(prefix):
    for o in list(bpy.data.objects):
        if o.name.startswith(prefix):
            bpy.data.objects.remove(o, do_unlink=True)


def _board_origin():
    pcb = bpy.data.objects.get("PCB")
    if pcb is None:
        return 0.0, 0.0, 1.6
    ox = pcb.location.x / K.MM
    oy = pcb.location.y / K.MM
    top = (pcb.location.z + pcb.dimensions.z / 2) / K.MM
    return ox, oy, top


def apply(cfg):
    pid = cfg["id"]
    fn = globals().get("_" + pid.replace("-", "_"))
    if fn is not None:
        fn(cfg)


# ───────────────────────────── raspberry-pi-4-model-b ─────────────────────────────


def _raspberry_pi_4_model_b(cfg):
    w, d, h = cfg["bbox"]
    ox, oy, t = _board_origin()
    # 1) BCM2711 chip label was hidden under the heatsink: move it onto the
    #    exposed PCB left of the heatsink so the marking is readable.
    mark = bpy.data.objects.get("BCM_SoC_Mark")
    if mark is not None:
        mark.location = ((ox - 12.2) * K.MM, (oy - 1.0) * K.MM, (t + 0.09) * K.MM)
        mark.scale = (1.4, 1.4, 1.0)
    # 2) Dark port mouths on the -X edge (USB-A x4, Ethernet) and -Y edge
    #    (HDMI, USB-C) so connectors read as real sockets rather than blocks.
    #    Kept bevel-free to stay under the 900 KB GLB budget.
    port = I.dark("Port_Dark")
    for i in range(4):
        yi = -d * 0.30 + i * d * 0.15
        K.box(f"USB_Mouth_{i}", (0.5, 6.4, 2.6), (ox - w / 2 + 0.65, oy + yi, t + 3.7), port, bevel=0.0)
    K.box("Ethernet_Mouth", (0.5, 11.2, 6.8), (ox - w / 2 + 0.70, oy + d * 0.30, t + 5.8), port, bevel=0.0)
    K.box("HDMI_Mouth", (5.0, 0.5, 2.2), (ox - w * 0.26, oy - d / 2 - 1.05, t + 2.6), port, bevel=0.0)
    K.box("USBC_Mouth", (5.4, 0.5, 1.8), (ox + w * 0.36, oy - d / 2 + 6.0 - 3.35, t + 2.5), port, bevel=0.0)


# ───────────────────────────── arduino-uno-r4-wifi ─────────────────────────────


def _arduino_uno_r4_wifi(cfg):
    w, d, h = cfg["bbox"]
    ox, oy, t = _board_origin()
    # 1) Rebuild 12x8 LED matrix: previous ANIM_Screen plane was coplanar with
    #    the dark backing box (z-fighting) and had no bezel; move it slightly
    #    left/front so it clears the RA4M1 corner.
    _del("LEDMatrix_Back", "ANIM_Screen")
    mx, my = -w * 0.12, -d * 0.25
    K.box("LEDMatrix_Bezel", (14.4, 10.4, 1.25), (ox + mx, oy + my, t + 0.625), I.dark("Matrix_Dark"), bevel=0.35)
    frame = I.steel("Matrix_Frame")
    K.box("Matrix_Frame_T", (12.7, 0.35, 0.18), (ox + mx, oy + my + 4.18, t + 1.36), frame, bevel=0.02)
    K.box("Matrix_Frame_B", (12.7, 0.35, 0.18), (ox + mx, oy + my - 4.18, t + 1.36), frame, bevel=0.02)
    K.box("Matrix_Frame_L", (0.35, 8.0, 0.18), (ox + mx - 6.18, oy + my, t + 1.36), frame, bevel=0.02)
    K.box("Matrix_Frame_R", (0.35, 8.0, 0.18), (ox + mx + 6.18, oy + my, t + 1.36), frame, bevel=0.02)
    I.screen_plane("ANIM_Screen", 12.0, 8.0, ox + mx, oy + my, t + 1.345, color="#0A0F18")
    # 2) Add the second board status LED (red) next to the green one.
    I.led_node("ANIM_LED_Red", ox + w * 0.34 - 2.9, oy - d * 0.36, t, "Red", "#EF4444", r=0.55, h=0.55)
    # 3) Dark sockets on USB-C and barrel jack faces (-X edge).
    K.box("USBC_Mouth", (0.5, 7.4, 2.5), (ox - w / 2 - 1.85, oy + d * 0.12, t + 3.2), I.dark("Port_Dark"), bevel=0.12)
    K.cyl("Barrel_Socket", 2.5, 0.5, (ox - w / 2 + 3.0 - 3.80, oy - d * 0.18, t + 4.0), I.dark("Port_Dark"), rot=(0, 90, 0), verts=18, bevel=0.0)


# ───────────────────────────── hc-05-bluetooth ─────────────────────────────


def _hc_05_bluetooth(cfg):
    w, d, h = cfg["bbox"]
    ox, oy, t = _board_origin()
    # Previous HC-05 shield covered the pin labels and touched the left
    # mounting holes; LEDs sat on the bottom-right hole ring. Rebuild layout.
    _del_prefix("HC05_Module")
    _del("Text_HC-05")
    _del_prefix("Header_")
    _del_prefix("PinLabel_")
    _del_prefix("HC05_Pad_")
    _del("ANIM_LED_Red", "ANIM_LED_Blue")

    # Daughterboard (small green PCB) + silver shield, clear of holes.
    cx, cy = -2.5, -1.9
    K.box("HC05_SubPCB", (19.6, 9.0, 0.8), (ox + cx, oy + cy, t + 0.4), I.M("HC05_SubPCB_Mat", "#1B6E43", roughness=0.5), bevel=0.2)
    K.box("HC05_Shield", (14.6, 7.4, 2.4), (ox + cx - 0.2, oy + cy, t + 0.8 + 1.2), I.metal("HC05_Shield"), bevel=0.4)
    I.label("HC-05", 1.65, ox + cx - 0.2, oy + cy, t + 0.8 + 2.44, "#20242A", bold=True, name="Text_HC05")
    # Gold meander antenna traces on the exposed left end of the daughterboard.
    for k in range(4):
        K.box(f"HC05_Ant_{k}", (0.32, 5.6, 0.1), (ox - 11.45 + k * 0.5, oy + cy, t + 0.85), I.gold("Antenna"), bevel=0.0)
    # Small regulator/EEPROM chip on the exposed right end.
    K.box("HC05_EEPROM", (2.0, 3.0, 0.6), (ox + 5.7, oy + cy, t + 1.1), I.black(), bevel=0.15)
    # 6-pin header along +Y edge, pins tuned to hit the 8 mm height target.
    xs = I.header_xs(6, w, margin=3.0)
    I.header("Header", [ox + x for x in xs], oy + d / 2 - 1.8, t, pin_h=4.2, base_h=2.2)
    # Castellated pads on daughterboard edge + readable pin labels in the gap.
    for k, x in enumerate(xs):
        K.box(f"HC05_Pad_{k}", (1.0, 0.9, 0.15), (ox + x, oy + cy + 4.35, t + 0.87), I.gold("Pad"), bevel=0.04)
    for i, pid in enumerate(["VCC", "GND", "TXD", "RXD", "STATE", "KEY"]):
        I.label(pid, 0.70, ox + xs[i], oy + 3.85, t + 0.08, name=f"PinLabel_{i}")
    # LEDs moved off the mounting hole ring.
    I.led_node("ANIM_LED_Red", ox + 9.2, oy - 5.2, t, "Red", "#EF4444", r=0.6, h=0.6)
    I.led_node("ANIM_LED_Blue", ox + 11.7, oy - 5.2, t, "Blue", "#3B82F6", r=0.6, h=0.6)


# ───────────────────────────── sim800l-gsm-module ─────────────────────────────


def _sim800l_gsm_module(cfg):
    w, d, h = cfg["bbox"]
    ox, oy, t = _board_origin()
    # SIM slot overlapped the bottom-right hole ring and the blue LED; header
    # pins were needlessly 14 mm tall and hid labels; antenna ring clipped shield.
    _del_prefix("SIM_Shield")
    _del("Text_SIM800L")
    _del_prefix("SIM_Slot")
    _del_prefix("Header_")
    _del_prefix("PinLabel_")
    _del_prefix("SIM_Antenna")
    _del_prefix("SIM_Ant_Coil_")
    _del("ANIM_LED_Blue")

    # Shield moved slightly toward -Y/-X, leaving room for a front SIM slot.
    K.box("SIM_Shield", (12.4, 10.0, 3.4), (ox - 2.0, oy - 1.0, t + 1.7), I.metal("SIM_Shield"), bevel=0.4)
    I.label("SIM800L", 1.5, ox - 2.0, oy - 0.2, t + 3.44, "#20242A", bold=True, name="Text_SIM800L")
    I.label("GSM/GPRS", 0.82, ox - 2.0, oy - 2.2, t + 3.44, "#20242A", name="Text_GSM")
    # SIM card slot at the front edge, clear of holes and LED.
    K.box("SIM_Slot", (8.6, 3.8, 1.4), (ox - 0.5, oy - 8.6, t + 0.7), I.steel("SIM_Slot"), bevel=0.2)
    K.box("SIM_Slot_Mouth", (6.8, 0.45, 0.5), (ox - 0.5, oy - 10.55, t + 0.7), I.dark("Port_Dark"), bevel=0.08)
    I.label("SIM", 0.78, ox - 0.5, oy - 8.6, t + 1.44, "#20242A", bold=True, name="Text_SIM")
    # Header with realistic pin length; labels in clear gap behind shield.
    xs = I.header_xs(6, w, margin=3.0, spacing=2.6)
    I.header("Header", [ox + x for x in xs], oy + d / 2 - 1.8, t, pin_h=5.6, base_h=2.2)
    for i, pid in enumerate(["VCC", "GND", "TXD", "RXD", "RST", "DTR"]):
        I.label(pid, 0.85, ox + xs[i], oy + 7.1, t + 0.08, name=f"PinLabel_{i}")
    # Spring antenna at back-left corner, clear of shield, sets 18 mm height.
    ax, ay = -w / 2 + 1.9, 0.5
    K.cyl("SIM_Antenna", 0.4, 16.4, (ox + ax, oy + ay, t + 8.2), I.metal("Antenna"), verts=10, bevel=0.05)
    for k in range(7):
        K.ring(f"SIM_Ant_Coil_{k}", 1.15, 0.8, 0.38, (ox + ax, oy + ay, t + 2.4 + k * 1.75), I.metal("Antenna"), verts=18)
    K.cyl("SIM_Ant_Base", 1.6, 0.5, (ox + ax, oy + ay, t + 0.25), I.gold("Pad"), verts=18, bevel=0.1)
    # Blue status LED on open PCB right of the SIM slot.
    I.led_node("ANIM_LED_Blue", ox + 5.2, oy - 9.2, t, "Blue", "#3B82F6", r=0.6, h=0.6)


# ───────────────────────────── tp4056-charger-module ─────────────────────────────


def _tp4056_charger_module(cfg):
    w, d, h = cfg["bbox"]
    ox, oy, t = _board_origin()
    # One gold pad was buried under DW01 and pads were scattered; rebuild with
    # a clean chip column and a 4-pad output/input row with labels.
    _del_prefix("USB_Micro")
    _del_prefix("TP4056")
    _del("Text_TP4056")
    _del_prefix("DW01")
    _del_prefix("FS8205")
    _del_prefix("TP_Pad_")
    _del("ANIM_LED_Red", "ANIM_LED_Green")

    # micro-USB connector with dark mouth.
    K.box("USB_Micro", (5.4, 7.8, 3.6), (ox - w / 2 + 1.8, oy, t + 1.8), I.metal("USB_Micro"), bevel=0.35)
    K.box("USB_Micro_Mouth", (0.5, 6.2, 2.0), (ox - w / 2 - 0.85, oy, t + 1.95), I.dark("Port_Dark"), bevel=0.1)
    # Chips with readable markings.
    I.chip("TP4056", 4.8, 4.0, 1.2, ox - 2.8, oy + 0.5, t, label_text="TP4056", pins=8)
    I.chip("DW01", 3.0, 3.0, 1.0, ox + 1.5, oy + 2.4, t, label_text="DW01", pins=6)
    I.chip("FS8205", 3.2, 3.0, 1.0, ox + 1.5, oy - 1.9, t, label_text="8205", pins=6)
    # Four pads in a single column along +X edge with labels.
    for i, (py, pid) in enumerate([(5.3, "B+"), (1.75, "B-"), (-1.75, "OUT+"), (-5.3, "OUT-")]):
        K.box(f"TP_Pad_{i}", (2.2, 2.2, 0.25), (ox + 7.4, oy + py, t + 0.125), I.gold("Pad"), bevel=0.1)
        I.label(pid, 0.68, ox + 4.95, oy + py, t + 0.08, name=f"PadLabel_{i}")
    # Status LEDs in clear space above the chip column.
    I.led_node("ANIM_LED_Red", ox - 1.1, oy + 5.4, t, "Red", "#EF4444", r=0.55, h=0.6)
    I.led_node("ANIM_LED_Green", ox + 1.4, oy + 5.4, t, "Green", "#22C55E", r=0.55, h=0.6)
    I.label("TP4056", 1.4, ox, oy - d / 2 + 2.0, t + 0.08, bold=True, name="Text_TP4056")
    I.label("1A Li-ion", 0.75, ox - 5.3, oy - 5.4, t + 0.08, name="Text_Liion")


# ───────────────────────────── lm2596-buck-converter ─────────────────────────────


def _lm2596_buck_converter(cfg):
    w, d, h = cfg["bbox"]
    ox, oy, t = _board_origin()
    # Trim pot was buried behind/clipped into the output terminal; toroid
    # overlapped the input terminal; edge labels collided with mounting holes.
    _del_prefix("Inductor")
    _del_prefix("LM2596")
    _del_prefix("SS34")
    _del_prefix("Trim")
    _del_prefix("Term_In")
    _del_prefix("Term_Out")
    _del("ANIM_LED_Green")
    _del_prefix("Text_IN")
    _del_prefix("Text_OUT")

    # Toroid moved clear of the input terminal.
    K.ring("Inductor", 5.0, 1.9, 4.2, (ox - 4.8, oy + 0.2, t + 2.1),
           I.M("Inductor_Copper", "#B87333", metallic=0.7, roughness=0.35), verts=32)
    # Chip + Schottky diode + trim pot in clear, non-overlapping spots.
    I.chip("LM2596", 5.8, 5.0, 1.6, ox + 3.6, oy + 1.0, t, label_text="LM2596S", pins=5)
    I.chip("SS34", 4.0, 2.6, 1.2, ox + 3.6, oy - 4.0, t, label_text="SS34", pins=2)
    I.trim_pot("Trim", ox + 8.0, oy + 7.2, t, color=I.BLUE_TERM, size=3.6)
    I.label("ADJ", 0.7, ox + 8.0, oy + 4.75, t + 0.08, name="Text_ADJ")
    # Blue screw terminals.
    I.screw_terminal("Term_In", ox - w / 2 + 5.5, oy, t, poles=2, color=I.BLUE_TERM, height=9.0, depth=8.0, width=11.0, entry_side="-x")
    I.screw_terminal("Term_Out", ox + w / 2 - 5.5, oy, t, poles=2, color=I.BLUE_TERM, height=9.0, depth=8.0, width=11.0, entry_side="+x")
    # Per-pole labels in the clear band between terminals and front edge.
    for pid, px in [("IN+", -18.0), ("IN-", -13.0), ("OUT+", 14.0), ("OUT-", 19.0)]:
        I.label(pid, 0.85, ox + px, oy - 5.35, t + 0.08, name=f"Text_{pid}")
    I.label("BUCK 3A", 0.9, ox + 2.0, oy - 7.3, t + 0.08, name="Text_Buck")
    I.led_node("ANIM_LED_Green", ox - 1.5, oy + 7.6, t, "Green", "#22C55E", r=0.6, h=0.6)
