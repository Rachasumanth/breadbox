"""Per-batch model fixes for batch-16 (applied after iot_kit.build, before finalize)."""
from __future__ import annotations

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


def _fix_ndir(cfg, mcu_dx, mcu_dy):
    """Common fixes for ndir_co2 modules (mh-z19b, scd30/40/41, senseair-s8, cm1106)."""
    w, d, h = cfg["bbox"]
    # Blue ANIM_Sense slab floated above the chamber and covered the vents;
    # use the metal chamber itself as the sense node.
    _delete_prefixes(["ANIM_Sense"])
    chamber = _find("NDIR_Chamber")
    if chamber is not None:
        chamber.name = "ANIM_Sense"
    _move(["NDIR_Slot_"], dz=-0.3)
    _move(["NDIR_Vent"], dz=-0.15)
    # LED overlapped the top-right mounting hole; move to clear board area.
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = (w / 2 - 7.5) * K.MM
        led.location.y = (d / 2 - 3.0) * K.MM
    # MCU overlapped the bottom-right mounting hole / chamber corner.
    _move(["MCU"], dx=mcu_dx, dy=mcu_dy)
    # Marking touched the bottom-left hole ring.
    mk = _find("Text_")
    if mk is not None:
        mk.location.x = (-w / 2 + 9.5) * K.MM


def _fix_i2c(cfg):
    """Common fixes for i2c_sensor breakouts."""
    w, d, h = cfg["bbox"]
    # Blue ANIM_Sense block buried the sensor can / IC; use the sensor itself.
    _delete_prefixes(["ANIM_Sense"])
    sensor = _find("Sensor_Can") or _find("BH1750")
    if sensor is not None:
        sensor.name = "ANIM_Sense"
    # LED sat on the bottom-right mounting hole; move clear.
    led = _find("ANIM_LED_Green")
    if led is not None:
        led.location.x = (w / 2 - 5.2) * K.MM
        led.location.y = (-d / 2 + 2.0) * K.MM
    # Tight pin labels on small boards: slightly narrow.
    for o in _model_objs():
        if o.name.startswith("PinLabel_"):
            o.scale.x *= 0.85


I2C_IDS = {
    "sgp30", "sgp40", "sgp41", "ccs811", "bme680",
    "sht31", "sht40", "htu21d", "si7021", "aht20", "am2320",
    "tsl2561", "tsl2591", "veml7700", "veml6070", "guva-s12sd",
    "tcs34725", "apds9960", "as7262",
}


def _fix_probe_board(cfg):
    """Common fixes for water-quality probe interface boards."""
    # Blue ANIM_Sense slab sat on top of the BNC; use the BNC ring as sense node.
    _delete_prefixes(["ANIM_Sense"])
    bnc = _find("BNC_Ring")
    if bnc is not None:
        bnc.name = "ANIM_Sense"
    # Cable stub poked past the board edge and blew the bbox; BNC is the probe port.
    _delete_prefixes(["ProbeCable"])
    # Trimpots overlapped the right-side mounting holes; move inboard.
    _move(["CalPot"], dx=-3.2, dy=-1.6)
    _move(["TempPot"], dx=-3.2, dy=1.6)


PROBE_BOARD_IDS = {
    "tds-sensor", "ph-4502c", "turbidity-sensor",
    "ec-conductivity-probe", "dissolved-oxygen-probe", "orp-probe",
}


