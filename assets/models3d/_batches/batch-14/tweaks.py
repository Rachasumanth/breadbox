"""Batch-14 model tweaks (applied after iot_kit.build(cfg), before finalize).

Fixes found during visual QA:
- resistors: fuller body diameter (closer to 4 mm bbox) and realistic
  3-band + tolerance-band grouping, flush painted bands, full-length leads.
- ceramic cap: larger dipped disc, thinner tinned legs, better bbox fill.
- diode: cathode band moved to body end, added 1N4007 body marking, fuller body.
- BC547: proper TO-92 box/flat-face body with 2.54 mm-pitch flat leads instead
  of the octagonal blob, horizontal BC547 marking on the flat face.
- level shifter: all 12 pin labels (LV, LV1..4, GND / HV, HV1..4, GND),
  pull-ups moved out from under headers (8 SMD resistors, 4 per side),
  proper SOT-23 BSS138 packages with pin-1 dimples, thinner silk border moved
  to board edge, "4-CH" board title. Text labels kept to the 12 required pin
  labels + title to stay well under the GLB budget.
"""

import bpy

import blender_kit as K
import iot_kit as I


def _del_prefix(*prefixes):
    for obj in list(bpy.data.objects):
        if any(obj.name == p or obj.name.startswith(p) for p in prefixes):
            bpy.data.objects.remove(obj, do_unlink=True)


def _tweak_resistor(cfg):
    w, d, h = cfg["bbox"]
    _del_prefix("Resistor_Body", "Band_", "Lead_")
    cz = h / 2
    body_len = w * 0.56
    body_r = 1.8
    K.cyl("Resistor_Body", body_r, body_len, (0, 0, cz),
          I.M("Resistor_Beige", "#D8B77A", roughness=0.6),
          rot=(0, 90, 0), verts=24, bevel=0.55)
    bands = cfg.get("bands", ["#D22B2B", "#D22B2B", "#8B5A2B", "#D4A437"])
    # 3 value bands grouped toward -X, tolerance band near +X end (real axial look)
    band_x = [-1.90, -1.05, -0.20, 1.85]
    for i, col in enumerate(bands):
        K.cyl(f"Band_{i}", body_r + 0.04, 0.42, (band_x[i], 0, cz),
              I.M(f"Band_{col}", col, roughness=0.5),
              rot=(0, 90, 0), verts=24, bevel=0.03)
    for sx in (-1, 1):
        K.cyl(f"Lead_{sx}", 0.25, w * 0.245, (sx * w * 0.375, 0, cz),
              I.metal(), rot=(0, 90, 0), verts=10, bevel=0.02)


def _tweak_ceramic_cap(cfg):
    w, d, h = cfg["bbox"]
    _del_prefix("Ceramic_Disc", "Ceramic_Leg_")
    # bigger dipped ceramic disc, thin tinned wire legs
    K.cyl("Ceramic_Disc", 2.75, 2.4, (0, 0, 6.35),
          I.M("Ceramic_Orange", "#C97B2A", roughness=0.5),
          rot=(90, 0, 0), verts=32, bevel=0.6)
    for i, x in enumerate((-1.55, 1.55)):
        K.cyl(f"Ceramic_Leg_{i}", 0.25, 6.6, (x, 0, 3.3),
              I.metal(), verts=10, bevel=0.02)


def _tweak_diode(cfg):
    w, d, h = cfg["bbox"]
    _del_prefix("Diode_Body", "Diode_Band", "Diode_Lead_")
    cz = h / 2
    body_len = 4.8
    body_r = 1.8
    K.cyl("Diode_Body", body_r, body_len, (0, 0, cz),
          I.black("Diode_Black"), rot=(0, 90, 0), verts=24, bevel=0.5)
    # cathode band near +X end of body
    K.cyl("Diode_Band", body_r + 0.04, 0.5, (1.95, 0, cz),
          I.metal("Diode_Band"), rot=(0, 90, 0), verts=24, bevel=0.05)
    for sx in (-1, 1):
        K.cyl(f"Diode_Lead_{sx}", 0.25, w * 0.265, (sx * w * 0.36, 0, cz),
              I.metal(), rot=(0, 90, 0), verts=10, bevel=0.02)
    I.label("1N4007", 0.62, 0, -body_r - 0.03, cz, "#D8D8D8",
            rot=(90, 0, 0), extrude=0.02, name="Text_1N4007")


def _tweak_transistor(cfg):
    w, d, h = cfg["bbox"]
    _del_prefix("TO92_Body", "Text_BC547", "TO92_Leg_")
    # TO-92: flat-faced moulded body on three long flat leads at 2.54 mm pitch
    K.box("TO92_Body", (5.2, 3.6, 4.6), (0, 0, 7.5),
          I.black("TO92_Black"), bevel=0.9)
    I.label(cfg.get("marking", "BC547"), 1.0, 0, -1.84, 7.55, "#D0D0D0",
            rot=(90, 0, 0), extrude=0.03, name="Text_BC547", bold=True)
    for i, x in enumerate((-2.54, 0.0, 2.54)):
        K.box(f"TO92_Leg_{i}", (0.55, 0.28, 5.6), (x, -0.25, 2.8),
              I.metal(), bevel=0.08)


