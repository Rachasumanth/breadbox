"""Local post-build fixes for batch-02 models.

`apply(cfg)` runs after `iot_kit.build(cfg)` (which has already normalised the
scene bbox) and before `blender_kit.finalize()`.
"""
import bpy

import blender_kit as K
import iot_kit as I


def _obj(name):
    return bpy.data.objects.get(name)


def _del(name):
    o = bpy.data.objects.get(name)
    if o is not None:
        bpy.data.objects.remove(o, do_unlink=True)


def _mm(v):
    return v * K.MM


def _fix_dht22(cfg):
    # Big blue ANIM_Sense slab covered the white vent grid; replace it with a
    # near-flush housing-coloured plate under the vent slots.
    body = _obj("DHT_Body")
    _del("ANIM_Sense")
    # The original floating label inflated the Z bbox; once it moves onto the
    # front face, grow the housing to the real 15 x 12 x 6 proportions.
    cur_w = body.dimensions.x / K.MM
    cur_h = body.dimensions.z / K.MM
    body.scale.x = 15.0 / cur_w
    body.scale.z = 5.5 / cur_h
    body.location.z = _mm(5.5 / 2.0)
    bpy.context.view_layer.update()
    top_z_mm = body.location.z / K.MM + (body.dimensions.z / K.MM) / 2.0
    delta_z = top_z_mm - (body.location.z / K.MM - (body.dimensions.z / K.MM) / 2.0) - cur_h
    plate = K.box(
        "ANIM_Sense",
        (12.0, 8.4, 0.12),
        (0.0, body.location.y / K.MM, top_z_mm + 0.06),
        I.M("ANIM_Sense_Housing", "#DDE4EA", roughness=0.5),
        bevel=0.15,
    )
    # Raise vent tiles with the taller housing and sit them almost flush.
    for o in bpy.data.objects:
        if o.name.startswith("DHT_Vent_"):
            o.location.z += _mm(delta_z - 0.07)
    # "DHT22" marking was floating above the top front edge and colliding with
    # the vent grid; move it onto the front vertical face.
    txt = _obj("Text_DHT22")
    if txt is not None:
        front_y = body.location.y - body.dimensions.y / 2.0
        txt.location.y = front_y - _mm(0.08)
        txt.location.z = body.location.z - _mm(0.05)
        txt.scale.x = 0.88
    return plate


def _fix_soil(cfg):
    # Huge cyan ANIM_Sense sheet covered the fork; replace with slim gold trace
    # strips on the two prongs. Remove redundant coplanar prong-tip boxes.
    _del("ANIM_Sense")
    _del("Soil_ProngTip_0")
    _del("Soil_ProngTip_1")
    mat = I.M("ANIM_Sense_Gold", "#D4A437", metallic=0.85, roughness=0.3)
    for i in range(2):
        prong = _obj(f"Soil_Prong_{i}")
        if prong is None:
            continue
        px, py = prong.location.x / K.MM, prong.location.y / K.MM
        plen = prong.dimensions.x / K.MM
        ptop = (prong.location.z + prong.dimensions.z / 2.0) / K.MM
        K.box(
            f"ANIM_Sense_{i}",
            (plen * 0.82, 1.3, 0.10),
            (px - 1.0, py, ptop + 0.04),
            mat,
            bevel=0.05,
        )


def _fix_ldr(cfg):
    # Unexplained blue ANIM_Sense cube overlapped the lower-left mounting hole;
    # use the LDR ceramic disc itself as the sense node instead.
    _del("ANIM_Sense")
    disc = _obj("LDR_Disc")
    if disc is not None:
        disc.name = "ANIM_Sense"
    # Trimpot overlapped the lower-right mounting hole; move it inboard.
    for name in ("Trimpot", "Trimpot_Screw", "Trimpot_Slot"):
        o = _obj(name)
        if o is not None:
            o.location.x -= _mm(3.0)
            o.location.y += _mm(2.2)
    # "LDR" marking was partly hidden under the LDR disc; move it to the left.
    txt = _obj("Text_LDR")
    if txt is not None:
        txt.location.x = _mm(-9.0)
        txt.location.y = _mm(-0.8)
    # VCC/GND pin labels were touching; tighten them horizontally.
    for i in range(4):
        o = _obj(f"PinLabel_{i}")
        if o is not None:
            o.scale.x = 0.78


def _fix_push_button(cfg):
    # Four legs floated detached outside the black body; keep the 12 mm
    # footprint and connect each leg to the body with an L-shaped metal lead.
    mat = I.metal()
    for sx in (-1, 1):
        for sy in (-1, 1):
            # lead out of the body side (X), then back to the corner leg (Y)
            K.box(
                f"Tact_LeadX_{sx}_{sy}",
                (2.1, 0.8, 0.55),
                (sx * 4.35, sy * 3.2, 1.45),
                mat,
                bevel=0.08,
            )
            K.box(
                f"Tact_LeadY_{sx}_{sy}",
                (0.8, 2.3, 0.55),
                (sx * 5.04, sy * 4.0, 1.45),
                mat,
                bevel=0.08,
            )


def _fix_led(cfg):
    # Red flange was floating at Z=0 separated from the lens; move it up to the
    # base of the dome. Set legs to standard 2.54 mm pitch.
    rim = _obj("LED_Rim")
    if rim is not None:
        rim.location.z = _mm(2.35)
    for i, x in enumerate((-1.27, 1.27)):
        leg = _obj(f"LED_Leg_{i}")
        if leg is not None:
            leg.location.x = _mm(x)
    # Rebuild the dome tip at higher resolution with its equator matched to the
    # cylinder top (the old flattened sphere poked through the cap).
    mat = bpy.data.materials.get("ANIM_LED_Red")
    _del("ANIM_LED_Tip")
    if mat is not None:
        K.sphere(
            "ANIM_LED_Tip",
            2.0,
            (0.0, 0.0, 6.6),
            mat,
            scale=(1, 1, 0.70),
            segments=40,
            rings=20,
        )


FIXES = {
    "dht22": _fix_dht22,
    "soil-moisture-sensor": _fix_soil,
    "ldr-module": _fix_ldr,
    "push-button": _fix_push_button,
    "led-5mm": _fix_led,
}


def apply(cfg):
    fn = FIXES.get(cfg.get("id"))
    if fn is not None:
        fn(cfg)