def apply(cfg):
    cid = cfg["id"]
    if cid == "mics-5524":
        # Blue ANIM_Sense cube overlapped the lower-left mounting hole; use the
        # black sensor IC itself as the sense node instead.
        _delete_prefixes(["ANIM_Sense"])
        ic = _find("Sensor_IC")
        if ic is not None:
            ic.name = "ANIM_Sense"
        # Trimpot covered the lower-right mounting hole: nudge inboard.
        _move(["Trimpot"], dx=-2.6, dy=1.8)
        # Marking was half-hidden under the IC: move it to the clear lower-left.
        mark = _find("Text_5524")
        if mark is not None:
            mark.location.x = -7.5 * K.MM
            mark.location.y = -5.2 * K.MM
    elif cid == "mics-6814":
        w, d, h = cfg["bbox"]
        t = 1.6
        # Orange ANIM_Sense slab sat on top of the metal cell like a floating lid;
        # make the cell body itself the sense node and seat the dark hole on top.
        _delete_prefixes(["ANIM_Sense"])
        body = _find("Cell_Body")
        if body is not None:
            body.name = "ANIM_Sense"
        hole = _find("Cell_Hole")
        if hole is not None:
            hole.location.z = 13.55 * K.MM
        # Trimpot overlapped the top-right mounting hole; move inboard.
        _move(["CellPot"], dx=-2.0, dy=-1.0)
        # LED sat on top of the bottom-right mounting hole; move to clear board area.
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = 17.5 * K.MM
            led.location.y = -d / 2 * K.MM + 2.4 * K.MM
        # Untruncated marking.
        _delete_prefixes(["Text_MICS-681"])
        I.label("MiCS-6814", 1.3, w * 0.15, -d / 2 + 2.2, t + 0.08, bold=True)
    elif cid == "ze08-ch2o":
        w, d, h = cfg["bbox"]
        t = 1.6
        # Orange ANIM_Sense slab sat on top of the cell; use cell body as sense node.
        _delete_prefixes(["ANIM_Sense"])
        body = _find("Cell_Body")
        if body is not None:
            body.name = "ANIM_Sense"
        # Seat the dark hole on the cell lid.
        hole = _find("Cell_Hole")
        if hole is not None:
            hole.location.z = (h - 2.8) * K.MM
        # Shift the cell forward so the P1/P2 header labels are not buried under it.
        _move(["ANIM_Sense", "Cell_Rim", "Cell_Hole"], dy=-1.5)
        # Trimpot overlapped the top-right mounting hole; move inboard.
        _move(["CellPot"], dx=-2.0, dy=-1.0)
        # LED sat on the bottom-right mounting hole; move to clear board area.
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = (w / 2 - 5.6) * K.MM
            led.location.y = (-d / 2 + 2.4) * K.MM
        # Untruncated marking.
        _delete_prefixes(["Text_ZE08-CH2"])
        I.label("ZE08-CH2O", 1.3, w * 0.15, -d / 2 + 2.2, t + 0.08, bold=True)
    elif cid == "me2-o2":
        w, d, h = cfg["bbox"]
        # Orange ANIM_Sense slab floated on top of the cell; use cell body as sense node.
        _delete_prefixes(["ANIM_Sense"])
        body = _find("Cell_Body")
        if body is not None:
            body.name = "ANIM_Sense"
        hole = _find("Cell_Hole")
        if hole is not None:
            hole.location.z = (h - 2.8) * K.MM
        # Trimpot overlapped the top-right mounting hole; move inboard.
        _move(["CellPot"], dx=-2.4, dy=-1.2)
        # LED sat on the bottom-right mounting hole; move to clear board area.
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = (w / 2 - 6.2) * K.MM
            led.location.y = (-d / 2 + 2.4) * K.MM
    elif cid == "mh-z19b":
        _fix_ndir(cfg, -4.0, 2.2)
    elif cid == "scd30":
        _fix_ndir(cfg, -3.5, -0.9)
    elif cid == "scd40":
        _fix_ndir(cfg, -3.0, -1.6)
        _move(["PinLabel_"], dy=0.25)
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = 6.8 * K.MM
            led.location.y = 7.4 * K.MM
    elif cid == "scd41":
        _fix_ndir(cfg, -3.0, -1.6)
        _move(["PinLabel_"], dy=0.25)
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = 6.8 * K.MM
            led.location.y = 7.4 * K.MM
    elif cid == "senseair-s8":
        _fix_ndir(cfg, -4.2, 0.5)
        w, d, h = cfg["bbox"]
        _delete_prefixes(["Text_SENSEAIR-S"])
        I.label("SENSEAIR-S8", 1.2, -13.0, -d / 2 + 2.2, 1.68, bold=True)
    elif cid == "cm1106":
        _fix_ndir(cfg, -7.0, 0.0)
    elif cid == "ntc-thermistor-ky013":
        w, d, h = cfg["bbox"]
        # Blue ANIM_Sense slab overlapped the bottom-left mounting hole; use the
        # sensor IC itself as the sense node.
        _delete_prefixes(["ANIM_Sense"])
        ic = _find("Sensor_IC")
        if ic is not None:
            ic.name = "ANIM_Sense"
        # Trimpot overlapped the bottom-right mounting hole; move inboard.
        _move(["Trimpot"], dx=-2.8, dy=1.8)
        # Rebuild as the real 3-pin KY-013 header (VCC/GND/OUT) with clear labels.
        _delete_prefixes(["Header_", "PinLabel_"])
        xs = I.header_xs(3, w, margin=0.0, spacing=2.54)
        y = d / 2 - 2.1
        pin_h = max(4.5, h - 1.6 - 2.0)
        I.header("Header", xs, y, 1.6, pin_h=pin_h)
        for i, pid in enumerate(["VCC", "GND", "OUT"]):
            lbl = I.label(pid, 1.0, xs[i], y - 2.4, 1.68, name=f"PinLabel_{i}")
            lbl.scale.x *= 0.8
        # Marking was buried under the IC; use a compact KY-013 marking in the clear lower-left.
        _delete_prefixes(["Text_"])
        I.label("KY-013", 1.5, -4.0, -4.6, 1.68, bold=True)
    elif cid == "ds3231":
        w, d, h = cfg["bbox"]
        # Purple ANIM_Sense slab buried the RTC_IC and its DS3231 marking; use the IC itself.
        _delete_prefixes(["ANIM_Sense"])
        ic = _find("RTC_IC")
        if ic is not None:
            ic.name = "ANIM_Sense"
        # LED sat on the bottom-left mounting hole; move to clear board area.
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = -4.0 * K.MM
            led.location.y = (-d / 2 + 2.6) * K.MM
        # Coin-cell holder covered the VCC/GND pin labels; shift it down/right.
        _move(["RTC_Holder", "RTC_Cell"], dx=0.8, dy=-1.5)
        # ZN-02 has a 6-pin header (32K, SQW, SCL, SDA, VCC, GND), not generic P1-P4.
        _delete_prefixes(["Header_", "PinLabel_"])
        xs = I.header_xs(6, w, margin=3.2)
        y = d / 2 - 1.8
        pin_h = max(4.0, h - 1.6 - 2.0)
        I.header("Header", xs, y, 1.6, pin_h=pin_h)
        for i, pid in enumerate(["32K", "SQW", "SCL", "SDA", "VCC", "GND"]):
            lbl = I.label(pid, 1.0, xs[i], y - 2.3, 1.68, name=f"PinLabel_{i}")
            lbl.scale.x *= 0.78
    elif cid == "ds1307":
        w, d, h = cfg["bbox"]
        # Purple ANIM_Sense slab buried the RTC_IC and its DS1307 marking; use the IC itself.
        _delete_prefixes(["ANIM_Sense"])
        ic = _find("RTC_IC")
        if ic is not None:
            ic.name = "ANIM_Sense"
        # LED sat on the bottom-left mounting hole; move to clear board area.
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = -4.0 * K.MM
            led.location.y = (-d / 2 + 2.6) * K.MM
        # Coin-cell holder covered the VCC/GND pin labels; shift it down/right.
        _move(["RTC_Holder", "RTC_Cell"], dx=0.8, dy=-1.5)
        # Replace generic P1-P4 with the DS1307's 5-pin I2C header.
        _delete_prefixes(["Header_", "PinLabel_"])
        xs = I.header_xs(5, w, margin=3.2)
        y = d / 2 - 1.8
        pin_h = max(4.0, h - 1.6 - 2.0)
        I.header("Header", xs, y, 1.6, pin_h=pin_h)
        for i, pid in enumerate(["SQW", "SCL", "SDA", "VCC", "GND"]):
            lbl = I.label(pid, 1.0, xs[i], y - 2.3, 1.68, name=f"PinLabel_{i}")
            lbl.scale.x *= 0.78
    elif cid == "pcf8563":
        w, d, h = cfg["bbox"]
        # Purple ANIM_Sense slab buried the RTC_IC and its PCF8563 marking; use the IC itself.
        _delete_prefixes(["ANIM_Sense"])
        ic = _find("RTC_IC")
        if ic is not None:
            ic.name = "ANIM_Sense"
        # LED sat on the bottom-left mounting hole; move to clear board area.
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = -4.0 * K.MM
            led.location.y = (-d / 2 + 2.6) * K.MM
        # Coin-cell holder covered the VCC/GND pin labels; shift it down/right.
        _move(["RTC_Holder", "RTC_Cell"], dx=0.8, dy=-1.5)
        # Replace generic P1-P4 with the PCF8563's 5-pin I2C header.
        _delete_prefixes(["Header_", "PinLabel_"])
        xs = I.header_xs(5, w, margin=3.2)
        y = d / 2 - 1.8
        pin_h = max(4.0, h - 1.6 - 2.0)
        I.header("Header", xs, y, 1.6, pin_h=pin_h)
        for i, pid in enumerate(["CLKOUT", "SCL", "SDA", "VCC", "GND"]):
            lbl = I.label(pid, 0.72 if len(pid) > 4 else 1.0, xs[i], y - 2.3, 1.68, name=f"PinLabel_{i}")
            lbl.scale.x *= 0.78
    elif cid in I2C_IDS:
        _fix_i2c(cfg)
    elif cid == "rain-sensor-yl83":
        w, d, h = cfg["bbox"]
        # Blue ANIM_Sense cube overlapped the bottom-left mounting hole; use the
        # LM393 IC itself as the sense node.
        _delete_prefixes(["ANIM_Sense"])
        ic = _find("Sensor_IC")
        if ic is not None:
            ic.name = "ANIM_Sense"
        # Trimpot covered the bottom-right mounting hole; move inboard.
        _move(["Trimpot"], dx=-5.0, dy=2.6)
        # LED overlapped the top-right mounting hole; move inboard.
        led = _find("ANIM_LED_Green")
        if led is not None:
            led.location.x = 19.0 * K.MM
            led.location.y = 16.5 * K.MM
        # Untruncated marking.
        _delete_prefixes(["Text_YL-83"])
        I.label("YL-83 Rain Drop", 1.8, -w * 0.12, -d * 0.12, 1.68, bold=True)
    elif cid == "water-flow-yfs201":
        # Original cyl_sensor build had floating brass ports detached from the
        # body, hidden sense/LED nodes and wrong height. Rebuild as a YF-S201:
        # flattened dark plastic inline body, brass threaded ports, top hall cap
        # with 3-wire lead, subtle sense band and small indicator LED.
        _delete(lambda n: True)
        plastic = I.M("Flow_Plastic", "#23262B", roughness=0.5)
        brass = I.M("Flow_Brass", "#B08D57", metallic=0.9, roughness=0.35)
        darkm = I.dark("Flow_Bore")
        # Main body: 28 long, 33 wide (Y), 20 tall (Z), centered z=10.
        body = K.cyl("Flow_Body", 10.0, 28.0, (0, 0, 10.0), plastic, rot=(0, 90, 0), verts=36, bevel=0.8)
        body.scale.y = 1.65
        for sx in (-1, 1):
            K.cyl(f"Flow_Port_{sx}", 5.4, 18.0, (sx * 23.0, 0, 10.0), brass, rot=(0, 90, 0), verts=24, bevel=0.35)
            K.cyl(f"Flow_Hex_{sx}", 7.2, 3.0, (sx * 15.5, 0, 10.0), brass, rot=(0, 90, 0), verts=6, bevel=0.2)
            K.cyl(f"Flow_Bore_{sx}", 3.8, 0.3, (sx * 31.95, 0, 10.0), darkm, rot=(0, 90, 0), verts=20, bevel=0.0)
        # Top hall sensor cap (seated into the body).
        K.box("Hall_Cap", (16.0, 12.0, 5.8), (0, 0, 21.7), plastic, bevel=0.9)
        # 3-wire lead exiting the front face of the cap, ending in a sleeve.
        wire_cols = ("#D22B2B", "#1A1A1A", "#F2C230")
        for i, dx in enumerate((-1.4, 0.0, 1.4)):
            I.wire(
                f"Flow_Wire_{i}",
                [(dx, -5.8, 21.8), (dx, -9.5, 21.0), (dx, -13.0, 18.0), (dx, -15.3, 14.0)],
                0.5,
                wire_cols[i],
            )
        K.box("Flow_Sleeve", (4.6, 1.8, 1.8), (0, -15.3, 14.0), darkm, bevel=0.3)
        # Subtle emissive sense band around the body waist.
        sense = K.ring(
            "ANIM_Sense", 10.08, 9.84, 1.6, (0, 0, 10.0),
            I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45),
            rot=(0, 90, 0), verts=40,
        )
        sense.scale.y = 1.65
        # Small orange indicator LED on the cap top.
        I.led_node("ANIM_LED_Orange", -5.0, -2.6, 24.6, "Orange", "#F59E0B", r=0.5, h=0.45)
        I.label("YF-S201", 1.15, 0.0, 1.8, 24.62, "#D0D0D0", bold=True)
    elif cid == "capacitive-soil-v2":
        w, d, h = cfg["bbox"]
        # Huge cyan ANIM_Sense slab covered the entire probe blade; rebuild the
        # blade as a slim PCB with two exposed copper electrode traces and make
        # the blade itself the sense node.
        _delete_prefixes(["Soil_Prong", "ANIM_Sense"])
        blade_m = I.pcb_mat(cfg.get("color", "#1553A0"))
        K.box(
            "ANIM_Sense",
            (w * 0.64, d * 0.56, 1.4),
            (-w * 0.185, 0, 0.7),
            blade_m,
            bevel=0.3,
        )
        gold_m = I.gold("Soil_Gold")
        for i, y in enumerate((-3.2, 3.2)):
            K.box(
                f"Soil_Trace_{i}",
                (w * 0.54, 2.2, 0.12),
                (-w * 0.18, y, 1.46),
                gold_m,
                bevel=0.05,
            )
    elif cid == "float-switch":
        # Original build had a loose gap between float ring and stem, a floating
        # stop block, and a detached cable that blew the Z bbox (32.8 vs 29.4).
        _delete(lambda n: True)
        plast = I.M("Float_Plast", "#1A1A1A", roughness=0.6)
        darkm = I.dark("Stem_Black")
        # Vertical stem (0..24 mm) with base flange.
        K.cyl("Float_Stem", 2.4, 24.0, (0, 0, 12.0), darkm, verts=24, bevel=0.25)
        K.cyl("Float_Base", 4.2, 1.4, (0, 0, 0.7), plast, verts=28, bevel=0.25)
        # Buoyant float ring sliding on the stem (inner bore hugs the stem).
        K.ring("ANIM_Sense", 11.5, 3.0, 10.0, (0, 0, 8.0), plast, verts=36)
        # Top stop clip on the stem.
        K.ring("Float_Stop", 3.6, 2.4, 1.8, (0, 0, 22.0), darkm, verts=28)
        # Cable exiting the stem top and curving to +X, staying inside the bbox.
        I.wire(
            "FloatCable",
            [(0, 0, 24.0), (0, 0, 26.4), (2.5, 0.5, 28.0), (7.5, 1.5, 28.2)],
            1.1,
            "#1A1A1A",
        )
    elif cid == "water-pressure-0-5mpa":
        # Original squat drum had no threaded pressure port, hidden sense/LED
        # nodes, detached-looking cable and short Z (18.2 vs 22.4 mm).
        _delete(lambda n: True)
        steel = I.steel("Sensor_Steel")
        steel2 = I.steel("Hex_Steel")
        darkm = I.dark("Cap_Black")
        # Bottom threaded pressure port with dark bore.
        K.cyl("Press_Port", 4.8, 5.0, (0, 0, 2.5), steel, verts=28, bevel=0.3)
        K.cyl("Press_Bore", 2.6, 0.4, (0, 0, 0.2), I.dark("Face_Dark"), verts=20, bevel=0.0)
        for k in range(3):
            K.ring(f"Press_Thread_{k}", 5.05, 4.75, 0.5, (0, 0, 1.0 + k * 1.2), steel2, verts=28)
        # Hex flange and main stainless body.
        K.cyl("Press_Hex", 8.8, 4.0, (0, 0, 6.8), steel2, verts=6, bevel=0.35)
        K.cyl("Press_Body", 14.5, 10.0, (0, 0, 13.6), steel, verts=40, bevel=0.6)
        # Dark top cap with strain relief, cable and small LED.
        K.cyl("Press_Cap", 12.5, 2.4, (0, 0, 19.6), darkm, verts=36, bevel=0.4)
        K.cyl("Press_Strain", 2.0, 0.9, (0, 0, 21.15), darkm, verts=20, bevel=0.2)
        I.wire(
            "Press_Cable",
            [(0, 0, 21.4), (0, 0, 22.0), (2.0, 0.4, 22.45), (7.5, 1.2, 22.0)],
            0.85,
            "#1A1A1A",
        )
        I.led_node("ANIM_LED_Orange", -6.5, -4.5, 20.8, "Orange", "#F59E0B", r=0.5, h=0.45)
        # Subtle emissive sense band around the body waist.
        K.ring(
            "ANIM_Sense", 14.58, 14.34, 1.2, (0, 0, 13.6),
            I.M("ANIM_Sense_Mat", "#22D3EE", roughness=0.45), verts=40,
        )
        I.label("0-5MPa", 1.25, 0.0, -5.2, 20.82, "#D0D0D0", bold=True)
    elif cid == "mlx90614":
        w, d, h = cfg["bbox"]
        # Red ANIM_Sense slab sat on the TO-can hiding the IR filter window;
        # use the metal can itself as the sense node so the window stays visible.
        _delete_prefixes(["ANIM_Sense"])
        can = _find("IR_Can")
        if can is not None:
            can.name = "ANIM_Sense"
        # Replace generic P1-P4 labels with real I2C pin names.
        _delete_prefixes(["PinLabel_"])
        xs = I.header_xs(4, w, margin=3.2)
        for i, pid in enumerate(["VCC", "GND", "SCL", "SDA"]):
            I.label(pid, 1.0, xs[i], d / 2 - 4.0, 1.68, name=f"PinLabel_{i}")
    elif cid in PROBE_BOARD_IDS:
        _fix_probe_board(cfg)
    elif cid in {"pms5003", "pms7003", "sds011", "gp2y1010au"}:
        # Side connector socket and front air inlets were buried inside the
        # rounded housing; pull them out so they sit on the surface.
        _move(["Dust_Socket"], dx=1.7)
        _move(["Dust_Inlet_"], dy=-1.1)