def _tweak_level_shifter(cfg):
    w, d, h = cfg["bbox"]
    t = 1.6
    # pull old labels, pull-ups, chips, silk border
    _del_prefix("Text_LV", "Text_HV", "Pullup_", "BSS138_",
                "Silk_Top", "Silk_Bottom", "Silk_Left", "Silk_Right")

    # shift header rows inward to leave a clean strip for pin labels
    for obj in bpy.data.objects:
        if obj.name.startswith("Header_1_"):
            obj.location.y -= 0.6 * K.MM
        elif obj.name.startswith("Header_-1_"):
            obj.location.y += 0.6 * K.MM

    # thin border close to board edge
    silk = I.silk()
    K.box("Silk_Border_Top", (w - 1.0, 0.12, 0.06), (0, d / 2 - 0.22, t + 0.03), silk, bevel=0.0)
    K.box("Silk_Border_Bottom", (w - 1.0, 0.12, 0.06), (0, -d / 2 + 0.22, t + 0.03), silk, bevel=0.0)
    K.box("Silk_Border_Left", (0.12, d - 1.0, 0.06), (-w / 2 + 0.22, 0, t + 0.03), silk, bevel=0.0)
    K.box("Silk_Border_Right", (0.12, d - 1.0, 0.06), (w / 2 - 0.22, 0, t + 0.03), silk, bevel=0.0)

    xs = I.header_xs(6, w, margin=2.4, spacing=2.5)
    lv_names = ["LV", "LV1", "LV2", "LV3", "LV4", "GND"]
    hv_names = ["HV", "HV1", "HV2", "HV3", "HV4", "GND"]
    for i, x in enumerate(xs):
        I.label(lv_names[i], 0.74, x, d / 2 - 0.72, t + 0.08,
                name=f"PinLabel_LV_{i}")
        I.label(hv_names[i], 0.74, x, -d / 2 + 0.72, t + 0.08,
                name=f"PinLabel_HV_{i}")

    # channel centres
    ch_x = [-4.8, -1.6, 1.6, 4.8]

    # proper SOT-23 BSS138 packages (2 pins on -Y, 1 pin on +Y)
    pm = I.metal("SOT_Pin")
    for i, x in enumerate(ch_x):
        K.box(f"BSS138_{i}", (2.8, 1.4, 1.05), (x, 0, t + 0.525),
              I.black("SOT23_Black"), bevel=0.22)
        # cheap moulded-package pin-1 dimple instead of dense text geometry
        K.cyl(f"BSS138_{i}_Dimple", 0.18, 0.08, (x - 1.0, -0.42, t + 1.06),
              I.dark("SOT23_Dimple"), verts=10, bevel=0.0)
        K.box(f"BSS138_{i}_Pin_A", (0.45, 0.8, 0.18), (x - 0.95, -1.05, t + 0.09), pm, bevel=0.04)
        K.box(f"BSS138_{i}_Pin_B", (0.45, 0.8, 0.18), (x + 0.95, -1.05, t + 0.09), pm, bevel=0.04)
        K.box(f"BSS138_{i}_Pin_C", (0.45, 0.8, 0.18), (x, 1.05, t + 0.09), pm, bevel=0.04)

    # 4 pull-ups per side (8 total), clear of headers and SOT-23 bodies
    res_m = I.M("SMD_Resistor", "#1B1B1F", roughness=0.5)
    cap_m = I.metal("SMD_Cap")
    for side in (-1, 1):
        y = side * 1.82
        for i, x in enumerate(ch_x):
            K.box(f"Pullup_{side}_{i}", (1.8, 0.9, 0.46), (x, y, t + 0.23), res_m, bevel=0.08)
            K.box(f"Pullup_{side}_{i}_CapA", (0.42, 0.94, 0.5), (x - 0.7, y, t + 0.25), cap_m, bevel=0.05)
            K.box(f"Pullup_{side}_{i}_CapB", (0.42, 0.94, 0.5), (x + 0.7, y, t + 0.25), cap_m, bevel=0.05)

    # board marking
    I.label("4-CH", 0.92, -w / 2 + 1.3, 0, t + 0.08, name="Text_4CH", bold=True)


def apply(cfg):
    pid = cfg.get("id", "")
    if pid in ("resistor-10k", "resistor-1k"):
        _tweak_resistor(cfg)
    elif pid == "capacitor-100nf-ceramic":
        _tweak_ceramic_cap(cfg)
    elif pid == "diode-1n4007":
        _tweak_diode(cfg)
    elif pid == "transistor-bc547":
        _tweak_transistor(cfg)
    elif pid == "level-shifter-4ch":
        _tweak_level_shifter(cfg)
