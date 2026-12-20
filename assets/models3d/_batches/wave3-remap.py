#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Remap wave3-plan.json archetype assignments to the wave-3 builder library.

Devices authored as 'custom' (with a geometry hint) are mapped to the new
parametric builders added to _lib/iot_kit.py, with variant/extra cfg keys.
Run after wave3-plan.py:  python3 assets/models3d/_batches/wave3-remap.py
"""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
PLAN = os.path.join(ROOT, 'assets/models3d/wave3-plan.json')
KIT = os.path.join(ROOT, 'assets/models3d/_lib/iot_kit.py')

# id -> (archetype, extra cfg keys)
REMAP = {
    # ── environmental / gas ──
    "mics-6814": ("cell_sensor_board", {}),
    "ze08-ch2o": ("cell_sensor_board", {}),
    "me2-o2": ("cell_sensor_board", {}),
    "mh-z19b": ("ndir_co2", {}),
    "scd30": ("ndir_co2", {}),
    "scd40": ("ndir_co2", {}),
    "scd41": ("ndir_co2", {}),
    "senseair-s8": ("ndir_co2", {}),
    "cm1106": ("ndir_co2", {}),
    "pms5003": ("dust_sensor", {}),
    "pms7003": ("dust_sensor", {}),
    "sds011": ("dust_sensor", {}),
    "sps30-dust": ("dust_sensor", {}),
    "gp2y1010au": ("dust_sensor", {}),
    # ── water / soil / lab probes ──
    "rain-sensor-yl83": ("sensor_board", {"ic": "LM393", "pins": 4, "pin_labels": ["VCC", "GND", "DO", "AO"]}),
    "water-flow-yfs201": ("cyl_sensor", {"variant": "flow"}),
    "tds-sensor": ("probe_board", {}),
    "ph-4502c": ("probe_board", {}),
    "turbidity-sensor": ("probe_board", {}),
    "ec-conductivity-probe": ("probe_board", {}),
    "dissolved-oxygen-probe": ("probe_board", {}),
    "orp-probe": ("probe_board", {}),
    "float-switch": ("cyl_sensor", {"variant": "float"}),
    "water-pressure-0-5mpa": ("cyl_sensor", {"variant": "generic"}),
    "mlx90614": ("ir_temp_can", {}),
    "max6675-thermocouple": ("terminal_board", {"variant": "power", "poles": 2, "marking": "MAX6675"}),
    "max31865-rtd": ("terminal_board", {"variant": "power", "poles": 4, "marking": "MAX31865"}),
    # ── RTC ──
    "ds3231": ("rtc_module", {"variant": "tcxo", "marking": "DS3231"}),
    "ds1307": ("rtc_module", {"marking": "DS1307"}),
    "pcf8563": ("rtc_module", {"marking": "PCF8563"}),
    # ── ranging / motion ──
    "gp2y0a21yk": ("sharp_ir", {}),
    "jsn-sr04t": ("sensor_board", {"ic": "LM393", "pins": 5, "pin_labels": ["5V", "GND", "TRIG", "ECHO", "MODE"], "marking": "JSN-SR04T"}),
    "us-100": ("sensor_board", {"ic": "LM393", "pins": 5, "pin_labels": ["5V", "GND", "TRIG", "ECHO", "RX"], "marking": "US-100"}),
    "e18-d80nk": ("cyl_sensor", {"variant": "generic"}),
    "rcwl-0516": ("radar_module", {"variant": "patch", "marking": "RCWL"}),
    "ld2410-mmwave": ("radar_module", {"variant": "patch", "marking": "LD2410"}),
    "hb100-radar": ("radar_module", {"variant": "can", "marking": "HB100"}),
    "tfmini-plus": ("lidar_module", {}),
    "rplidar-a1": ("rplidar", {}),
    "amg8833": ("thermal_camera", {}),
    "mlx90640": ("thermal_camera", {}),
    "pmw3901": ("bio_board", {"variant": "optical"}),
    # ── biometric / sound ──
    "max30102": ("bio_board", {"variant": "optical", "marking": "MAX30102"}),
    "ad8232": ("bio_board", {"variant": "electrode", "marking": "AD8232"}),
    "gsr-sensor": ("bio_board", {"variant": "electrode", "marking": "GSR"}),
    "max9814": ("bio_board", {"variant": "mic", "marking": "MAX9814"}),
    "inmp441": ("bio_board", {"variant": "mic", "marking": "INMP441"}),
    "sph0645": ("bio_board", {"variant": "mic", "marking": "SPH0645"}),
    # ── current / misc sensors ──
    "zmpt101b": ("terminal_board", {"variant": "transformer", "poles": 3, "marking": "ZMPT101B"}),
    "sct-013-030": ("clamp_meter", {}),
    "pzem-004t": ("terminal_board", {"variant": "power", "poles": 4, "marking": "PZEM"}),
    "lj12a3-inductive": ("cyl_sensor", {"variant": "generic"}),
    "anemometer-3cup": ("anemometer", {}),
    "rain-gauge-tipping": ("rain_gauge", {}),
    "slide-pot-10k": ("slide_pot", {}),
    "fsr-402": ("flat_sensor", {"variant": "fsr"}),
    "flex-sensor-22": ("flat_sensor", {"variant": "flex"}),
    "load-cell-5kg": ("load_cell", {}),
    "ttp229-16ch-touch": ("ttp229", {}),
    "keypad-4x4": ("keypad_4x4", {}),
    "raspberry-pi-camera-v2": ("pi_camera", {}),
    "as5600-encoder": ("as5600", {}),
    # ── actuators ──
    "linear-actuator-100mm": ("linear_actuator", {}),
    "n20-micro-metal": ("motor_dc", {"variant": "gearbox"}),
    "37d-gearmotor-encoder": ("motor_dc", {"variant": "encoder"}),
    "775-dc-motor": ("motor_dc", {"variant": "plain"}),
    "130-dc-motor": ("motor_dc", {"variant": "plain"}),
    "bldc-a2212": ("bldc_motor", {}),
    "esc-30a": ("esc_module", {}),
    "coin-vibration-motor": ("vibration_coin", {}),
    "solenoid-valve-12v": ("solenoid_valve", {}),
    "peristaltic-pump-12v": ("pump_peristaltic", {}),
    "air-pump-12v": ("air_pump", {}),
    "pc-fan-40mm": ("fan_40mm", {}),
    "peltier-tec1-12706": ("peltier", {}),
    "laser-ky008": ("laser_module", {}),
    "relay-2ch-5v": ("relay_multi", {"relays": 2, "pins": 4, "pin_labels": ["VCC", "GND", "IN1", "IN2"]}),
    "relay-4ch-5v": ("relay_multi", {"relays": 4, "pins": 6, "pin_labels": ["VCC", "GND", "IN1", "IN2", "IN3", "IN4"]}),
    "relay-8ch-5v": ("relay_multi", {"relays": 8, "pins": 10, "pin_labels": ["VCC", "GND", "IN1", "IN2", "IN3", "IN4", "IN5", "IN6", "IN7", "IN8"]}),
    "ssr-25da": ("ssr_relay", {}),
    "pam8403-amp": ("dip_module", {"chips": 1, "marking": "PAM8403"}),
    "max98357a-amp": ("dip_module", {"chips": 1, "marking": "MAX98357"}),
    "speaker-8ohm": ("speaker_mini", {}),
    # ── drivers / interface ──
    "l293d-driver-module": ("dip_module", {"chips": 1, "marking": "L293D"}),
    "bts7960-driver": ("terminal_board", {"variant": "motor", "poles": 6, "marking": "BTS7960"}),
    "vnh2sp30-driver": ("terminal_board", {"variant": "motor", "poles": 4, "marking": "VNH2SP30"}),
    "drv8871-driver": ("driver_l9110s", {}),
    "mx1508-dual-driver": ("driver_l9110s", {}),
    "mcp3008-adc": ("dip_module", {"chips": 1, "marking": "MCP3008"}),
    "shift-register-74hc595-module": ("dip_module", {"chips": 1, "marking": "74HC595"}),
    "optocoupler-module": ("dip_module", {"chips": 4, "marking": "PC817"}),
    "usb-c-breakout": ("usb_c_breakout", {}),
    # ── boards ──
    "stm32-blue-pill": ("board_stm32pill", {"marking": "STM32F103C8"}),
    "stm32-black-pill": ("board_stm32pill", {"marking": "STM32F411CE"}),
    "microbit-v2": ("board_microbit", {}),
    "teensy-4-1": ("board_teensy", {}),
    "esp32-c3-supermini": ("board_supermini", {"marking": "ESP32-C3"}),
    "esp32-c6-supermini": ("board_supermini", {"marking": "ESP32-C6"}),
    "seeed-xiao-rp2040": ("board_supermini", {"marking": "XIAO RP2040"}),
    "raspberry-pi-zero-2-w": ("board_sbc_nano", {}),
    "jetson-nano-devkit": ("board_sbc_ai", {}),
    "adafruit-feather-esp32": ("board_feather", {}),
    "m5stack-core2": ("board_enclosed", {}),
    "digispark-attiny85": ("board_digispark", {}),
    "stm32-nucleo-f103rb": ("board_nucleo", {}),
    # ── power ──
    "18650-cell": ("battery_18650", {}),
    "18650-holder-1s": ("battery_holder_18650", {"cells": 1}),
    "18650-holder-2s": ("battery_holder_18650", {"cells": 2}),
    "cr2032-holder": ("coin_cell_holder", {}),
    "ip5306-powerbank-module": ("powerbank_module", {}),
    "bms-2s-protect": ("bms_board", {}),
    "bms-3s-protect": ("bms_board", {}),
    "mp1584-buck": ("mini_module", {"marking": "MP1584"}),
    "ams1117-module": ("mini_module", {"variant": "ldo", "marking": "AMS1117"}),
    "cn3065-solar-charger": ("mini_module", {"marking": "CN3065"}),
    "dc-adapter-12v-2a": ("wall_adapter", {}),
    "dps5005-bench-module": ("dps_bench", {}),
    # ── connectivity ──
    "w5500-ethernet": ("ethernet_module", {"marking": "W5500"}),
    "enc28j60-ethernet": ("ethernet_module", {"marking": "ENC28J60"}),
    "neo-m8n-gps": ("gps_module", {"marking": "NEO-M8N"}),
    "atgm336h-gps": ("gps_module", {"marking": "ATGM336H"}),
    "xbee-s2c": ("xbee_module", {"marking": "XBEE"}),
    "cc2530-zigbee": ("xbee_module", {"marking": "CC2530"}),
    "rf-433mhz-pair": ("rf433_pair", {}),
    "ir-receiver-hx1838": ("ir_pair", {"variant": "receiver"}),
    "ir-emitter-ky005": ("ir_pair", {"variant": "emitter"}),
    "max485-rs485": ("usb_ttl", {"marking": "MAX485"}),
    "max3232-rs232": ("usb_ttl", {"marking": "MAX3232"}),
    "mcp2515-can": ("dip_module", {"chips": 2, "marking": "MCP2515"}),
    # ── displays ──
    "oled-13-sh1106": ("oled_module", {"marking": "SH1106"}),
    "oled-091-128x32": ("oled_module", {"marking": "SSD1306"}),
    "oled-242-ssd1309": ("oled_module", {"marking": "SSD1309"}),
    "ssd1351-15-color-oled": ("oled_module", {"marking": "SSD1351"}),
    "epaper-154": ("epaper_module", {"marking": "1.54"}),
    "epaper-213": ("epaper_module", {"marking": "2.13"}),
    "epaper-29": ("epaper_module", {"marking": "2.9"}),
    "epaper-42": ("epaper_module", {"marking": "4.2"}),
    "pcd8544-nokia5110": ("lcd_graphic", {"marking": "PCD8544"}),
    "lcd-12864-st7920": ("lcd_graphic", {"marking": "ST7920"}),
    "max7219-8seg": ("display_7seg", {}),
    "max7219-matrix-4in1": ("matrix_panel", {"cols": 16, "rows": 4, "marking": "FC-16"}),
    "ht16k33-14seg": ("alpha_display", {"digits": 4}),
    "ws2812-ring-16": ("led_ring", {"leds": 16}),
    "ws2812-matrix-8x8": ("matrix_panel", {"cols": 8, "rows": 8}),
    "led-bar-graph-10": ("led_bar_graph", {}),
    "hub75-64x32": ("matrix_panel", {"cols": 12, "rows": 6, "marking": "P2.5"}),
    "nextion-28": ("nextion_display", {}),
    "tft-round-gc9a01": ("tft_round", {"marking": "GC9A01"}),
    "tcs3200": ("tcs3200", {}),
    "mpx5010": ("mpx5010", {}),
    "regulator-lm7805": ("mini_module", {"variant": "ldo", "marking": "LM7805"}),
    # ── mechanical ──
    "pan-tilt-sg90-kit": ("pan_tilt", {}),
    "mecanum-wheel-60": ("mecanum_wheel", {}),
    "omni-wheel-48": ("omni_wheel", {}),
    "limit-switch-roller": ("limit_switch", {}),
    "drone-frame-f450": ("drone_frame", {}),
    "propeller-1045": ("propeller_pair", {}),
    "bearing-608zz": ("bearing_608", {}),
    "gt2-pulley-20t": ("gt2_pulley", {}),
    "motor-mount-lbracket": ("l_bracket", {}),
}

# RFID readers -> existing wave-2 'rfid' builder with tweaks allowed
for pid in ("pn532-nfc", "rdm6300-rfid"):
    REMAP[pid] = ("rfid", {"marking": "PN532" if "pn532" in pid else "RDM6300"})

plan = json.load(open(PLAN))
known = set(re.findall(r'"([a-z0-9_]+)":\s*build_', open(KIT).read()))
unknown, still_custom, applied = [], [], 0
for dev in plan["devices"]:
    cfg = dev["model"]
    if cfg["id"] in REMAP:
        arch, extra = REMAP[cfg["id"]]
        cfg["archetype"] = arch
        cfg.update(extra)
        cfg.pop("custom_hint", None)
        applied += 1
    if cfg["archetype"] == "custom":
        still_custom.append(cfg["id"])
    if cfg["archetype"] not in known:
        unknown.append((cfg["id"], cfg["archetype"]))

# 'custom' archetype means the owning sub-agent builds geometry in tweaks.py
unknown = [(i, a) for (i, a) in unknown if a != "custom"]
if unknown:
    print("UNKNOWN ARCHETYPES:", unknown)
    sys.exit(1)

arch_count = {}
for dev in plan["devices"]:
    arch_count[dev["model"]["archetype"]] = arch_count.get(dev["model"]["archetype"], 0) + 1
json.dump(plan, open(PLAN, "w"), indent=1, ensure_ascii=False)
print(f"remapped {applied} devices; still custom (subagent tweaks): {len(still_custom)} {still_custom}")
print(f"archetype usage: {len(arch_count)} archetypes; top: {sorted(arch_count.items(), key=lambda kv: -kv[1])[:12]}")
