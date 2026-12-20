#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Wave 3 research plan — 300 new IoT prototyping components (100 -> 400 total).

Researched from worldwide student / researcher prototyping ecosystems:
Arduino 37-in-1 sensor kits, Elegoo/Robocraze starter kits, Seeed Grove &
Adafruit Feather bestsellers, university IoT-lab device inventories and
research-paper BOMs (WSN, smart agriculture, air-quality, wearables, robotics).

Each entry carries BOTH:
  * the 3D model config (archetype + bbox + variant/marking for Blender), and
  * the electrical catalog part definition (pins, behavior, price, summary).

Run:  python3 assets/models3d/_batches/wave3-plan.py
  -> validates 300 unique, non-colliding ids
  -> writes assets/models3d/wave3-plan.json (list of entries, batch assigned)
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
MODELS3D = os.path.join(ROOT, 'assets/models3d')

EXISTING = set()
for d in os.listdir(MODELS3D):
    if os.path.isdir(os.path.join(MODELS3D, d)) and not d.startswith('_'):
        EXISTING.add(d)

DEV = []          # ordered list of (cfg3d, partdef) dicts

# ── pin spec presets ─────────────────────────────────────────────────────────
def P(id, role, dir, **kw):
    s = {"id": id, "role": role, "dir": dir}
    s.update(kw)
    return s

V5  = P("VCC", "power", "power", v=5, rail="5V")
V33 = P("VCC", "power", "power", v=3.3, rail="3V3")
GND = P("GND", "ground", "power")
def DO(id="DO"): return P(id, "gpio", "out", v=5)
def AO(id="AO"): return P(id, "adc", "out", v=5)
def IN(id="IN"): return P(id, "gpio", "in", v=5)
def TX(v=3.3):   return P("TX", "uart_tx", "out", v=v)
def RX(v=3.3):   return P("RX", "uart_rx", "in", v=v)
def I2C(v=5):
    return [P("SDA", "i2c_sda", "io", v=v), P("SCL", "i2c_scl", "in", v=v)]
def I2C33():
    return [P("SDA", "i2c_sda", "io", v=3.3), P("SCL", "i2c_scl", "in", v=3.3)]
def SPI(v=3.3, cs="CS"):
    return [P("SCK", "spi", "in", v=v), P("MOSI", "spi", "out", v=v),
            P("MISO", "spi", "in", v=v), P(cs, "gpio", "in", v=v)]

def pins_edge(*specs):   return {"layout": "edge",   "specs": list(specs)}
def pins_dual(*specs):   return {"layout": "dual",   "specs": list(specs)}
def pins_inline(*specs): return {"layout": "inline", "specs": list(specs)}

I2C4  = lambda v=5:    pins_edge(P("VCC", "power", "power", v=5, rail="5V") if v == 5 else P("VCC", "power", "power", v=3.3, rail="3V3"), GND, *I2C(v))
I2C4_33 = lambda:      pins_edge(V33, GND, *I2C33())
AO4   = lambda:        pins_edge(V5, GND, DO(), AO())          # VCC GND DO AO
AO3   = lambda:        pins_edge(V5, GND, AO())                # VCC GND AO
DO3   = lambda:        pins_edge(V5, GND, DO())                # VCC GND DO
UART4 = lambda v=5:    pins_edge(P("VCC", "power", "power", v=5, rail="5V") if v == 5 else P("VCC", "power", "power", v=3.3, rail="3V3"), GND, TX(v), RX(v))
SPI8  = lambda:        pins_edge(V33, GND, *SPI(3.3, "SDA"))   # rfid-style

def D(id, name, category, archetype, bbox, *, color=None, mark=None, var=None,
      pins=None, pin_labels=None, ic=None, sense_color=None, custom=None,
      extra=None,
      price=99, summary="", behavior="analog_sensor", params=None,
      ppins=None, ma=None, mass=None, mistakes=None, rules=None):
    """Register one device: 3D cfg + catalog part def."""
    if id in EXISTING:
        raise SystemExit(f"COLLISION with existing model: {id}")
    cfg = {"id": id, "name": name, "archetype": archetype, "bbox": list(bbox)}
    for k, v in (("color", color), ("variant", var), ("marking", mark),
                 ("pins", pins), ("pin_labels", pin_labels), ("ic", ic),
                 ("sense_color", sense_color)):
        if v is not None:
            cfg[k] = v
    if extra:
        cfg.update(extra)
    if archetype == "custom":
        cfg["custom_hint"] = custom or ""
    part = {
        "id": id, "name": name, "category": category, "price": price,
        "summary": summary, "behavior": behavior,
        "params": params or {}, "pins": ppins or pins_edge(V5, GND, DO()),
    }
    if ma is not None:     part["typicalMa"] = ma
    if mass is not None:   part["mass"] = mass
    if mistakes:           part["mistakes"] = mistakes
    if rules:              part["rules"] = rules
    DEV.append({"model": cfg, "part": part})

def chk_total(want=300):
    ids = [d["model"]["id"] for d in DEV]
    dupes = {i for i in ids if ids.count(i) > 1}
    if dupes:
        raise SystemExit(f"DUPLICATE ids: {sorted(dupes)}")
    if len(ids) != want:
        raise SystemExit(f"Have {len(ids)} devices, want {want}")


# ═════════════════════════════════════════════════════════════════════════════
# SECTION A — Environmental, gas / air-quality, water & lab sensors  (62)
# ═════════════════════════════════════════════════════════════════════════════

# — MQ series electrochemical gas sensors (the classic student kit family) —
MQ = [  # id, name, marking, gas summary, price
    ("mq-3-gas",  "MQ-3 Alcohol Vapour Sensor",   "MQ-3",  "alcohol / ethanol vapour", 139),
    ("mq-4-gas",  "MQ-4 Methane / CNG Sensor",    "MQ-4",  "methane (CH4) and CNG",     149),
    ("mq-5-gas",  "MQ-5 LPG / Natural Gas Sensor","MQ-5",  "LPG and natural gas",       149),
    ("mq-6-gas",  "MQ-6 LPG / Butane Sensor",     "MQ-6",  "LPG and iso-butane",        149),
    ("mq-7-gas",  "MQ-7 Carbon Monoxide Sensor",  "MQ-7",  "carbon monoxide (CO)",      159),
    ("mq-8-gas",  "MQ-8 Hydrogen Sensor",         "MQ-8",  "hydrogen (H2) gas",         179),
    ("mq-9-gas",  "MQ-9 CO / Flammable Gas Sensor","MQ-9", "carbon monoxide and flammable gas", 159),
    ("mq-131-gas","MQ-131 Ozone Sensor",          "MQ-131","ozone (O3)",                249),
    ("mq-136-gas","MQ-136 Hydrogen Sulfide Sensor","MQ-136","hydrogen sulfide (H2S)",   299),
    ("mq-137-gas","MQ-137 Ammonia Sensor",        "MQ-137","ammonia (NH3)",             299),
    ("mq-138-gas","MQ-138 VOC / Formaldehyde Sensor","MQ-138","benzene, alcohol and VOC vapours", 299),
]
for pid, name, mark, gas, price in MQ:
    D(pid, name, "sensor", "mq_gas", [33, 21, 16.5], mark=mark, price=price,
      summary=f"Tin-dioxide gas sensor for {gas} with analog AO and comparator DO outputs. Needs a 24-48 h burn-in before readings stabilise.",
      params={"sensor": pid.split("-")[1], "typicalMa": 150}, ppins=AO4(), ma=150, mass=9,
      mistakes=["Powering the heater from a 3.3 V pin (needs 5 V at ~150 mA)",
                "Treating raw ADC readings as calibrated ppm (needs burn-in + baseline)",
                "Reading immediately after power-up before the heater warms up"])

# — other gas / air-quality sensor modules —
D("mics-5524", "MiCS-5524 VOC / Hydrogen Sensor", "sensor", "sensor_board", [30, 20, 12], mark="5524", price=399,
  summary="MiCS-5524 MEMS VOC sensor breakout detecting hydrogen, alcohol, CO and VOCs with an analog output.",
  params={"sensor": "mics5524", "typicalMa": 35}, ppins=AO3(), ma=35, mass=6,
  mistakes=["Expecting selectivity between gases (broad response)", "Missing the 48 h ageing burn-in", "Reading below 1.5 V supply"])
D("mics-6814", "MiCS-6814 3-Channel Gas Sensor", "sensor", "custom", [51, 26, 16], color="#1553A0",
  custom="Purple PCB 50x25 with three small metal-capped MEMS cans (CO 8mm, NH3 10mm, NO2 8mm) + 6-pin header VCC GND CO NO2 NH3 A?, LM393 + trimpot + LED",
  price=599, summary="MiCS-6814 triple MEMS gas sensor (CO / NH3 / NO2) with three independent analog channels for air-quality research.",
  params={"sensor": "mics6814", "channels": 3, "typicalMa": 40},
  ppins=pins_edge(V5, GND, AO("CO"), AO("NH3"), AO("NO2")), ma=40, mass=8,
  mistakes=["Expecting lab-grade NO2 selectivity", "Skipping the 48 h burn-in", "Powering from 3.3 V"])
D("ze08-ch2o", "ZE08-CH2O Formaldehyde Module", "sensor", "custom", [37, 22, 13], color="#1553A0",
  custom="Small blue-green PCB 36x21 with round gold electrochemical cell (12mm dia, 6mm tall) + UART 4-pin header + chip + LED",
  price=899, summary="Electrochemical formaldehyde (CH2O) module with UART output and factory calibration, used in indoor air-quality research.",
  params={"sensor": "ze08ch2o", "interface": "uart", "typicalMa": 60}, ppins=UART4(), ma=60, mass=7,
  mistakes=["Reading analog pin instead of UART ppm frames", "Mounting near glue/plywood during off-gassing tests without control", "Crossing TX/RX to the MCU"])
for pid, name, bbox, price in [
    ("mh-z19b",   "MH-Z19B NDIR CO2 Sensor",   [59, 36, 20], 1499),
    ("scd30",     "SCD30 CO2 / RH / Temp Module", [46, 26, 14], 2499),
    ("scd40",     "SCD40 CO2 Sensor Breakout", [26, 22, 8], 2799),
    ("scd41",     "SCD41 CO2 Sensor Breakout", [26, 22, 8], 2999),
    ("senseair-s8", "Senseair S8 CO2 Sensor",  [51, 33, 15], 3999),
    ("cm1106",    "CM1106 NDIR CO2 Sensor",    [57, 32, 16], 3499),
]:
    D(pid, name, "sensor", "custom", bbox, color="#1553A0",
      custom="NDIR CO2 module: PCB with rectangular metal gas chamber/can on top + vent slots + 4-5 pin header (VCC GND TX RX / SDA SCL)",
      price=price, summary=f"NDIR/photoacoustic CO2 sensor module ({pid.upper()}) with UART or I2C interface and built-in temperature compensation for classrooms and research.",
      params={"sensor": pid.replace("-", ""), "interface": "uart_i2c", "typicalMa": 50},
      ppins=pins_edge(V5, GND, TX(), RX()), ma=50, mass=15,
      mistakes=["Auto-baselining in occupied rooms (ABC drift)", "Powering 5 V-only modules from 3.3 V", "Sealing the vent slots in an enclosure"])
D("sgp30", "SGP30 TVOC / eCO2 Sensor", "sensor", "i2c_sensor", [18, 12, 5], mark="SGP30", price=599,
  summary="Sensirion SGP30 MOX VOC sensor giving calibrated TVOC and equivalent-CO2 readings over I2C — the standard maker air-quality upgrade.",
  params={"sensor": "sgp30", "interface": "i2c", "typicalMa": 48}, ppins=I2C4_33(), ma=48, mass=2,
  mistakes=["Ignoring the 15 s init / 12 h baseline phases", "Powering at 5 V (1.8 V core, 3.3 V max)", "Polling faster than 1 Hz"])
D("sgp40", "SGP40 VOC Index Sensor", "sensor", "i2c_sensor", [18, 12, 5], mark="SGP40", price=749,
  summary="Sensirion SGP40 VOC sensor outputting a dimensionless VOC index over I2C, designed for ventilation-control projects.",
  params={"sensor": "sgp40", "interface": "i2c", "typicalMa": 30}, ppins=I2C4_33(), ma=30, mass=2,
  mistakes=["Using raw SRAW values instead of the VOC index algorithm", "Exposing to silicone vapours (poisons the element)", "Skipping the 10 s warm-up"])
D("sgp41", "SGP41 VOC + NOx Sensor", "sensor", "i2c_sensor", [18, 12, 5], mark="SGP41", price=899,
  summary="Sensirion SGP41 combined VOC and NOx index sensor over I2C for HVAC and air-quality research builds.",
  params={"sensor": "sgp41", "interface": "i2c", "typicalMa": 35}, ppins=I2C4_33(), ma=35, mass=2,
  mistakes=["Not running the conditioning/compensation algorithm", "Powering at 5 V", "Reading NOx index in a fresh-air room only"])
D("ccs811", "CCS811 eCO2 / TVOC Sensor", "sensor", "i2c_sensor", [20, 16, 6], mark="CCS811", price=499,
  summary="AMS CCS811 digital gas sensor with equivalent-CO2 and TVOC outputs over I2C and interrupt support.",
  params={"sensor": "ccs811", "interface": "i2c", "typicalMa": 30}, ppins=I2C4_33(), ma=30, mass=2,
  mistakes=["Forgetting the 20 min / 48 h burn-in", "Operating below 1-25 C or 85% RH window", "Missing the WAKEn line (module variant)"])
D("bme680", "BME680 4-in-1 Environmental Sensor", "sensor", "i2c_sensor", [22, 16, 7], mark="BME680", price=799,
  summary="Bosch BME680 measuring temperature, humidity, pressure and gas (VOC) resistance — the go-to all-in-one environmental node sensor.",
  params={"sensor": "bme680", "interface": "i2c", "typicalMa": 12}, ppins=I2C4_33(), ma=12, mass=3,
  mistakes=["Reading gas resistance as ppm (needs BSEC conversion)", "Soldering with excessive heat on the metal-lid MEMS", "Forgetting humidity affects gas readings"])
# — particulate / dust sensors (laser + optical) —
for pid, name, bbox, price in [
    ("pms5003", "PMS5003 Laser Dust Sensor (PM1/2.5/10)", [50, 38, 22], 1599),
    ("pms7003", "PMS7003 Mini Laser Dust Sensor",        [42, 32, 17], 1799),
    ("sds011",  "SDS011 PM2.5 Air Quality Sensor",       [71, 70, 23], 2199),
]:
    D(pid, name, "sensor", "custom", bbox, color="#1A1A1A",
      custom="Oval black plastic dust-sensor housing with fan grille + laser chamber + 8-pin cable socket on the side",
      price=price, summary=f"Laser scattering particulate-matter sensor ({name.split()[0]}) reporting PM1.0/2.5/10 over UART — the citizen-science air-quality standard.",
      params={"sensor": pid.replace("-", ""), "interface": "uart", "typicalMa": 100},
      ppins=pins_edge(V5, GND, TX(), RX()), ma=100, mass=35,
      mistakes=["Mounting without airflow clearance", "Running the fan continuously (wears out; duty-cycle it)", "Blocking the intake with the enclosure wall"])
D("gp2y1010au", "GP2Y1010AU0F Optical Dust Sensor", "sensor", "custom", [46, 30, 18], color="#1553A0",
  custom="Sharp dust sensor: black plastic box 46x30 with round air inlet hole + 6-pin connector + mounting ears",
  price=499, summary="Sharp optical dust sensor with internal IR LED and phototransistor, giving an analog voltage proportional to dust concentration.",
  params={"sensor": "gp2y1010", "typicalMa": 20}, ppins=AO3(), ma=20, mass=15,
  mistakes=["Missing the 0.28 ms LED pulse timing", "Reading a single sample instead of averaging", "Letting dust settle on the sensing cavity"])
D("me2-o2", "ME2-O2 Oxygen Sensor Module", "sensor", "custom", [33, 26, 17], color="#1553A0",
  custom="PCB with round gold electrochemical O2 cell (20mm dia, 8mm tall) + 3-pin header VCC GND AO + trimpot",
  price=1599, summary="Electrochemical galvanic oxygen sensor module (0-25% O2) with linear analog output for incubator/greenhouse/air-quality research.",
  params={"sensor": "me2o2", "typicalMa": 10}, ppins=AO3(), ma=10, mass=12,
  mistakes=["Expecting it to work without ambient airflow", "Confusing mV/% calibration between cell batches", "Exposing to solvents (kills the cell)"])
# — water / soil / lab probes (research favourites) —
D("rain-sensor-yl83", "YL-83 Rain Drop Sensor Module", "sensor", "sensor_board", [54, 40, 12], color="#1553A0", price=89,
  summary="Rain-detection module with LM393 comparator and a separate resistive sense grid for rain gauges and window-closing projects.",
  params={"sensor": "rain", "digital": True, "typicalMa": 15}, ppins=AO4(), ma=15, mass=12,
  mistakes=["Leaving the sense grid energised continuously (electrolysis corrosion)", "Mounting flat instead of slightly tilted", "Expecting calibrated mm/h rainfall from the analog pin"])
D("water-flow-yfs201", "YF-S201 Hall Water Flow Meter", "sensor", "custom", [65, 36, 34], color="#1A4B8C",
  custom="Brass-threaded inline flow body 65x36 with black plastic hall-sensor cap on top + 3-wire cable (red black yellow)",
  price=349, summary="Inline turbine water-flow meter (1-30 L/min) with hall-effect pulse output — used in smart irrigation and water-monitoring research.",
  params={"sensor": "yfs201", "interface": "pulse", "typicalMa": 15},
  ppins=pins_inline(V5, GND, P("SIG", "gpio", "out", v=5)), ma=15, mass=60,
  mistakes=["Reversing flow direction (one-way turbine)", "Counting pulses without the 7.5 * Q calibration factor", "Dry-running the bearings for long periods"])
D("tds-sensor", "TDS Water Quality Meter (MeterKit V1.0)", "sensor", "custom", [42, 32, 14], color="#1553A0",
  custom="TDS meter board with BNC probe socket, black probe cable stub, shielded probe excluded, 3-pin header VCC GND AO + trimpot",
  price=899, summary="Total-dissolved-solids meter board with temperature compensation and analog output — standard for hydroponics and drinking-water research.",
  params={"sensor": "tds", "typicalMa": 10}, ppins=AO3(), ma=10, mass=25,
  mistakes=["Forgetting temperature compensation (readings drift)", "Submerging the electronics (probe only!)", "Storing the probe dry instead of in storage solution"])
D("ph-4502c", "PH-4502C pH Meter Module", "sensor", "custom", [52, 32, 14], color="#1553A0",
  custom="Blue pH board 50x30 with BNC connector, 2 trimpots (pH-cal + temp), screw terminal power, 3-pin output header + probe cable stub",
  price=1199, summary="Classic pH-4502C interface board converting a glass pH probe to an analog voltage with calibration trimpots.",
  params={"sensor": "ph", "typicalMa": 5}, ppins=pins_edge(V5, GND, AO("PO"), DO("DO")), ma=5, mass=30,
  mistakes=["Forgetting the 2.5 V midpoint (pH 7) when converting voltage", "Letting the probe dry out (keep in KCl storage solution)", "Calibrating with only one buffer solution"])
D("turbidity-sensor", "Turbidity Sensor Module", "sensor", "custom", [40, 30, 16], color="#1553A0",
  custom="Analog turbidity board with probe cable + 3-pin header + trimpot; black probe stub with optical window excluded",
  price=1299, summary="Optical turbidity module measuring suspended-particle cloudiness (NTU-proxy) for aquaculture and water-quality research.",
  params={"sensor": "turbidity", "typicalMa": 20}, ppins=AO3(), ma=20, mass=20,
  mistakes=["Bubbles on the optical window reading as turbidity", "Using clear instead of amber tubing (ambient light leaks)", "Skipping calibration against formazin/NTU standards"])
D("ec-conductivity-probe", "EC / Conductivity Probe (K1.0)", "sensor", "custom", [40, 28, 14], color="#1553A0",
  custom="Conductivity interface board with 2-pin graphite-probe connector, 3-pin header VCC GND AO, trimpot + probe stub",
  price=1099, summary="Electrical-conductivity (EC/salinity) probe interface for nutrient-dosing and soil-salinity experiments.",
  params={"sensor": "ec", "typicalMa": 10}, ppins=AO3(), ma=10, mass=20,
  mistakes=["Polarising the probe with DC (use AC excitation)", "Mixing up EC (mS/cm) and TDS (ppm) scales", "Scratching the platinum-black coating"])
D("dissolved-oxygen-probe", "Dissolved Oxygen Sensor Module", "sensor", "custom", [45, 32, 16], color="#1553A0",
  custom="DO interface board with probe connector + temp comp + VCC GND AO header + trimpot",
  price=5999, summary="Galvanic dissolved-oxygen probe interface reporting DO in mg/L — used in aquaculture, fermentation and environmental labs.",
  params={"sensor": "do", "typicalMa": 10}, ppins=AO3(), ma=10, mass=40,
  mistakes=["Polarisation time: DO cells need 10+ min warm-up", "Filling solution evaporation between sessions", "Reading salinity-compensated DO in freshwater formulas"])
D("orp-probe", "ORP Redox Probe Module", "sensor", "custom", [40, 28, 14], color="#1553A0",
  custom="ORP interface board with BNC probe connector + VCC GND AO header + trimpot",
  price=3999, summary="Oxidation-reduction-potential (ORP, mV) probe interface for water-treatment and hydroponics research.",
  params={"sensor": "orp", "typicalMa": 5}, ppins=AO3(), ma=5, mass=25,
  mistakes=["Confusing ORP sign conventions", "Skipping Zobell solution verification", "Grounding loops with other immersed probes"])
D("capacitive-soil-v2", "Capacitive Soil Moisture Sensor v1.2", "sensor", "soil_probe", [98, 23, 8], color="#1553A0", price=129,
  summary="Corrosion-proof capacitive soil-moisture probe (the recommended replacement for resistive probes) with analog output.",
  params={"sensor": "soil_capacitive", "typicalMa": 5}, ppins=AO3(), ma=5, mass=15,
  mistakes=["Submerging past the guard line (PCB edge)", "Forgetting it reads soil around the whole blade (volume average)", "Not per-soil calibration for accurate % readings"])
D("float-switch", "Vertical Float Level Switch", "sensor", "custom", [60, 26, 26], color="#1A1A1A",
  custom="Black plastic float ring on a vertical stem with cable; floats up/down to close a reed contact",
  price=99, summary="Vertical magnetic float switch for tank-level detection — closes a reed contact when the liquid level rises past the float.",
  params={"sensor": "float", "digital": True, "typicalMa": 0},
  ppins=pins_inline(P("SW1", "gpio", "in", v=5), P("SW2", "gpio", "in", v=5)), mass=25,
  mistakes=["Mounting horizontally when rated vertical-only", "Switching mains directly through the reed contact", "Underestimating minimum specific gravity requirement"])
D("water-pressure-0-5mpa", "Water Pressure Transducer 0.5 MPa", "sensor", "custom", [50, 30, 30], color="#1A4B8C",
  custom="Stainless cylindrical pressure transducer with threaded fitting + hex nut + 3-wire cable exit (VCC GND OUT)",
  price=749, summary="0-0.5 MPa piezoresistive pressure transducer (0.5-4.5 V output) for pipe/tank pressure logging in irrigation research.",
  params={"sensor": "pressure_05mpa", "typicalMa": 10},
  ppins=pins_inline(V5, GND, P("OUT", "analog_out", "out", v=5)), ma=10, mass=80,
  mistakes=["Confusing gauge vs absolute reference", "Reading below 0.5 V idle (wiring fault not pressure)", "Teflon-taping past the thread shoulder"])
D("mlx90614", "MLX90614 IR Thermometer (GY-906)", "sensor", "custom", [24, 18, 10], color="#1553A0",
  custom="Small purple breakout with 8mm metal TO-can IR thermometer + 4-pin I2C header + 2 tiny mounting holes",
  price=599, summary="Non-contact IR thermometer (MLX90614, ±0.5 C) over I2C for object-surface and body-temperature projects.",
  params={"sensor": "mlx90614", "interface": "i2c", "typicalMa": 1.5}, ppins=I2C4_33(), ma=1.5, mass=3,
  mistakes=["Pointing at shiny metal (emissivity!)", "Expecting room readings to match ambient after holding it", "Reading both addresses when using 0x5A default"])
# — temperature / humidity breakouts (research-grade) —
TH = [
    ("sht31",  "SHT31 Temp & Humidity Breakout",  "SHT31",  599, "Sensirion SHT31-D high-accuracy (±0.2 C / ±2% RH) sensor over I2C — the research-grade climate sensor."),
    ("sht40",  "SHT40 Temp & Humidity Breakout",  "SHT40",  699, "Sensirion SHT40 next-generation I2C temperature/humidity sensor with ±0.1 C typical accuracy."),
    ("htu21d", "HTU21D Temp & Humidity Breakout", "HTU21D", 499, "Measurement Specialties HTU21D I2C humidity sensor — the classic Adafruit/SparkFun climate breakout."),
    ("si7021", "Si7021 Temp & Humidity Breakout", "Si7021", 449, "Silicon Labs Si702I2C temperature/humidity sensor with factory-calibrated coefficients — popular in weather nodes."),
    ("aht20",  "AHT20 Temp & Humidity Breakout",  "AHT20",  199, "Aosong AHT20 I2C sensor — the budget precision replacement for DHT22 in soil/mushroom-farm builds."),
    ("am2320", "AM2320 Temp & Humidity Sensor",   "AM2320", 249, "Aosong AM2320 capacitive humidity sensor in a protective capsule with I2C + one-wire interfaces."),
]
for pid, name, mark, price, summ in TH:
    D(pid, name, "sensor", "i2c_sensor", [20, 16, 6], mark=mark, price=price, summary=summ,
      params={"sensor": pid, "interface": "i2c", "typicalMa": 1}, ppins=I2C4_33(), ma=1, mass=2,
      mistakes=["Powering Si7021/AHT20 at 5 V (3.3 V rated)", "Polling faster than the conversion time", "Handling AM2320's one-wire vs I2C pin mapping"])
D("ntc-thermistor-ky013", "NTC Thermistor Module (KY-013)", "sensor", "sensor_board", [30, 16, 10], price=49,
  summary="10 kOhm NTC thermistor on a compact analog module — the temperature sensor from every 37-in-1 kit.",
  params={"sensor": "ntc10k", "typicalMa": 0.5}, ppins=pins_edge(V5, GND, P("A", "adc", "out", v=5)), ma=0.5, mass=3,
  mistakes=["Using the Beta equation instead of the full Steinhart-Hart", "Self-heating from continuous powering", "Ignoring module resistor divider tolerance"])
# — RTC modules (every data-logger needs one) —
for pid, name, mark, price in [
    ("ds3231", "DS3231 RTC Module (ZN-02)", "DS3231", 149),
    ("ds1307", "DS1307 RTC Module (Tiny)",  "DS1307",  99),
    ("pcf8563", "PCF8563 RTC Module (Tiny)", "8563",   79),
]:
    D(pid, name, "sensor", "custom", [38, 24, 12], color="#1553A0", mark=mark,
      custom="Small blue RTC board with crystal + coin-cell holder (CR2032, 20mm) + 4-5 pin I2C header + DS3231 chip with metal TCXO can",
      price=price, summary=f"Real-time-clock module ({mark}) with battery backup and I2C interface — required in every offline data-logger build.",
      params={"sensor": pid, "interface": "i2c", "typicalMa": 1}, ppins=I2C4(), ma=1, mass=10,
      mistakes=["Forgetting SRAM/battery on DS1307 dies below 4.5 V VCC (use the Bat pin)", "Ignoring DS3231 aging-offset when chasing seconds-per-month accuracy", "Leaving coin cells in backwards polarity long-term"])
# — light / UV / color / spectral sensors —
LIGHT = [
    ("tsl2561",  "TSL2561 Digital Luminosity Sensor", "TSL2561", 599, "Broadband + IR photodiode lux sensor over I2C (16M:1 dynamic range) — the classic Adafruit light-logging breakout."),
    ("tsl2591",  "TSL2591 High-Dynamic-Range Lux Sensor", "TSL2591", 699, "Very-wide-range (600M:1) digital light sensor with IR and full-spectrum channels over I2C."),
    ("veml7700", "VEML7700 Precision Lux Sensor", "VEML7700", 549, "Vishay VEML7700 ambient-light sensor (0-120 klux, lux-accurate) over I2C with built-in compensation."),
    ("veml6070", "VEML6070 UV-A Light Sensor", "VEML6070", 499, "UV-A (320-410 nm) digital sensor with I2C output for UV-index tracking projects."),
    ("guva-s12sd", "GUVA-S12SD UV-B Sensor Module", "S12SD", 349, "Analog UV-B sensor module converting 240-370 nm intensity into a proportional voltage."),
    ("tcs34725", "TCS34725 Color Sensor (RGB + Clear)", "TCS3472", 599, "RGB + clear-channel digital color sensor over I2C with IR-blocking filter — the standard color-detection breakout."),
    ("apds9960", "APDS-9960 Proximity / Gesture / RGB", "APDS9960", 499, "Gesture, proximity, ambient-light and RGB sensor over I2C — the Pixel-style gesture breakout."),
    ("as7262",  "AS7262 6-Channel Visible Spectral Sensor", "AS7262", 2499, "6-band visible spectrometer (450-650 nm) over I2C with dual serial interfaces for colour-science projects."),
    ("as7341",  "AS7341 11-Channel Spectral Sensor", "AS7341", 2799, "11-channel visible+NIR spectral sensor over I2C — used in plant/food-quality research prototypes."),
    ("vcnl4040", "VCNL4040 Proximity + Ambient Light Sensor", "VCNL4040", 449, "Combo proximity (20 cm) and ambient-light sensor with I2C interface — popular for touchless interfaces."),
]
for pid, name, mark, price, summ in LIGHT:
    D(pid, name, "sensor", "i2c_sensor", [20, 16, 6], mark=mark, price=price, summary=summ,
      params={"sensor": pid, "interface": "i2c", "typicalMa": 1}, ppins=I2C4_33(), ma=1, mass=2,
      mistakes=["Covering the aperture with enclosure plastic (spectral shift)", "Mixing up interrupt/threshold registers", "Expecting sun-accurate lux without gain config"])
D("tcs3200", "TCS3200 / TCS230 Color Sensor", "sensor", "custom", [36, 32, 12], color="#1553A0",
  custom="White PCB 36x32 with TCS3200 chip (8x8 photodiode grid, white label square) + 4 white LEDs + 10-pin dual header",
  price=349, summary="Frequency-output RGB color identification sensor with selectable photodiode filters and white onboard LEDs.",
  params={"sensor": "tcs3200", "interface": "frequency", "typicalMa": 10},
  ppins=pins_edge(V5, GND, P("S0", "gpio", "in", v=5), P("S1", "gpio", "in", v=5),
                  P("S2", "gpio", "in", v=5), P("S3", "gpio", "in", v=5), P("OUT", "gpio", "out", v=5)),
  ma=10, mass=8,
  mistakes=["Calibrating at one lighting condition and expecting it everywhere", "Wrong S0/S1 output-scaling (frequency too fast for the MCU)", "Measuring glossy surfaces at an angle"])
# — precision pressure / barometer upgrades —
for pid, name, mark, price, summ in [
    ("bmp388", "BMP388 Precision Barometer", "BMP388", 499, "Bosch BMP388 barometric pressure sensor with ±0.5 m altitude noise — drone altimeters and indoor localisation."),
    ("dps310", "DPS310 Precision Barometric Sensor", "DPS310", 549, "Infineon DPS310 high-precision pressure sensor with internal compensation over I2C/SPI."),
    ("ms5611", "MS5611 Barometric Pressure Sensor (GY-63)", "MS5611", 649, "Measurement Specialties MS5611 10 cm-resolution barometer — the drone/vertical-tracking research favourite."),
]:
    D(pid, name, "sensor", "i2c_sensor", [22, 16, 7], mark=mark, price=price, summary=summ,
      params={"sensor": pid, "interface": "i2c", "typicalMa": 1}, ppins=I2C4_33(), ma=1, mass=2,
      mistakes=["Forgetting temperature must be read first for compensation", "Overlooking first-order vs second-order conversion", "Mounting next to ESCs/motors (pressure + heat noise)"])
D("mpx5010", "MPX5010 Differential Pressure Sensor", "sensor", "custom", [36, 30, 22], color="#1553A0",
  custom="NXP MPX5010 square black sensor body with two vertical brass nozzle ports + small carrier PCB with 3-pin header",
  price=899, summary="±10 kPa differential pressure sensor with analog output — used in spirometry/breath research and filter-clog detection.",
  params={"sensor": "mpx5010", "typicalMa": 10},
  ppins=pins_edge(V5, GND, P("VOUT", "analog_out", "out", v=5)), ma=10, mass=15,
  mistakes=["Swapping the pressure/vacuum ports", "Reading ratiometric output with an unregulated supply", "Ignoring zero-offset drift over temperature"])
D("mcp9808", "MCP9808 Precision Temp Sensor", "sensor", "i2c_sensor", [20, 16, 6], mark="MCP9808", price=299,
  summary="Microchip MCP9808 (±0.25 C typical) I2C temperature sensor with alert output — lab-grade ambient measurement.",
  params={"sensor": "mcp9808", "interface": "i2c", "typicalMa": 0.3}, ppins=I2C4_33(), ma=0.3, mass=2,
  mistakes=["Ignoring the 13-bit signed temperature format", "Tying ALERT low instead of open-drain", "Reading tA vs tCRIT registers wrongly"])
D("si1145", "Si1145 UV Index / Proximity Sensor", "sensor", "i2c_sensor", [20, 16, 6], mark="Si1145", price=649,
  summary="Si1145 digital UV-index, IR and visible-light sensor over I2C — one-chip sunlight monitoring for wearables.",
  params={"sensor": "si1145", "interface": "i2c", "typicalMa": 10}, ppins=I2C4_33(), ma=10, mass=2,
  mistakes=["Expecting true UV-B measurement (it estimates UV index)", "Not initing the measurement loop before reading", "Covering the IR LED port on prox mode"])


# ═════════════════════════════════════════════════════════════════════════════
# SECTION B — Motion / IMU, proximity & ranging, biometric, sound, current
#             and miscellaneous input sensors  (58)
# ═════════════════════════════════════════════════════════════════════════════

IMU = [
    ("mpu9250", "MPU9250 9-Axis IMU (GY-9250)", "MPU9250", 499, "MPU6050 plus AK8963 magnetometer: accel + gyro + compass over I2C — the standard 9-DOF upgrade."),
    ("bno055",  "BNO055 9-DOF Fusion IMU (GY-BNO055)", "BNO055", 1499, "Bosch BNO055 with onboard sensor fusion: absolute orientation (quaternion + Euler) over I2C/UART — robotics-grade heading without filter code."),
    ("adxl335", "ADXL335 Analog 3-Axis Accelerometer (GY-61)", "ADXL335", 199, "Analog ±3 g accelerometer breakout — the simplest tilt/vibration input, three ratiometric outputs."),
    ("adxl345", "ADXL345 Digital 3-Axis Accelerometer (GY-291)", "ADXL345", 249, "Digital ±16 g accelerometer over I2C/SPI with activity/tap interrupts — tap detection standard."),
    ("hmc5883l", "HMC5883L 3-Axis Magnetometer (GY-273)", "HMC5883", 249, "Classic 1-2 gauss Honeywell compass chip over I2C (superseded by QMC5883L on new boards)."),
    ("qmc5883l", "QMC5883L 3-Axis Magnetometer (GY-271)", "QMC5883L", 199, "The HMC5883L-compatible magnetometer actually shipped on current compass boards — different I2C address and register map."),
    ("lis3dh",  "LIS3DH 3-Axis Accelerometer", "LIS3DH", 349, "ST ultra-low-power ±2-16 g accelerometer over I2C/SPI with FIFO — the wearable/coin-cell motion sensor."),
    ("lsm6ds3", "LSM6DS3 6-Axis IMU (Nano 33 IoT style)", "LSM6DS3", 399, "Accel + gyro combo with embedded pedometer and FIFO over I2C — Arduino Nano 33 IoT's motion chip."),
    ("icm-20948", "ICM-20948 9-Axis IMU (GY-9250 successor)", "ICM-20948", 599, "InvenSense 9-axis IMU with DMP support over I2C — the modern MPU9250 replacement."),
    ("l3g4200d", "L3G4200D 3-Axis Gyroscope (GY-50)", "L3G4200D", 299, "Standalone ±250-2000 dps digital gyroscope over I2C — used in balancing experiments before IMU combos got cheap."),
    ("bmi160",  "BMI160 6-Axis Inertial Sensor", "BMI160", 399, "Bosch BMI160 low-noise accel + gyro with interrupts over I2C/SPI — step counters and drone attitude."),
]
for pid, name, mark, price, summ in IMU:
    D(pid, name, "sensor", "gy521", [24, 16, 9], mark=mark, price=price, summary=summ,
      params={"sensor": pid, "interface": "i2c", "typicalMa": 4}, ppins=I2C4(), ma=4, mass=3,
      mistakes=["Skipping gyro calibration at boot (zero-rate drift)", "5 V on 3.3 V-only chips without a level-shifted board", "Reading raw magnetometer without soft/hard-iron calibration"])

D("tilt-sw520d", "Tilt Ball Switch Module (KY-020)", "sensor", "sensor_board", [30, 16, 10], price=39,
  summary="Metal ball tilt switch with digital output — the simplest tilt/tip-over detector from the 37-in-1 kits.",
  params={"sensor": "tilt", "digital": True, "typicalMa": 1}, ppins=DO3(), ma=1, mass=4,
  mistakes=["Expecting clean digital edges (bouncing contacts — debounce!)", "Mounting without knowing the switch orientation", "Using as a vibration sensor (it is not)"])
D("vibration-sw420", "Vibration Sensor Module (SW-420)", "sensor", "sensor_board", [32, 16, 10], price=59,
  summary="SW-420 spring vibration switch with comparator digital output for knock/machine-health detection.",
  params={"sensor": "vibration", "digital": True, "typicalMa": 15}, ppins=AO4(), ma=15, mass=6,
  mistakes=["Trimpot threshold too sensitive (noise triggers)", "Expecting calibrated mm/s vibration values", "Mounting on foam isolation pads"])

RANGE = [
    ("vl53l1x", "VL53L1X Long-Range ToF Distance Sensor", "VL53L1X", 899, "ST time-of-flight ranger good to ~4 m with multi-object detection over I2C — the upgrade from VL53L0X."),
    ("vl6180x", "VL6180X ToF + Ambient Light Sensor", "VL6180", 699, "ST ToF ranging (0-10 cm, mm-accurate) with built-in ambient light sensor over I2C — short-range precision."),
]
for pid, name, mark, price, summ in RANGE:
    D(pid, name, "sensor", "tof", [18, 14, 6], mark=mark, price=price, summary=summ,
      params={"sensor": pid, "interface": "i2c", "typicalMa": 20}, ppins=I2C4_33(), ma=20, mass=2,
      mistakes=["Aiming through transparent plastic covers (ToF fails)", "Ignoring cross-talk calibration in tight enclosures", "Exceeding the inter-measurement period timing budget"])
D("gp2y0a21yk", "Sharp GP2Y0A21YK IR Distance Sensor", "sensor", "custom", [29, 13, 15], color="#1553A0",
  custom="Sharp IR sensor: narrow black plastic body 29x13x13 with round lens window on front + 3-pin JST connector at back",
  price=699, summary="Sharp analog IR distance sensor (10-80 cm) with a voltage slope output — a rugged alternative to ToF in bright light.",
  params={"sensor": "gp2y0a21", "typicalMa": 30},
  ppins=pins_inline(P("VCC", "power", "power", v=5, rail="5V"), GND, P("VO", "analog_out", "out", v=5)), ma=30, mass=5,
  mistakes=["Non-linear output — use the model curve, not a linear map", "Reading during the 38 ms post-measurement recovery", "Powering from a noisy rail without 10 uF+ bulk cap"])
D("jsn-sr04t", "JSN-SR04T Waterproof Ultrasonic Sensor", "sensor", "custom", [46, 30, 20], color="#1A1A1A",
  custom="Ultrasonic transducer on 30cm cable with black control PCB: single sealed probe head + 5-pin header board",
  price=399, summary="Waterproof integrated-transducer ultrasonic ranger (20-600 cm) for tank-level and outdoor distance monitoring.",
  params={"sensor": "jsn-sr04t", "typicalMa": 15},
  ppins=pins_edge(V5, GND, P("TRIG", "gpio", "in", v=5), P("ECHO", "gpio", "out", v=5)), ma=15, mass=45,
  mistakes=["Expecting HC-SR04 accuracy below 20 cm (blind zone)", "Using 3.3 V logic on a 5 V ECHO without a divider", "Single-transducer mode needs mode pins strapped"])
D("us-100", "US-100 Ultrasonic Distance Sensor", "sensor", "custom", [46, 20, 16], color="#1553A0",
  custom="Blue-green PCB 45x20 with two silver transducer cans + 5-pin header VCC GND TRIG ECHO RX",
  price=149, summary="HC-SR04-compatible ultrasonic ranger with a serial mode and built-in temperature compensation for better accuracy.",
  params={"sensor": "us100", "typicalMa": 10},
  ppins=pins_edge(V5, GND, P("TRIG", "gpio", "in", v=5), P("ECHO", "gpio", "out", v=5)), ma=10, mass=10,
  mistakes=["Leaving mode jumper in the wrong position (pulse vs UART)", "Trusting readings below 2 cm", "Mixing 3.3/5 V operation mid-project"])
D("e18-d80nk", "E18-D80NK IR Photoelectric Sensor", "sensor", "custom", [50, 32, 32], color="#1A1A1A",
  custom="Cylindrical black IR proximity sensor head (32mm dia) with adjustable bracket + 20cm cable, NPN output",
  price=549, summary="Adjustable 3-80 cm reflective IR industrial-style sensor with NPN digital output — robot docking and conveyor detection.",
  params={"sensor": "e18d80nk", "digital": True, "typicalMa": 25},
  ppins=pins_inline(P("V+", "power", "power", v=12, rail="VIN"), GND, P("OUT", "gpio", "out", v=5)), ma=25, mass=60,
  mistakes=["NPN output needs a pull-up (open collector)", "Sensitivity ring turning freely and losing set-point", "Browning out the 12 V rail with many sensors"])
D("rcwl-0516", "RCWL-0516 Microwave Radar Sensor", "sensor", "custom", [31, 20, 10], color="#1553A0",
  custom="Small teal PCB with RCWL-9196 microwave chip + patch antenna pattern on reverse + 5-pin header + tiny pot",
  price=79, summary="Doppler radar motion detector (5-7 m) that senses through plastic/wood — a popular PIR alternative that ignores ambient temperature.",
  params={"sensor": "rcwl0516", "digital": True, "typicalMa": 3},
  ppins=pins_edge(V5, GND, DO("OUT"), P("VIN", "power", "power", v=12, rail="VIN")), ma=3, mass=5,
  mistakes=["Expecting distance or speed data (binary only)", "Mounting behind metal (blocks the RF)", "Not shielding from fan/AC movement it will detect"])
D("am312-pir", "AM312 Mini PIR Motion Sensor", "sensor", "pir", [13, 13, 15], price=89,
  summary="Tiny 3.3 V digital PIR motion sensor for battery projects — the low-current alternative to HC-SR501.",
  params={"sensor": "am312", "digital": True, "typicalMa": 0.1}, ppins=DO3(), ma=0.1, mass=3,
  mistakes=["Fixed 2 s output pulse (no trimpots)", "Warm-up period ignored (~30 s)", "Mounting near radio antennas (RF false triggers)"])
D("ld2410-mmwave", "HLK-LD2410 24 GHz mmWave Presence Sensor", "sensor", "custom", [22, 22, 7], color="#1553A0",
  custom="Small square PCB with LD2410 radar module + gold patch antenna + 5-pin header + 1 LED",
  price=299, summary="24 GHz mmWave human-presence sensor (stationary-people detection via UART/Bluetooth) — the Home Assistant presence standard.",
  params={"sensor": "ld2410", "interface": "uart", "typicalMa": 80},
  ppins=pins_edge(V5, GND, TX(), RX(), P("OUT", "gpio", "out", v=3.3)), ma=80, mass=5,
  mistakes=["Assuming OUT pin = engineering mode data (use UART)", "Ceiling-mount without angle config", "Fans/pets triggering the far gates"])
D("hb100-radar", "HB100 10.5 GHz Doppler Radar Module", "sensor", "custom", [40, 35, 10], color="#1553A0",
  custom="Flat PCB with HB100 metal can radar + 3-pin IF output header + patch antennas both sides",
  price=349, summary="X-band Doppler radar module with analog IF output for speed measurement (rain/vehicle labs and motion experiments).",
  params={"sensor": "hb100", "interface": "analog_if", "typicalMa": 30},
  ppins=pins_edge(V5, GND, P("IF", "analog_out", "out", v=5)), ma=30, mass=15,
  mistakes=["Reading the IF directly (needs op-amp + FFT)", "Powering ripple flooding the Doppler signal", "Breaking antenna-side solder joints on the metal can"])
D("tfmini-plus", "TFmini Plus LiDAR Module", "sensor", "custom", [43, 19, 16], color="#1A1A1A",
  custom="Black rectangular LiDAR module 42x17x14 with glass emitter/receiver windows + 5-pin JST + back label",
  price=1699, summary="Industrial ToF LiDAR (0.1-12 m, cm-accurate) over UART/I2C for robot obstacle sensing — much tougher than ToF breakouts.",
  params={"sensor": "tfmini", "interface": "uart", "typicalMa": 140},
  ppins=UART4(3.3), ma=140, mass=15,
  mistakes=["5 V-only UART models vs 3.3 V logic", "Confusing standard vs mini frame formats", "Dirty window reducing range to half"])
D("rplidar-a1", "RPLidar A1 360° Laser Scanner", "sensor", "custom", [76, 76, 42], color="#1A1A1A",
  custom="Round black 360-degree LiDAR: cylindrical body on square base with spinning optics + micro-USB port on base",
  price=8999, summary="Low-cost 360° laser scanner (12 m, 8 k samples/s) over UART — the research entry point for SLAM and mapping robots.",
  params={"sensor": "rplidar", "interface": "uart", "typicalMa": 400},
  ppins=UART4(5), ma=400, mass=190,
  mistakes=["Powering the motor and logic from separate noisy rails", "Forgetting the motor PWM speed control pin", "Mounting without 100 mm clearance from walls (blind ring)"])
D("amg8833", "AMG8833 8x8 Thermal Camera (Grid-EYE)", "sensor", "custom", [18, 18, 10], color="#1553A0",
  custom="Small square purple board with metal-cased AMG8833 8x8 thermal array + 4-pin I2C header",
  price=2499, summary="Panasonic Grid-EYE 8x8 IR thermal array (±2.5 C, 10 Hz) over I2C — human-detection heat maps for occupancy research.",
  params={"sensor": "amg8833", "interface": "i2c", "typicalMa": 10},
  ppins=I2C4_33(), ma=10, mass=3,
  mistakes=["Initial 15 min thermal stabilisation ignored", "Interpolating 8x8 to '64 pixels of truth'", "Measuring through glass (IR blocked)"])
D("mlx90640", "MLX90640 32x24 Thermal Camera", "sensor", "custom", [26, 22, 12], color="#1553A0",
  custom="Melexis 32x24 thermal camera board: metal-capped sensor + 4-pin I2C + 2 mounting tabs",
  price=6499, summary="Melexis MLX90640 far-IR 32x24 array with refresh up to 64 Hz — the standard research low-cost thermal imager.",
  params={"sensor": "mlx90640", "interface": "i2c", "typicalMa": 30},
  ppins=I2C4_33(), ma=30, mass=5,
  mistakes=["Underestimating I2C bandwidth (needs 400 kHz+)", "Skipping per-device compensation data upload", "Expecting mobile-phone thermal sharpness"])

BIO = [
    ("max30102", "MAX30102 Pulse Oximeter & HR Sensor", "MAX30102", 499, "Red + IR optical pulse/SpO2 sensor with I2C — the standard biometric wearable front-end (heart rate and oxygen saturation)."),
    ("ad8232",   "AD8232 ECG Heart-Rate Module", "AD8232", 999, "Single-lead ECG analog front-end with 3-electrode cable — heart-rate and ECG waveform capture for health research."),
]
for pid, name, mark, price, summ in BIO:
    D(pid, name, "sensor", "custom", [30, 22, 10], color="#1553A0", mark=mark,
      custom=f"Small breakout with {mark} chip + 3-electrode cable header (or optical window for MAX30102) + I2C/analog header",
      price=price, summary=summ, params={"sensor": pid, "interface": "i2c_analog", "typicalMa": 20},
      ppins=I2C4_33(), ma=20, mass=5,
      mistakes=["Dry electrodes — use gel pads for ECG", "Motion artefacts on optical readings (filter!)", "Forgetting right-leg-drive considerations"])
D("gsr-sensor", "GSR Galvanic Skin Response Module", "sensor", "custom", [28, 20, 12], color="#1553A0",
  custom="Small GSR board with two finger electrodes + adjustable bias trimpot + analog 3-pin header",
  price=899, summary="Galvanic skin-response (electrodermal activity) module measuring sweat-linked conductance — stress/wearable research sensor.",
  params={"sensor": "gsr", "typicalMa": 5}, ppins=AO3(), ma=5, mass=6,
  mistakes=["Contact pressure changes reading more than arousal", "No gel/paste on dry electrodes", "Microvolt changes hidden by supply noise"])
D("pulse-sim? ", "", "", "", [], price=0, summary="", ) if False else None
SOUND = [
    ("max9814", "MAX9814 Electret Microphone AGC Module", "MAX9814", 349, "Auto-gain-control electret microphone amplifier with 40 dB fixed / 50/60 dB auto gain — clean audio capture for sound projects."),
    ("inmp441", "INMP441 I2S MEMS Microphone Module", "INMP441", 199, "Omni-directional I2S digital MEMS microphone with 24-bit data — ESP32 voice assistant and SPL metering favourite."),
    ("sph0645", "SPH0645 I2S MEMS Microphone", "SPH0645", 249, "Bottom-port I2S digital microphone — the Adafruit i2s mic for Raspberry Pi / ESP32 audio capture."),
]
for pid, name, mark, price, summ in SOUND:
    D(pid, name, "sensor", "custom", [22, 18, 8], color="#1553A0", mark=mark,
      custom=f"Small breakout with {mark} MEMS mic hole + 5-6 pin header (VCC GND SCK WS SD or analog out)",
      price=price, summary=summ, params={"sensor": pid, "interface": "i2s_analog", "typicalMa": 5},
      ppins=pins_edge(V33, GND, P("SCK", "gpio", "in", v=3.3), P("WS", "gpio", "in", v=3.3), P("SD", "gpio", "out", v=3.3)), ma=5, mass=3,
      mistakes=["I2S LR channel left/right confusion", "3.3 V only (5 V kills MEMS mics)", "Expecting dB SPL without calibration"])

CURRENT = [
    ("ina219",  "INA219 DC Current & Voltage Sensor", "INA219", 249, "I2C high-side current/voltage/power monitor (±3.2 A, 0.8 mA resolution) — the standard power-profiling breakout."),
    ("ina226",  "INA226 Precision Current Monitor", "INA226", 399, "High-precision I2C current/voltage monitor (36 V, 20-bit) with alert pin — battery and motor research instrumentation."),
    ("ina3221", "INA3221 3-Channel Current Monitor", "INA3221", 399, "Triple-channel I2C current/voltage monitor — Raspberry Pi robotics power-budget boards."),
    ("zmpt101b", "ZMPT101B AC Voltage Sensor Module", "ZMPT101", 199, "Precision voltage transformer module for 0-250 V AC mains measurement — smart-energy projects (isolation included)."),
    ("sct-013-030", "SCT-013-030 Non-Invasive Current Clamp", "SCT-013", 749, "30 A split-core current transformer with 1 V output — clip-on AC current sensing without breaking the wire."),
    ("pzem-004t", "PZEM-004T 100A Energy Meter Module", "PZEM-004", 999, "UART energy monitor measuring V, A, W, kWh with an external current transformer — whole-home power logging."),
    ("max17043", "MAX17043 LiPo Fuel Gauge", "MAX17043", 299, "I2C lithium battery state-of-charge gauge using ModelGauge — accurate % readings without Coulomb counting."),
]
for pid, name, mark, price, summ in CURRENT:
    if pid in ("ina219", "ina226", "ina3221", "max17043"):
        arch, bb, pp = "i2c_sensor", [26, 20, 8], I2C4_33()
    else:
        arch, bb, pp = "custom", [50, 28, 28], pins_edge(V5, GND, TX(5), RX(5))
    D(pid, name, "sensor", arch, bb, color="#1553A0", mark=mark,
      custom="AC sensor module: PCB with blue CT terminal or clamp lead + UART/analog header" if arch == "custom" else None,
      price=price, summary=summ, params={"sensor": pid, "interface": "i2c_uart", "typicalMa": 10},
      ppins=pp, ma=10, mass=15,
      mistakes=["Shunt/burden resistor orientation for clamps", "Sharing ZMPT/PZEM grounds with MCU incorrectly (isolation!)", "INA calibration register assumptions"])
D("reed-switch-module", "Reed Switch Module (KY-025)", "sensor", "sensor_board", [30, 16, 10], price=49,
  summary="Magnetic reed switch with digital + analog outputs — door/window open detection and magnet speed sensors.",
  params={"sensor": "reed", "digital": True, "typicalMa": 5}, ppins=AO4(), ma=5, mass=4,
  mistakes=["Debounce (reed contacts bounce)", "Glass tube cracking at the leads (strain relief!)", "Weak magnets beyond 15 mm"])
D("lj12a3-inductive", "LJ12A3-4-Z/BX Inductive Proximity Switch", "sensor", "custom", [60, 18, 18], color="#1A1A1A",
  custom="Threaded cylindrical metal inductive sensor (M12) with hex nut + 3-wire cable out the back + orange LED ring on face",
  price=249, summary="NPN-NO inductive metal-detection switch (4 mm) — 3D-printer bed leveling and metal-part counting.",
  params={"sensor": "lj12a3", "digital": True, "typicalMa": 15},
  ppins=pins_inline(P("V+", "power", "power", v=12, rail="VIN"), GND, P("OUT", "gpio", "out", v=5)), ma=15, mass=40,
  mistakes=["NPN open-collector needs a pull-up", "Only detects metal (not plastic!)", "12 V supply required on 6-36 V models"])
D("anemometer-3cup", "Three-Cup Anemometer", "sensor", "custom", [60, 60, 100], color="#1A1A1A",
  custom="3-cup rotating anemometer on a mast: three hemispherical cups on radial arms + hall/pulse output cable",
  price=1499, summary="Cup-type wind-speed sensor with pulse output for weather-station and wind-energy research deployments.",
  params={"sensor": "anemometer", "interface": "pulse", "typicalMa": 10},
  ppins=pins_inline(V5, GND, P("SIG", "gpio", "out", v=5)), mass=150,
  mistakes=["Assuming the same pulse-per-m/s constant across models", "Bearing icing/salt in outdoor use", "Mounting below roof turbulence layer"])
D("rain-gauge-tipping", "Tipping-Bucket Rain Gauge", "sensor", "custom", [160, 160, 120], color="#1A1A1A",
  custom="Square rain gauge body with funnel top + tipping bucket mechanism visible through base + reed pulse cable",
  price=2499, summary="Tipping-bucket rain gauge (0.2-0.5 mm per tip) with reed-switch pulses — station-grade rainfall measurement.",
  params={"sensor": "raingauge", "interface": "pulse", "typicalMa": 0},
  ppins=pins_inline(P("SW1", "gpio", "in", v=5), P("SW2", "gpio", "in", v=5)), mass=400,
  mistakes=["Not leveling the base (misses tips)", "Debounce: one tip can bounce multiple reed closures", "Leaves blocking the funnel filter"])
D("max6675-thermocouple", "MAX6675 K-Type Thermocouple Module", "sensor", "custom", [32, 26, 12], color="#1553A0",
  custom="Small board with MAX6675 chip + 2-pin screw terminal for K-probe + 5-pin header VCC GND SCK CS SO",
  price=349, summary="K-type thermocouple interface with built-in cold-junction compensation (0-1024 C) over SPI — kilns, extruders, flames.",
  params={"sensor": "max6675", "interface": "spi", "typicalMa": 1},
  ppins=pins_edge(V5, GND, P("SCK", "spi", "in", v=5), P("CS", "gpio", "in", v=5), P("SO", "spi", "out", v=5)), ma=1, mass=8,
  mistakes=["Reading only 12 bits then mis-shifting the last dummy bit", "Extending probe wires with non-K-compensated cable", "Reverse probe polarity"])
D("max31865-rtd", "MAX31865 PT100 RTD Module", "sensor", "custom", [32, 26, 12], color="#1553A0",
  custom="MAX31865 RTD-to-digital board with 2/3/4-wire screw terminal + SPI header + reference resistor",
  price=799, summary="PT100/PT1000 platinum RTD interface (±0.5 C, -200-850 C) over SPI — precision process-temperature research.",
  params={"sensor": "max31865", "interface": "spi", "typicalMa": 1},
  ppins=pins_edge(V5, GND, P("SCK", "spi", "in", v=5), P("CS", "gpio", "in", v=5), P("SO", "spi", "out", v=5), P("SI", "spi", "in", v=5)), ma=1, mass=8,
  mistakes=["Wrong reference resistor for PT100 vs PT1000", "2-wire vs 4-wire jumper config", "Ignoring fault-status registers"])
D("pn532-nfc", "PN532 NFC/RFID Module (V3)", "sensor", "custom", [43, 41, 12], color="#1553A0",
  custom="Purple PN532 board with 4-mode DIP switch (I2C/SPI/HSU) + big coil antenna + 8-pin header",
  price=899, summary="13.56 MHz NFC controller supporting I2C/SPI/HSU plus card emulation and P2P — the research NFC workhorse.",
  params={"sensor": "pn532", "interface": "i2c_spi_uart", "typicalMa": 40},
  ppins=pins_edge(V5, GND, *I2C(5), P("IRQ", "gpio", "out", v=5), P("RST", "gpio", "in", v=5)), ma=40, mass=12,
  mistakes=["DIP switch not matching the software bus", "3.3 V logic with 5 V boards (V3 has level jumpers)", "Field strength drops inside metal enclosures"])
D("rdm6300-rfid", "RDM6300 125 kHz RFID Reader", "sensor", "custom", [40, 32, 8], color="#1553A0",
  custom="Small red PCB with EM4100 reader chip + coil antenna + 4-pin UART header + external antenna pads",
  price=299, summary="125 kHz EM4100 tag reader over UART — animal-ID, access-control and vintage-school attendance projects.",
  params={"sensor": "rdm6300", "interface": "uart", "typicalMa": 50},
  ppins=UART4(), ma=50, mass=8,
  mistakes=["Antenna too small for the read range needed", "TTL levels are 3.3 V on some clones", "Reading card data frames with wrong checksum handling"])
D("slide-pot-10k", "Slide Potentiometer 10kOhm Module", "sensor", "custom", [75, 26, 16], color="#1A1A1A",
  custom="60mm slide potentiometer on mounting bracket: black track + finger knob + 3-pin header (VCC GND SIG)",
  price=149, summary="60 mm travel slide potentiometer with linear 10 k track — mixing-desk and robot-teaching interfaces.",
  params={"sensor": "slidepot", "typicalMa": 1},
  ppins=pins_inline(P("VCC", "power", "power", v=5, rail="5V"), GND, P("SIG", "adc", "out", v=5)), ma=1, mass=30,
  mistakes=["Wear spot mid-track on old units (noisy ADC)", "Mounting without cutout clearance for the slider", "Taper mismatch (linear vs logarithmic)"])
D("fsr-402", "FSR-402 Force Sensitive Resistor", "sensor", "custom", [50, 18, 3], color="#1A1A1A",
  custom="Flat force-sensitive resistor: round 12mm active pad on tail + 2-pin dupont",
  price=399, summary="Interlink FSR-402: resistance drops with applied force (0.1-10 kg) — grip pressure and seating-occupancy research.",
  params={"sensor": "fsr", "typicalMa": 0},
  ppins=pins_inline(P("A", "adc", "out", v=5), P("B", "ground", "power")), mass=3,
  mistakes=["No force-to-resistance calibration point exists per-unit (calibrate each!)", "Point loads (use a puck to spread force)", "Soldering directly to the tail instead of using clips"])
D("flex-sensor-22", "2.2-Inch Flex/Bend Sensor", "sensor", "custom", [56, 8, 3], color="#1A1A1A",
  custom="Thin flat flex sensor strip with carbon bend element + 2-pin header",
  price=349, summary="Spectra-symbol-style bend sensor whose resistance increases with flex angle — glove posture and hinge-angle research.",
  params={"sensor": "flex", "typicalMa": 0},
  ppins=pins_inline(P("A", "adc", "out", v=5), P("B", "ground", "power")), mass=3,
  mistakes=["Bending near the base (breaks the element)", "Forgetting a fixed series resistor divider", "Creep/drift over long bends"])
D("load-cell-5kg", "5 kg Load Cell (Half-Bridge)", "sensor", "custom", [60, 12, 12], color="#1A1A1A",
  custom="Aluminum bar load cell with 4 wire stubs + black strain-gauge patch + M4 mounting holes",
  price=249, summary="Aluminium half-bridge strain-gauge load cell (0-5 kg) — pairs with an HX711 for gram-accurate weighing.",
  params={"sensor": "loadcell5", "typicalMa": 0},
  ppins=pins_inline(P("E+", "power", "power", v=5, rail="5V"), P("E-", "ground", "power"), P("A+", "adc", "out", v=5), P("A-", "adc", "out", v=5)), mass=40,
  mistakes=["Mounting bolts over-torqued (zero drift)", "Half-bridge needs a complementary gauge for full output", "Torsion loads destroying accuracy"])
D("ttp229-16ch-touch", "TTP229 16-Channel Capacitive Touch Module", "sensor", "custom", [70, 30, 10], color="#1553A0",
  custom="Long touch board with 16 copper pads + TTP229 chip + 6-pin header + mode jumpers",
  price=199, summary="16-key capacitive touch panel with parallel or serial interface — touch keypads without mechanical switches.",
  params={"sensor": "ttp229", "digital": True, "typicalMa": 3},
  ppins=pins_edge(V5, GND, P("TP0", "gpio", "out", v=5), P("TP1", "gpio", "out", v=5), P("TP2", "gpio", "out", v=5), P("TP3", "gpio", "out", v=5)), ma=3, mass=10,
  mistakes=["Serial/parallel mode solder jumper", "Pads behind >3 mm plastic lose response", "Floating unused inputs causing false triggers"])
D("keypad-4x4", "4x4 Matrix Keypad", "sensor", "custom", [70, 62, 8], color="#1A1A1A",
  custom="4x4 membrane matrix keypad: 16 grey buttons + 8-pin ribbon tail",
  price=99, summary="16-key membrane matrix keypad (8-wire row/column) — pin codes, calculators and menu input on student control panels.",
  params={"sensor": "matrixkeypad", "typicalMa": 0},
  ppins=pins_edge(P("R1", "gpio", "in", v=5), P("R2", "gpio", "in", v=5), P("R3", "gpio", "in", v=5), P("R4", "gpio", "in", v=5),
                  P("C1", "gpio", "out", v=5), P("C2", "gpio", "out", v=5), P("C3", "gpio", "out", v=5), P("C4", "gpio", "out", v=5)), mass=15,
  mistakes=["Rows vs columns swapped in the scanning loop", "No pull-ups on unscanned lines (ghost keys)", "Ribbon reversed (pin 1 at the wrong end)"])
D("raspberry-pi-camera-v2", "Raspberry Pi Camera Module v2 (IMX219)", "sensor", "custom", [25, 24, 12], color="#1A4B8C",
  custom="Small green camera PCB with square lens module + 15-pin MIPI ribbon connector on the back",
  price=1899, summary="8 MP Sony IMX219 CSI camera — the standard Raspberry Pi vision sensor for research image pipelines.",
  params={"sensor": "imx219", "interface": "csi", "typicalMa": 250},
  ppins=pins_edge(P("CSI", "gpio", "io", v=3.3), GND), ma=250, mass=5,
  mistakes=["Ribbon inserted backwards / contact side flipped", "Long cables (>30 cm) without lane tuning", "Forgetting the 5 V rail current budget"])
D("sps30-dust", "Sensirion SPS30 PM Sensor", "sensor", "custom", [45, 45, 23], color="#1A1A1A",
  custom="Sensirion SPS30 rectangular metal-cased PM1/2.5/4/10 sensor with fan vents + 5-pin JST (UART/I2C)",
  price=3999, summary="Sensirion laser PM1/2.5/4/10 sensor over I2C/UART with 10-year lifetime — compact station-grade air-quality nodes.",
  params={"sensor": "sps30", "interface": "uart_i2c", "typicalMa": 60},
  ppins=pins_edge(V5, GND, TX(5), RX(5)), ma=60, mass=30,
  mistakes=["Clean-air purge requirement at startup", "5 V logic on the UART variant", "Mounting without vibration isolation (fan noise couples)"])


# ═════════════════════════════════════════════════════════════════════════════
# SECTION C — Actuators, motor drivers, relays, interface ICs, audio  (48)
# ═════════════════════════════════════════════════════════════════════════════

SERVOS = [
    ("mg90s-micro-servo", "MG90S Micro Metal Gear Servo 2kg", [23, 12.2, 29], 349, "Metal-geared 9 g micro servo (2 kg-cm) — the rugged version of the SG90 for camera gimbals and small grippers.", 13),
    ("ds3218-servo", "DS3218 20kg Digital Servo", [40, 20, 40.5], 899, "Waterproof 20 kg-cm digital servo for robot arms and combat robots — big torque at hobby prices.", 60),
    ("fs90r-continuous", "FS90R Micro Continuous Rotation Servo", [23, 12.2, 29], 329, "Continuous-rotation micro servo with speed + direction control — wheel drive for tiny rovers.", 13),
]
for pid, name, bb, price, summ, mass in SERVOS:
    D(pid, name, "actuator", "servo_large", bb, price=price, summary=summ,
      behavior="servo", params={"kind": "servo", "stallMa": 700 if "mg90" in pid else 2500, "continuous": "fs90r" in pid},
      ppins=pins_inline(P("VCC", "power", "power", v=5, rail="5V"), GND, P("SIG", "pwm", "in", v=5)), ma=150, mass=mass,
      mistakes=["Powering from the MCU 5 V pin (brownouts)", "Exceeding stall torque (stripped gears)", "150 us..2700 us vs 1000/2000 us pulse conventions"])
D("linear-actuator-100mm", "12 V Linear Actuator 100mm 900N", "actuator", "custom", [260, 40, 40], color="#1A1A1A",
  custom="Black+silver linear actuator: cylindrical body, extension rod with clevis, 2 wire leads; 4 mounting holes",
  price=3499, summary="12 V feedback-free linear actuator (100 mm stroke, 900 N) — automation, greenhouse vents and lab rigs.",
  behavior="dc_motor", params={"kind": "linear_actuator", "v": 12, "stallMa": 5000},
  ppins=pins_inline(P("M+", "motor_out", "power", v=12), P("M-", "motor_out", "power", v=12)), mass=700,
  mistakes=["No position feedback (add external sensor)", "Driving without an H-bridge (needs current both ways)", "Side loads bending the rod"])
D("nema23-stepper", "NEMA 23 Stepper Motor (57HS)", "actuator", "stepper_nema17", [57, 57, 78], price=1799,
  summary="NEMA 23 (57 mm) high-torque stepper for CNC gantries and large 3D-printer axes.",
  behavior="stepper", params={"stepDeg": 1.8, "phaseMa": 3000},
  ppins=pins_dual(P("A+", "motor_out", "power", v=12), P("A-", "motor_out", "power", v=12), P("B+", "motor_out", "power", v=12), P("B-", "motor_out", "power", v=12)), mass=1000,
  mistakes=["Wiring phase pairs wrong (motor just vibrates)", "Undersized driver for 3 A phases", "Missing case grounding (EMI)"])
MOTORS = [
    ("n20-micro-metal", "N20 Micro Metal Gearmotor 6V 200rpm", [25, 12, 18], 249, "Tiny metal-geared micro gearmotor with optional magnetic encoder — precision micro-robot drives.", 15),
    ("37d-gearmotor-encoder", "37D mm Gearmotor + Encoder 12V 150rpm", [70, 37, 37], 1899, "Premium 37 mm gearmotor with 64 CPR quadrature encoder — odometry-grade rover wheels.", 240),
    ("775-dc-motor", "775 DC Motor 12V 12000rpm", [67, 42, 42], 549, "High-speed 775 brushed motor for drills, blowers and high-power bench builds.", 350),
    ("130-dc-motor", "130 DC Motor 3-6V", [25, 20, 15], 59, "The classic 130-size hobby DC motor — fans, cars and intro-robotics kits.", 10),
]
for pid, name, bb, price, summ, mass in MOTORS:
    D(pid, name, "actuator", "custom", bb, color="#1A1A1A",
      custom="DC motor: silver/copper cylindrical motor body + output shaft + 2 solder tabs; (37D adds back encoder disc; N20 has gearbox front)",
      price=price, summary=summ, behavior="dc_motor", params={"kind": "dc_gearmotor", "v": 12 if "12" in summ else 6, "stallMa": 500},
      ppins=pins_inline(P("M+", "motor_out", "power", v=6), P("M-", "motor_out", "power", v=6)), mass=mass,
      mistakes=["Stalling motors to control speed (use PWM + driver)", "Reverse polarity above rated voltage", "Shaft side-load on plain bearings"])
D("bldc-a2212", "A2212 Brushless Motor 1000KV", "actuator", "custom", [28, 28, 27], color="#1A1A1A",
  custom="Brushless outrunner: silver bell with rotating shell + black stator base + 3 gold bullet leads",
  price=649, summary="1000 KV brushless outrunner (A2212) with 3-phase ESC control — drone and hovercraft propulsion.",
  behavior="dc_motor", params={"kind": "bldc", "v": 11.1, "stallMa": 15000},
  ppins=pins_inline(P("U", "motor_out", "power", v=11.1), P("V", "motor_out", "power", v=11.1), P("W", "motor_out", "power", v=11.1)), mass=48,
  mistakes=["Motor wires order matters (any swap reverses direction)", "Prop torque without correct nut tightness", "ESC calibration before first arm"])
D("esc-30a", "30A Brushless ESC (BLHeli)", "actuator", "custom", [55, 26, 12], color="#1A1A1A",
  custom="Black ESC PCB heat-shrunk with 3 motor bullet leads + 2 battery wires + 3-pin servo signal header",
  price=549, summary="30 A brushless electronic speed controller with BEC and PWM signal — pairs with A2212-class motors.",
  behavior="motor_driver", params={"kind": "esc", "contA": 30, "v": 11.1},
  ppins=pins_inline(P("SIG", "pwm", "in", v=5), P("5V", "power", "power", v=5, rail="5V"), GND, P("BAT+", "power", "power", v=11.1, rail="VIN"), P("BAT-", "ground", "power")), mass=40,
  mistakes=["Arming sequence ignored (low-throttle first)", "Reversed battery polarity (instant death)", "BEC current added to flight budget"])
D("coin-vibration-motor", "Coin Vibration Motor 3V", "actuator", "custom", [22, 10, 10], color="#1A1A1A",
  custom="Flat coin vibration motor with adhesive back + 2 flying leads",
  price=49, summary="3 V eccentric coin vibration motor — haptic feedback for wearables and alerts.",
  behavior="dc_motor", params={"kind": "vibration", "v": 3, "stallMa": 100},
  ppins=pins_inline(P("M+", "motor_out", "power", v=3), P("M-", "motor_out", "power", v=3)), mass=4,
  mistakes=["Driving directly from a GPIO (needs transistor)", "No PWM massaging (constant buzz)", "Adhesive failure letting it spin loose"])
D("solenoid-valve-12v", "12 V Solenoid Water Valve 1/2\"", "actuator", "custom", [62, 45, 45], color="#1A4B8C",
  custom="Brass-bodied solenoid valve with black coil cap + 2 wire leads + threaded BSP ports",
  price=599, summary="12 V normally-closed solenoid valve — automatic plant-watering and fluid-dosing control.",
  behavior="solenoid", params={"kind": "valve", "v": 12, "stallMa": 600},
  ppins=pins_inline(P("V+", "motor_out", "power", v=12), P("V-", "motor_out", "power", v=12)), mass=180,
  mistakes=["No flyback diode across the coil", "Expecting gravity/backflow sealing when unpowered on some models", "Driving from a relay without a common ground strategy"])
D("peristaltic-pump-12v", "12 V Peristaltic Dosing Pump", "actuator", "custom", [70, 35, 45], color="#1A1A1A",
  custom="Peristaltic pump: DC motor + round pump head with squeezed silicone tube stub + 2 wire leads",
  price=1199, summary="Peristaltic dosing pump (fluid only touches the tube) — nutrient dosing, titration and lab automation.",
  behavior="pump", params={"kind": "peristaltic", "v": 12, "mlPerRev": 1.5, "stallMa": 800},
  ppins=pins_inline(P("M+", "motor_out", "power", v=12), P("M-", "motor_out", "power", v=12)), mass=200,
  mistakes=["Running dry for long periods (tube wear)", "Calibrating mL/s without actual fluid", "Ignoring direction-reversal siphoning"])
D("submersible-pump-12v", "12 V Submersible Water Pump 500L/h", "actuator", "pump", [65, 45, 50], price=399,
  summary="12 V mini submersible pump for fountains, water features and tank transfers.",
  behavior="pump", params={"kind": "submersible", "v": 12, "stallMa": 1500},
  ppins=pins_inline(P("M+", "motor_out", "power", v=12), P("M-", "motor_out", "power", v=12)), mass=150,
  mistakes=["Running dry (kills the impeller seal)", "Confusing 5 V and 12 V versions", "No strainer (jamming on grit)"])
D("air-pump-12v", "12 V Diaphragm Air Pump", "actuator", "custom", [70, 40, 45], color="#1A1A1A",
  custom="Black diaphragm air pump with inlet/outlet nozzles + 2 wire leads + rubber feet",
  price=499, summary="12 V diaphragm air pump — aquarium aeration, pneumatic cushions and air-quality sampling rigs.",
  behavior="pump", params={"kind": "diaphragm_air", "v": 12, "stallMa": 900},
  ppins=pins_inline(P("M+", "motor_out", "power", v=12), P("M-", "motor_out", "power", v=12)), mass=250,
  mistakes=["Backpressure stalling (check valves)", "Vibration isolation on quiet rigs", "Exceeding duty cycle (heat buildup)"])
D("pc-fan-40mm", "40 mm 5 V Cooling Fan", "actuator", "custom", [40, 40, 10], color="#1A1A1A",
  custom="Square black axial fan frame + 7-blade impeller + 2-wire (or 3-wire tach) lead",
  price=129, summary="40 mm 5 V axial cooling fan with optional tachometer output — electronics enclosure cooling.",
  behavior="dc_motor", params={"kind": "fan", "v": 5, "stallMa": 200},
  ppins=pins_inline(P("V+", "motor_out", "power", v=5), P("V-", "motor_out", "power", v=5), P("TACH", "gpio", "out", v=5)), mass=20,
  mistakes=["3-wire tach expecting PWM control (needs 4-wire)", "Reversed polarity on 2-wire fans", "Restricting airflow against a filter without RPM feedback"])
D("peltier-tec1-12706", "Peltier Module TEC1-12706", "actuator", "custom", [40, 40, 4], color="#1A1A1A",
  custom="Flat white ceramic Peltier plate 40x40x3.6 with 2 wire leads + sealed edges",
  price=249, summary="12706 thermoelectric cooler/heater (12 V, 6 A) — dew-point chambers, mini fridges and thermal-cycling rigs.",
  behavior="power_module", params={"kind": "peltier", "v": 12, "stallMa": 6000},
  ppins=pins_inline(P("V+", "motor_out", "power", v=12), P("V-", "motor_out", "power", v=12)), mass=28,
  mistakes=["Powering without heatsinks (instant thermal runaway)", "Cold side condensation dripping on electronics", "PWM below 5 kHz causing audible whine"])
D("laser-ky008", "Laser Diode Module 650nm (KY-008)", "actuator", "custom", [28, 15, 12], color="#1A1A1A",
  custom="Tiny laser module: metal barrel with red laser aperture + 3-pin header VCC GND SIG",
  price=79, summary="650 nm 5 mW laser emitter module — tripwire, tomography and optics teaching demos.",
  behavior="led", params={"kind": "laser_650nm", "v": 5},
  ppins=DO3(), ma=30, mass=4,
  mistakes=["Pointing at eyes/cameras (class 3R safety!)", "Driving without a series resistor on raw boards", "Duty-cycle ignored on 5 mW modules"])
RELAYS = [
    ("relay-2ch-5v", "2-Channel 5 V Relay Module", [80, 55, 22], 179),
    ("relay-4ch-5v", "4-Channel 5 V Relay Module", [140, 55, 22], 299),
    ("relay-8ch-5v", "8-Channel 5 V Relay Module", [140, 100, 22], 499),
]
for pid, name, bb, price in RELAYS:
    n = int(pid.split("-")[1][0])
    D(pid, name, "actuator", "custom", bb, color="#1553A0",
      custom=f"Blue relay board with {n} Songle sugar-cube relays + {n}-way screw terminal block + optocoupler chips + input header (JD-VCC jumper)",
      price=price, summary=f"{n}-channel 10 A/250 VAC relay board with optocoupler isolation — mains switching for smart-plug and automation builds.",
      behavior="relay", params={"kind": "relay", "channels": n, "contactA": 10, "coilMa": 75},
      ppins=pins_edge(P("VCC", "power", "power", v=5, rail="5V"), GND,
                      *[P(f"IN{i+1}", "gpio", "in", v=5) for i in range(n)]),
      ma=75 * n, mass=10 * n + 20,
      mistakes=["Energising all coils from the MCU 5 V rail (brownout)", "Active-LOW inputs assumed active-high", "Mains wiring without strain relief and clearance"])
D("ssr-25da", "SSR-25DA Solid State Relay 25A", "actuator", "custom", [57, 44, 30], color="#1A1A1A",
  custom="Panel-mount solid-state relay: black moulded block with screw terminals + clear input labels + heatsink plate at back",
  price=499, summary="25 A solid-state relay (3-32 VDC input, 24-380 VAC output) — silent heater and lamp dimming control.",
  behavior="relay", params={"kind": "ssr", "channels": 1, "contactA": 25, "coilMa": 20},
  ppins=pins_inline(P("DC+", "power", "power", v=5, rail="5V"), P("DC-", "ground", "power"), P("AC1", "motor_out", "power", v=230), P("AC2", "motor_out", "power", v=230)), mass=120,
  mistakes=["Under-sized heatsink at >10 A continuous", "Zero-cross types can't dim (need random-fire)", "Leakage current keeping LED strings faintly on"])

DRIVERS = [
    ("drv8825-stepper-driver", "DRV8825 Stepper Driver Module", "drv8825", [20, 15, 12], 199, "Pololu-format stepper driver (1.5 A, 45 V, 1/32 microsteps) with decay/vref pot — 3D-printer standard."),
    ("tmc2209-stepper-driver", "TMC2209 Silent Stepper Driver", "tmc2209", [20, 15, 12], 449, "Trinamic UART-configurable silent stepper driver (2 A RMS, 1/256 steps, StealthChop) — the quiet CNC upgrade."),
    ("mx1508-dual-driver", "MX1508 Dual DC Motor Driver", "mx1508", [24, 21, 12], 79, "Tiny 1.5 A-per-channel dual H-bridge — drop-in DRV8833-class driver for micro gearmotors."),
    ("bts7960-driver", "BTS7960 43A H-Bridge Driver", "bts7960", [80, 55, 25], 649, "43 A half-bridge pair module for big DC motors and winches — 24 V capable with PWM + enable pins."),
    ("drv8871-driver", "DRV8871 Brushed Motor Driver", "drv8871", [25, 20, 12], 249, "Single H-bridge (3.6 A peak, PWM on two inputs, current limiting) — clean mid-size DC motor control."),
    ("l293d-driver-module", "L293D Motor Driver Module", "l293d", [55, 45, 18], 149, "Classic L293D quad half-h carrier (600 mA/ch) — the textbook lab motor driver."),
    ("vnh2sp30-driver", "VNH2SP30 Monster Moto Shield", "vnh2sp30", [65, 55, 18], 899, "30 A continuous 16 V H-bridge pair (St's VNH2SP30) — combat-robot and EV-kart drives."),
]
for pid, fullname, var, bb, price, summ in DRIVERS:
    D(pid, fullname, "driver", "driver_a4988" if var in ("drv8825", "tmc2209") else "custom", bb,
      color="#5B2A86" if var in ("drv8825", "tmc2209") else "#1553A0", var=var,
      custom="Carrier board: black/purple PCB + big DIP/multiwatt driver chip + screw terminals + header" if var not in ("drv8825", "tmc2209") else None,
      price=price, summary=summ, behavior="motor_driver", params={"kind": var, "v": 12},
      ppins=pins_dual(P("VM", "power", "power", v=12, rail="VIN"), GND, P("IN1", "pwm", "in", v=5), P("IN2", "pwm", "in", v=5),
                      P("OUTA", "motor_out", "power", v=12), P("OUTB", "motor_out", "power", v=12)),
      mass=8 if var in ("drv8825", "tmc2209") else 30,
      mistakes=["Vref/current-limit calibration skipped on stepsticks", "Logic and motor grounds starved (single thin wire)", "No bulk capacitor near the driver"])
I2CCHIPS = [
    ("ads1115-adc", "ADS1115 16-Bit 4-Ch ADC Module", "ADS1115", 299, "16-bit 4-channel I2C ADC with PGA — high-resolution sensor readings for Pi/ESP32 boards without good analog inputs.", "logic"),
    ("mcp3008-adc", "MCP3008 8-Ch 10-Bit ADC (SPI)", "MCP3008", 249, "8-channel 10-bit SPI ADC — the classic Raspberry Pi analog-input expander.", "logic"),
    ("pcf8591-adc-dac", "PCF8591 8-Bit ADC + DAC Module", "PCF8591", 149, "4-ch 8-bit ADC + 1-ch DAC with I2C — analog in and out on one cheap module (light sensor + thermistor included).", "logic"),
    ("pcf8574-io-expander", "PCF8574 I2C GPIO Expander", "PCF8574", 149, "8-bit quasi-bidirectional I2C port expander — LCD backpacks and pin-starved projects.", "logic"),
    ("tca9548a-mux", "TCA9548A I2C 8-Channel Multiplexer", "TCA9548A", 199, "8-channel bidirectional I2C switch for address-conflict sensor farms — one bus, eight sub-buses.", "logic"),
    ("mcp4725-dac", "MCP4725 12-Bit DAC Breakout", "MCP4725", 199, "12-bit I2C DAC with internal EEPROM — bias voltages, waveform generation and control loops.", "logic"),
]
for pid, fullname, mark, price, summ, beh in I2CCHIPS:
    arch = "level_shifter" if "mcp3008" not in pid else "custom"
    pp = pins_edge(V5, GND, *I2C(5)) if "mcp3008" not in pid else pins_edge(V5, GND, *SPI(5, "CS"))
    D(pid, fullname, "driver", arch, [26, 20, 9], color="#1553A0", mark=mark,
      custom="DIP carrier board with chip + 6-pin header + tiny trimmer" if arch == "custom" else None,
      price=price, summary=summ, behavior=beh, params={"chip": mark}, ppins=pp, ma=2, mass=5,
      mistakes=["I2C address pins left floating (A0-A2)", "MCP3008 needs 3.3/5 V consistency on VREF", "PCF8574 sink-only outputs misused as push-pull"])
AUDIO = [
    ("pam8403-amp", "PAM8403 3W Class-D Audio Amplifier", "pam8403", [26, 22, 10], 99, "3 W stereo class-D amplifier board — tiny speaker projects with 5 V supply.", "buzzer"),
    ("max98357a-amp", "MAX98357A I2S Class-D Amplifier", "max98357", [22, 18, 9], 299, "I2S digital-input 3 W class-D amp with built-in DAC — ESP32/Pi voice and music output.", "buzzer"),
    ("speaker-8ohm", "8 Ohm 0.5W Mini Speaker", "speaker8", [40, 40, 18], 49, "Small round 8 ohm mylar speaker — pairs with PAM8403/MAX98357 for audible output.", "buzzer"),
]
for pid, fullname, var, bb, price, summ, beh in AUDIO:
    D(pid, fullname, "actuator", "custom", bb, color="#1A1A1A",
      custom="Amp board: tiny PCB + chip + input pins + screw speaker terminals" if "amp" in pid else "Round black speaker with mylar cone + 2 solder tabs",
      price=price, summary=summ, behavior=beh,
      params={"kind": "audio_amp" if "amp" in pid else "speaker", "v": 5, "watts": 3 if "amp" in pid else 0.5},
      ppins=pins_edge(V5, GND, P("L", "analog_out", "in", v=5), P("R", "analog_out", "in", v=5)) if "amp" in pid else pins_inline(P("+", "motor_out", "power", v=5), P("-", "motor_out", "power", v=5)),
      ma=10 if "amp" in pid else 0, mass=8,
      mistakes=["I2S pin mapping differs per library", "No volume pot (fixed gain boards clip)", "8 ohm speaker on 4 ohm-rated amps (overcurrent)"])


# ═════════════════════════════════════════════════════════════════════════════
# SECTION D — Displays and connectivity / communication modules  (45)
# ═════════════════════════════════════════════════════════════════════════════

DISPLAYS = [
    # id, name, bbox, pins(int), price, summary, behavior
    ("oled-13-sh1106", "OLED 1.3\" 128x64 (SH1106) I2C", [37, 33, 8], 4, 299, "1.3-inch white OLED with SH1106 controller (2 px column offset vs SSD1306) — readable in daylight.", "oled_ssd1306"),
    ("oled-091-128x32", "OLED 0.91\" 128x32 I2C", [38, 12, 5], 4, 179, "Slim 0.91-inch 128x32 OLED strip for compact sensor badges and wearables.", "oled_ssd1306"),
    ("oled-242-ssd1309", "OLED 2.42\" 128x64 (SSD1309)", [75, 28, 9], 4, 799, "2.42-inch SSD1309 OLED with SPI/I2C modes — bigger readable text for bench instruments.", "oled_ssd1306"),
    ("tft-114-st7789", "IPS TFT 1.14\" 240x135 (ST7789)", [40, 38, 10], 6, 449, "Vivid 1.14-inch IPS LCD with ST7789 SPI driver — watch-face and mini-dashboard projects.", "display_generic"),
    ("tft-18-st7735", "TFT 1.8\" 160x128 (ST7735) SPI", [55, 35, 12], 8, 399, "Classic 1.8-inch color TFT with ST7735 controller + microSD slot for image display projects.", "display_generic"),
    ("tft-20-st7789", "IPS TFT 2.0\" 320x240 (ST7789)", [62, 42, 10], 6, 599, "2-inch IPS 320x240 SPI display with wide viewing angles — compact color dashboards.", "display_generic"),
    ("tft-35-ili9488", "TFT 3.5\" 480x320 (ILI9488)", [92, 56, 12], 8, 1199, "3.5-inch 480x320 SPI touchscreen-capable TFT for control panels and HMIs.", "display_generic"),
    ("tft-round-gc9a01", "Round TFT 1.28\" 240x240 (GC9A01)", [40, 40, 12], 6, 499, "1.28-inch round IPS display for smart-watch and gauge-cluster builds.", "display_generic"),
    ("epaper-154", "E-Paper 1.54\" 200x200 Module", [48, 31, 8], 5, 999, "1.54-inch tri-color-capable e-paper module — zero-power persistent displays for badges.", "display_generic"),
    ("epaper-213", "E-Paper 2.13\" 122x250 Module", [66, 32, 9], 5, 1499, "2.13-inch e-ink display module (DESPI-C02 driver) — shelf labels and low-power sensors.", "display_generic"),
    ("epaper-29", "E-Paper 2.9\" 296x128 Module", [90, 50, 10], 5, 1899, "2.9-inch e-paper module for weather stations — updates every 30 min on solar power.", "display_generic"),
    ("epaper-42", "E-Paper 4.2\" 400x300 Module", [120, 90, 10], 5, 2699, "4.2-inch e-ink module — dashboard and agenda displays that run for months on a battery.", "display_generic"),
    ("pcd8544-nokia5110", "Nokia 5110 LCD 84x48 (PCD8544)", [45, 43, 11], 6, 199, "The Nokia 3310 LCD breakout (PCD8544) — ultra-cheap monochrome display with retro charm.", "display_generic"),
    ("lcd-12864-st7920", "Graphic LCD 128x64 (ST7920)", [80, 50, 14], 5, 499, "128x64 monochrome graphic LCD with ST7920 controller (serial mode) — classic 3D-printer panel.", "display_generic"),
    ("max7219-8seg", "MAX7219 8-Digit 7-Segment Module", [80, 32, 12], 5, 299, "Eight-digit 0.36-inch 7-segment module driven by MAX7219 over SPI — clocks and counters.", "display_generic"),
    ("max7219-matrix-4in1", "MAX7219 4-in-1 LED Matrix 32x8", [320, 80, 14], 5, 649, "Four chained 8x8 MAX7219 matrices forming a 32x8 red LED marquee — scrolling text standard.", "display_generic"),
    ("ht16k33-14seg", "Adafruit 14-Segment Alphanumeric (HT16K33)", [60, 28, 12], 4, 699, "Four-character 14-segment alphanumeric LED display with HT16K33 I2C backpack.", "display_generic"),
    ("ws2812-ring-16", "WS2812B RGB Ring 16 LED", [45, 45, 8], 3, 349, "16-LED addressable RGB ring (NeoPixel) — clocks, gauges and halo lighting.", "ws2812b"),
    ("ws2812-matrix-8x8", "WS2812B RGB Matrix 8x8 Panel", [64, 64, 10], 3, 799, "64-pixel addressable RGB matrix panel — pixel art, spectrum analysers and games.", "ws2812b"),
    ("led-bar-graph-10", "10-Segment LED Bar Graph Module", [52, 15, 12], 3, 129, "Ten-segment red/green LED bar with driver resistors — VU meters and level indicators.", "display_generic"),
    ("hub75-64x32", "HUB75 RGB LED Matrix Panel 64x32", [200, 100, 16], 8, 2499, "3 mm-pitch 64x32 HUB75 matrix panel — Raspberry Pi scoreboards and video walls.", "display_generic"),
    ("nextion-28", "Nextion 2.8\" HMI Touch Display", [75, 55, 15], 4, 3499, "2.8-inch resistive-touch HMI display with drag-and-drop GUI editor over UART.", "display_generic"),
    ("ssd1351-15-color-oled", "Color OLED 1.5\" 128x128 (SSD1351)", [40, 38, 9], 6, 1199, "1.5-inch 16-bit color OLED (SSD1351) SPI — saturated colors for instrument UIs.", "display_generic"),
    ("ws2811-strip-12v", "WS2811 Addressable Strip 12V (1m)", [300, 16, 8], 3, 599, "12 V-addressable RGB strip (WS2811, 30 px/m) — room lighting with lower current per pixel.", "ws2812b"),
]
for pid, name, bb, np_, price, summ, beh in DISPLAYS:
    pp = (pins_edge(V5, GND, *I2C(5)) if beh == "oled_ssd1306"
          else pins_edge(V5, GND, P("DIN", "spi", "in", v=5), P("CLK", "spi", "in", v=5), P("CS", "gpio", "in", v=5), P("DC", "gpio", "in", v=5), P("RST", "gpio", "in", v=5)))
    if beh == "ws2812b":
        pp = pins_inline(P("5V", "power", "power", v=5, rail="5V"), GND, P("DIN", "gpio", "in", v=5))
    D(pid, name, "display", "display_tft", bb, price=price, summary=summ, behavior=beh,
      params={"kind": pid.split("-")[0], "w": bb[0]}, ppins=pp, ma=40, mass=15,
      mistakes=["3.3 V logic vs 5 V panels (level-shift DIN/CLK)", "E-paper partial refresh ghosting", "Insufficient 5 V current for full-white LED matrices"])

COMMS = [
    ("hc-06-bluetooth", "HC-06 Bluetooth Slave Module", [37, 16, 8], 199, "Bluetooth 2.0 SPP slave module over UART — phone-to-Arduino serial links."),
    ("hm-10-ble", "HM-10 BLE 4.0 Module", [37, 16, 8], 449, "CC2541 Bluetooth-Low-Energy module with AT commands and iBeacon support — BLE sensor tags."),
    ("rfm95w-lora", "RFM95W LoRa 868/915 MHz Module", [37, 26, 10], 1199, "Semtech SX1276-based LoRa transceiver (SPI) — long-range sub-GHz links for sensor networks."),
    ("rfm69hcw", "RFM69HCW 433/915 MHz Module", [37, 26, 10], 899, "High-power (+20 dBm) FSK/OOK transceiver over SPI — research WSN links before LoRa took over."),
    ("lora-e5-module", "Seeed LoRa-E5 (STM32WLE5JC) Module", [28, 24, 9], 999, "LoRa+BLE combo module with built-in STM32WL core — AT-command LoRaWAN nodes in 1 cm²."),
    ("sim7600-4g", "SIM7600 4G LTE Module (H-shell)", [85, 60, 15], 4499, "Multi-band 4G LTE Cat-4 module with GPS over UART/USB — remote telemetry and vehicle tracking."),
    ("a7670-4g", "A7670E 4G LTE Module", [60, 40, 15], 1899, "Budget LTE Cat-1 module with GNSS — the current SIM800L upgrade for cellular IoT."),
    ("sim7080-catm1", "SIM7080G Cat-M / NB2 Module", [35, 35, 10], 1799, "LTE-M / NB-IoT module for low-power wide-area research — 10-year battery sensor designs."),
    ("w5500-ethernet", "W5500 Ethernet Module (HR911105A)", [55, 40, 27], 599, "Hardwired TCP/IP Ethernet controller module with RJ45 magjack — reliable wired IoT nodes."),
    ("enc28j60-ethernet", "ENC28J60 Ethernet Module", [60, 35, 25], 499, "Classic 10 Mbps Ethernet controller module with RJ45 — Arduino web servers."),
    ("cc2530-zigbee", "CC2530 Zigbee Module with IPEX", [45, 30, 12], 699, "802.15.4 Zigbee coordinator/router board with antenna — home-automation mesh networks."),
    ("xbee-s2c", "XBee S2C Zigbee Module", [33, 25, 8], 1999, "Digi XBee S2C 2.4 GHz mesh module — university WSN courses' standard radio."),
    ("rf-433mhz-pair", "433 MHz RF Transmitter + Receiver Pair", [45, 25, 15], 99, "Superheterodyne 433 MHz RX + TX pair for remote switches and radio experiments."),
    ("max485-rs485", "MAX485 RS-485 Module", [44, 15, 14], 79, "RS-485 half-duplex transceiver module — Modbus and industrial sensor buses."),
    ("max3232-rs232", "MAX3232 RS-232 Module", [34, 16, 12], 99, "RS-232 to TTL converter with DB9 port — legacy instrument and GPS interfacing."),
    ("mcp2515-can", "MCP2515 CAN Bus Module (TJA1050)", [66, 35, 15], 399, "SPI CAN 2.0 controller + transceiver board — automotive and robotics CAN buses."),
    ("neo-m8n-gps", "NEO-M8N GNSS Module with Antenna", [35, 35, 15], 1299, "u-blox concurrent GNSS (GPS/GLONASS/BeiDou) module with ceramic patch antenna — 2.5 m accuracy."),
    ("atgm336h-gps", "ATGM336H BDS/GPS Module", [22, 22, 9], 349, "Tiny BeiDou+GPS receiver with ceramic antenna — micro-tracker builds."),
    ("ir-receiver-hx1838", "IR Receiver Module (HX1838 + Remote)", [55, 22, 12], 99, "38 kHz IR receiver module with NEC remote — TV-remote control of student projects."),
    ("ir-emitter-ky005", "IR Emitter Module (KY-005)", [30, 16, 8], 49, "940 nm infrared LED emitter module — the TX half of IR remote links."),
    ("nrf24l01-pa-lna", "nRF24L01+ PA+LNA Module (SMA)", [42, 17, 15], 349, "2.4 GHz transceiver with power amplifier + external antenna — 1 km-class radio links."),
    ("esp-12f-module", "ESP-12F Wi-Fi Module (ESP8266EX)", [26, 16, 9], 199, "Bare ESP8266 Wi-Fi module with PCB antenna — custom IoT board building block."),
]
for pid, name, bb, price, summ in COMMS:
    arch = "comm_hc05" if "bluetooth" in pid or pid == "hm-10-ble" else \
           "comm_lora" if "rfm" in pid or "lora-e5" in pid else \
           "comm_sim800l" if any(x in pid for x in ("sim7600", "a7670", "sim7080")) else \
           "comm_nrf24" if "nrf24" in pid else \
           "comm_esp01" if "esp-12f" in pid else "custom"
    pp = (UART4() if any(x in pid for x in ("bluetooth", "hm-10", "sim7", "a7670", "gps", "rs232"))
          else pins_edge(V33, GND, *SPI(3.3)) if any(x in pid for x in ("rfm", "lora-e5", "mcp2515"))
          else pins_edge(V33, GND, *SPI(3.3)) if "nrf24" in pid or "esp-12f" in pid or "xbee" in pid or "cc2530" in pid
          else pins_edge(V5, GND, DO("DATA")))
    if "ir-receiver" in pid:
        pp = DO3()
    if "ir-emitter" in pid:
        pp = pins_edge(V5, GND, P("SIG", "gpio", "in", v=5))
    if "rf-433" in pid:
        pp = pins_edge(V5, GND, P("DATA", "gpio", "io", v=5))
    D(pid, name, "connectivity", arch, bb, color="#1553A0",
      custom="Module board with RJ45 / SMA antenna / DB9 / shield can per type + header" if arch == "custom" else None,
      price=price, summary=summ, behavior="comm_module",
      params={"kind": pid.split("-")[0], "range": "sub_ghz" if ("rfm" in pid or "lora" in pid or "433" in pid) else "2g4"},
      ppins=pp, ma=60, mass=10,
      mistakes=["3.3 V logic on modules without 5 V-tolerant pins", "Powering PA+LNA radios from a weak supply (brownout on TX)", "Crossing TX/RX to the host MCU"])


# ═════════════════════════════════════════════════════════════════════════════
# SECTION E — Development boards, power modules, passives, mechanical  (71)
# ═════════════════════════════════════════════════════════════════════════════

def R(mcu, logic, digital, analog, pwm, i2c, spi, uart, interrupt,
      strapping=None, inputOnly=None, flash=None, adc2=None, rails=None):
    r = {"mcu": mcu, "logic": logic, "digital": digital, "analog": analog, "pwm": pwm,
         "i2c": i2c, "spi": spi, "uart": uart, "interrupt": interrupt}
    for k, v in (("strapping", strapping), ("inputOnly", inputOnly), ("flash", flash),
                 ("adc2", adc2), ("rails", rails)):
        if v:
            r[k] = v
    return r

GPIOS = lambda a, b: [f"GPIO{i}" for i in range(a, b + 1)]
RAIL33_5 = [
    {"id": "3V3", "source": "onboard_ldo", "maxMa": 600, "minV": 3.0, "note": "3.3 V rail from onboard LDO"},
    {"id": "5V", "source": "usb", "maxMa": 500, "minV": 4.5, "note": "5 V from USB"},
    {"id": "VIN", "source": "external", "minV": 5, "maxV": 12, "note": "Regulated input 5-12 V"},
]
PI_RAILS = [
    {"id": "3V3", "source": "onboard_pmic", "maxMa": 1000, "minV": 3.1, "note": "3.3 V rail (PMIC)"},
    {"id": "5V", "source": "usb_pmic", "maxMa": 2000, "minV": 4.75, "note": "5 V rail"},
    {"id": "GND", "source": "ground"},
]

BOARDS = [
    # id, name, bbox, color, archetype, price, summary, rules
    ("stm32-blue-pill", "STM32 Blue Pill (STM32F103C8T6)", [54, 22, 12], "#1A56A8", "board_nano", 349,
     "The classic STM32F103 'Blue Pill' board: 72 MHz Cortex-M3, 12-bit ADC, USB. The gateway drug into ARM development.",
     R("STM32F103C8T6", 3.3,
       ["PA0","PA1","PA2","PA3","PA4","PA5","PA6","PA7","PA8","PA9","PA10","PA11","PA12","PA13","PA14","PA15",
        "PB0","PB1","PB2","PB3","PB4","PB5","PB6","PB7","PB8","PB9","PB10","PB11","PB12","PB13","PB14","PB15","PC13","PC14","PC15"],
       ["PA0","PA1","PA2","PA3","PA4","PA5","PA6","PA7","PB0","PB1"],
       ["PA0","PA1","PA2","PA3","PA6","PA7","PA8","PA9","PB0","PB1","PB6","PB7","PB8","PB9","PB10","PB11","PB13","PB14","PB15"],
       {"sda": "PB7", "scl": "PB6"}, {"mosi": "PA7", "miso": "PA6", "sck": "PA5", "ss": "PA4"},
       {"tx": "PA9", "rx": "PA10"},
       ["PA0","PA1","PA2","PA3","PA4","PA5","PA6","PA7","PA8","PA9","PA10","PA11","PA12","PA15","PB0","PB1","PB2","PB10","PB11","PB12","PB13","PB14","PB15"],
       strapping=["PA0","BOOT0"], inputOnly=None,
       rails=RAIL33_5)),
    ("stm32-black-pill", "STM32 Black Pill (STM32F411CE)", [54, 22, 12], "#1A1A1A", "board_nano", 499,
     "STM32F411CE 'Black Pill': 100 MHz Cortex-M4F, 512 KB flash, USB-C — the modern Blue Pill.",
     R("STM32F411CEU6", 3.3,
       ["PA0","PA1","PA2","PA3","PA4","PA5","PA6","PA7","PA8","PA9","PA10","PA11","PA12","PA15",
        "PB0","PB1","PB2","PB3","PB4","PB5","PB6","PB7","PB8","PB9","PB10","PB12","PB13","PB14","PB15","PC13","PC14","PC15"],
       ["PA0","PA1","PA4","PA5","PA6","PA7","PB0","PB1"],
       ["PA0","PA1","PA2","PA3","PA5","PA6","PA7","PA8","PA9","PA10","PB0","PB1","PB3","PB4","PB6","PB7","PB8","PB9","PB10","PB11","PB13","PB14","PB15"],
       {"sda": "PB7", "scl": "PB6"}, {"mosi": "PA7", "miso": "PA6", "sck": "PA5", "ss": "PA4"},
       {"tx": "PA2", "rx": "PA3"},
       ["PA0","PA1","PA2","PA3","PA4","PA5","PA6","PA7","PA8","PA9","PA10","PA11","PA15","PB0","PB1","PB2","PB10","PB11","PB12","PB13","PB14","PB15"],
       strapping=["PA0","BOOT0"], rails=RAIL33_5)),
    ("arduino-pro-mini", "Arduino Pro Mini (ATmega328P)", [33, 18, 10], "#116b73", "board_nano", 279,
     "Bare ATmega328P board with no USB port — flash via external FTDI. The smallest classic-Arduino footprint.",
     R("ATmega328P", 5,
       ["D0","D1","D2","D3","D4","D5","D6","D7","D8","D9","D10","D11","D12","D13"],
       ["A0","A1","A2","A3","A4","A5","A6","A7"],
       ["D3","D5","D6","D9","D10","D11"],
       {"sda": "A4", "scl": "A5"}, {"mosi": "D11", "miso": "D12", "sck": "D13", "ss": "D10"},
       {"tx": "D1", "rx": "D0"}, ["D2","D3"],
       rails=[{"id": "RAW", "source": "external_regulator", "minV": 5, "maxV": 12, "note": "Raw input to onboard LDO"},
              {"id": "VCC", "source": "regulated", "maxMa": 150, "minV": 3.3, "note": "Regulated 3.3 or 5 V logic rail"},
              {"id": "5V", "source": "regulated", "maxMa": 150, "minV": 4.5}])),
    ("arduino-leonardo", "Arduino Leonardo (ATmega32U4)", [75, 53, 15], "#116b73", "board_uno_r4", 1499,
     "ATmega32U4 board with native USB (HID keyboard/mouse possible) — Uno footprint without the USB-serial chip.",
     R("ATmega32U4", 5,
       ["D0","D1","D2","D3","D4","D5","D6","D7","D8","D9","D10","D11","D12","D13"],
       ["A0","A1","A2","A3","A4","A5"],
       ["D3","D5","D6","D9","D10","D11","D13"],
       {"sda": "D2", "scl": "D3"}, {"mosi": "D11", "miso": "D12", "sck": "D13", "ss": "D10"},
       {"tx": "D1", "rx": "D0"}, ["D0","D1","D2","D3"],
       rails=RAIL33_5)),
    ("arduino-nano-33-iot", "Arduino Nano 33 IoT (SAMD21 + NINA)", [45, 18, 10], "#116b73", "board_nano", 2799,
     "SAMD21 Cortex-M0+ with u-blox NINA-W102 Wi-Fi/BLE — cloud-connected Nano with IMU, 3.3 V only.",
     R("ATSAMD21G18A", 3.3,
       ["D0","D1","D2","D3","D4","D5","D6","D7","D8","D9","D10","D11","D12","D13"],
       ["A0","A1","A2","A3","A4","A5","A6","A7"],
       ["D2","D3","D5","D6","D9","D10","D11","D12","A0","A1","A2","A3"],
       {"sda": "A4", "scl": "A5"}, {"mosi": "D11", "miso": "D12", "sck": "D13", "ss": "D10"},
       {"tx": "D0", "rx": "D1"}, ["D2","D3","D4","D5","D6","D7","D8","D9","D10","D11","D12","D13"],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 600, "minV": 3.0, "note": "3.3 V ONLY — 5 V will damage it"},
              {"id": "VUSB", "source": "usb", "minV": 4.5, "note": "Raw USB 5 V (for external 5 V loads)"}])),
    ("microbit-v2", "BBC micro:bit V2 (nRF52833)", [52, 43, 14], "#1E7A3C", "custom", 1899,
     "The education-standard pocket board: nRF52833 (radio + Bluetooth), 5x5 LED matrix, two buttons, edge connector.",
     R("nRF52833", 3.0,
       ["P0","P1","P2","P3","P4","P5","P6","P7","P8","P9","P10","P11","P12","P13","P14","P15","P16","P17","P18","P19","P20"],
       ["P0","P1","P2","P3","P4","P10"],
       ["P0","P1","P2","P3","P4","P5","P6","P7","P8","P9","P10","P11","P12","P13","P14","P15"],
       {"sda": "P20", "scl": "P19"}, {"mosi": "P15", "miso": "P14", "sck": "P13", "ss": "P16"},
       {"tx": "P14", "rx": "P15"},
       ["P0","P1","P2","P3","P4","P5","P6","P7","P8","P9","P10","P11","P12","P13"],
       rails=[{"id": "3V", "source": "onboard_ldo", "maxMa": 300, "minV": 2.9, "note": "3 V edge-connector rail"},
              {"id": "BATT", "source": "battery_pack", "minV": 3, "note": "2xAAA battery input"}])),
    ("teensy-4-1", "Teensy 4.1 (600 MHz Cortex-M7)", [61, 21, 10], "#1A1A1A", "custom", 2999,
     "The performance microcontroller: 600 MHz i.MX RT1062, 41 I/O pins, USB host — audio and motion-control research favourite.",
     R("i.MX RT1062", 3.3,
       [f"D{i}" for i in range(0, 41)],
       [f"A{i}" for i in range(0, 10)],
       [f"D{i}" for i in list(range(0, 41)) if i not in (13, 26, 38, 40)],
       {"sda": "D18", "scl": "D19"}, {"mosi": "D11", "miso": "D12", "sck": "D13", "ss": "D10"},
       {"tx": "D1", "rx": "D0"}, [f"D{i}" for i in range(0, 41)],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 1000, "minV": 3.0, "note": "High-current 3.3 V rail"},
              {"id": "5V", "source": "usb_or_vin", "maxMa": 500, "minV": 4.5},
              {"id": "VIN", "source": "external", "minV": 5, "maxV": 5.5, "note": "Strict 5 V max"}])),
    ("wemos-d1-mini", "Wemos D1 Mini (ESP8266)", [34, 26, 10], "#1A7A44", "board_nodemcu", 249,
     "Compact ESP8266 board with stackable shields and micro-USB — the cheap Wi-Fi workhorse in countless student builds.",
     R("ESP8266EX", 3.3,
       ["D0","D1","D2","D3","D4","D5","D6","D7","D8"],
       ["A0"],
       ["D1","D2","D3","D4","D5","D6","D7","D8"],
       {"sda": "D2", "scl": "D1"}, {"mosi": "D7", "miso": "D6", "sck": "D5", "ss": "D8"},
       {"tx": "TX", "rx": "RX"}, ["D1","D2","D5","D6","D7","D8"],
       strapping=["D3","D4","D8"], inputOnly=None,
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 500, "minV": 3.0, "note": "3.3 V rail"},
              {"id": "5V", "source": "usb", "maxMa": 500, "minV": 4.5}])),
    ("esp32-c3-supermini", "ESP32-C3 Super Mini", [34, 23, 9], "#1A1A1A", "custom", 179,
     "Thumb-sized RISC-V ESP32-C3 with Wi-Fi + BLE and USB-C — the new budget standard for tiny nodes.",
     R("ESP32-C3FN4", 3.3,
       GPIOS(0, 10) + ["GPIO18", "GPIO19", "GPIO20", "GPIO21"],
       ["GPIO0","GPIO1","GPIO2","GPIO3","GPIO4","GPIO5"],
       ["GPIO0","GPIO1","GPIO2","GPIO3","GPIO4","GPIO5","GPIO6","GPIO7","GPIO10","GPIO18","GPIO19"],
       {"sda": "GPIO8", "scl": "GPIO9"},
       {"mosi": "GPIO7", "miso": "GPIO6", "sck": "GPIO4", "ss": "GPIO5"},
       {"tx": "GPIO21", "rx": "GPIO20"},
       ["GPIO0","GPIO1","GPIO2","GPIO3","GPIO4","GPIO5","GPIO6","GPIO7"],
       strapping=["GPIO2","GPIO8","GPIO9"],
       inputOnly=None, flash=["GPIO11","GPIO12","GPIO13","GPIO14","GPIO15","GPIO16","GPIO17"],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 400, "minV": 3.0},
              {"id": "5V", "source": "usb", "maxMa": 500, "minV": 4.5}])),
    ("esp32-c6-supermini", "ESP32-C6 Super Mini (Wi-Fi 6)", [35, 23, 9], "#1A1A1A", "custom", 249,
     "RISC-V ESP32-C6 with Wi-Fi 6 + BLE 5 + Zigbee/Thread — the modern Matter-era mini board.",
     R("ESP32-C6FH4", 3.3,
       GPIOS(0, 7) + ["GPIO14","GPIO15","GPIO16","GPIO17","GPIO18","GPIO19","GPIO20","GPIO21","GPIO22","GPIO23"],
       ["GPIO0","GPIO1","GPIO2","GPIO3","GPIO4","GPIO5"],
       ["GPIO0","GPIO1","GPIO2","GPIO3","GPIO4","GPIO5","GPIO6","GPIO7","GPIO14","GPIO15","GPIO16","GPIO17","GPIO18"],
       {"sda": "GPIO19", "scl": "GPIO18"},
       {"mosi": "GPIO6", "miso": "GPIO7", "sck": "GPIO4", "ss": "GPIO5"},
       {"tx": "GPIO16", "rx": "GPIO17"},
       ["GPIO0","GPIO1","GPIO2","GPIO3","GPIO4","GPIO5","GPIO6","GPIO7"],
       strapping=["GPIO8","GPIO9","GPIO15"],
       flash=["GPIO24","GPIO25","GPIO26","GPIO27","GPIO28","GPIO29","GPIO30"],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 400, "minV": 3.0},
              {"id": "5V", "source": "usb", "maxMa": 500, "minV": 4.5}])),
    ("seeed-xiao-rp2040", "Seeed XIAO RP2040", [21, 18, 5], "#1553A0", "custom", 499,
     "Smallest full RP2040 board (thumb-nail sized) with battery pads and USB-C — wearables and micro-robots.",
     R("RP2040", 3.3,
       ["D0","D1","D2","D3","D4","D5","D6","D7","D8","D9","D10"],
       ["D0","D1","D2","D3"],
       ["D0","D1","D2","D3","D4","D5","D6","D7","D8","D9","D10"],
       {"sda": "D6", "scl": "D7"}, {"mosi": "D10", "miso": "D9", "sck": "D8", "ss": "D1"},
       {"tx": "D6", "rx": "D7"}, ["D0","D1","D2","D3","D4","D5","D6","D7","D8","D9","D10"],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 500, "minV": 3.0},
              {"id": "5V", "source": "usb", "maxMa": 500, "minV": 4.5}])),
    ("raspberry-pi-pico-w", "Raspberry Pi Pico W", [52, 21, 8], "#1E7A3C", "board_pico", 699,
     "RP2040 with 2.4 GHz Wi-Fi — the wireless Pico: 30 GPIOs, PIO blocks and a C/C++ or MicroPython SDK.",
     R("RP2040", 3.3,
       [f"GP{i}" for i in range(0, 29)],
       ["GP26","GP27","GP28","GP29"],
       [f"GP{i}" for i in range(0, 29)],
       {"sda": "GP4", "scl": "GP5"}, {"mosi": "GP19", "miso": "GP20", "sck": "GP18", "ss": "GP21"},
       {"tx": "GP0", "rx": "GP1"}, [f"GP{i}" for i in range(0, 29)],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 300, "minV": 3.0},
              {"id": "VSYS", "source": "usb_or_external", "minV": 1.8, "maxV": 5.5},
              {"id": "VBUS", "source": "usb", "minV": 4.5, "note": "5 V from USB"}])),
    ("raspberry-pi-pico-2", "Raspberry Pi Pico 2 (RP2350)", [53, 21, 8], "#1E7A3C", "board_pico", 599,
     "RP2350 Pico: dual Cortex-M33 (or RISC-V) cores, security features and same beloved 21x51 mm footprint.",
     R("RP2350", 3.3,
       [f"GP{i}" for i in range(0, 30)],
       ["GP26","GP27","GP28","GP29"],
       [f"GP{i}" for i in range(0, 30)],
       {"sda": "GP4", "scl": "GP5"}, {"mosi": "GP19", "miso": "GP20", "sck": "GP18", "ss": "GP21"},
       {"tx": "GP0", "rx": "GP1"}, [f"GP{i}" for i in range(0, 30)],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 300, "minV": 3.0},
              {"id": "VSYS", "source": "usb_or_external", "minV": 1.8, "maxV": 5.5},
              {"id": "VBUS", "source": "usb", "minV": 4.5}])),
    ("raspberry-pi-zero-2-w", "Raspberry Pi Zero 2 W", [65, 31, 12], "#1E7A3C", "custom", 1999,
     "Quad-core Cortex-A53 Linux board the size of a stick of gum with Wi-Fi/BLE — tiny gateways and camera nodes.",
     R("RP3A0-AU", 3.3,
       [f"GPIO{i}" for i in list(range(2, 28))],
       [], [f"GPIO{i}" for i in (12, 13, 18, 19, 40, 41, 45)],
       {"sda": "GPIO2", "scl": "GPIO3"}, {"mosi": "GPIO10", "miso": "GPIO9", "sck": "GPIO11", "ss": "GPIO8"},
       {"tx": "GPIO14", "rx": "GPIO15"},
       ["GPIO2","GPIO3","GPIO4","GPIO17","GPIO27","GPIO22","GPIO10","GPIO9","GPIO11","GPIO8"],
       rails=PI_RAILS)),
    ("jetson-nano-devkit", "NVIDIA Jetson Nano Developer Kit", [100, 80, 28], "#1553A0", "custom", 24999,
     "Quad-core A57 Linux AI computer with 128-core Maxwell GPU — CUDA at the edge for vision and ML research.",
     R("Tegra X1 (MAXN)", 3.3,
       [f"GPIO{i}" for i in list(range(2, 28)) + [29, 30, 31, 32, 33, 37, 38, 40, 41, 43, 44, 45, 46, 47, 48, 49]],
       [], ["GPIO18","GPIO19","GPIO28","GPIO29","GPIO30","GPIO31","GPIO32","GPIO33","GPIO40","GPIO41"],
       {"sda": "GPIO3", "scl": "GPIO5"}, {"mosi": "GPIO10", "miso": "GPIO9", "sck": "GPIO11", "ss": "GPIO8"},
       {"tx": "GPIO14", "rx": "GPIO15"},
       ["GPIO2","GPIO3","GPIO4","GPIO17","GPIO27","GPIO22"],
       rails=[{"id": "3V3", "source": "onboard_pmic", "maxMa": 800, "minV": 3.1},
              {"id": "5V", "source": "dc_jack_or_usb", "maxMa": 4000, "minV": 4.75, "note": "Up to 4 A with barrel jack + jumper"},
              {"id": "VIN", "source": "external", "minV": 5, "maxV": 20, "note": "5 V / 4 A or 5-20 V via barrel jack"}])),
    ("adafruit-feather-esp32", "Adafruit Feather ESP32", [51, 23, 10], "#1A4B8C", "custom", 1499,
     "Feather-form ESP32 with LiPo charging + connector ecosystem — the wearable/fieldkit standard platform.",
     R("ESP32-WROOM-32", 3.3,
       GPIOS(0, 36),
       ["GPIO25","GPIO26","GPIO27","GPIO32","GPIO33","GPIO34","GPIO35","GPIO36","GPIO39"],
       GPIOS(0, 36),
       {"sda": "GPIO23", "scl": "GPIO22"},
       {"mosi": "GPIO18", "miso": "GPIO19", "sck": "GPIO5", "ss": "GPIO14"},
       {"tx": "TX", "rx": "RX"},
       GPIOS(0, 36),
       strapping=["GPIO0","GPIO2","GPIO12","GPIO15"], inputOnly=["GPIO34","GPIO35","GPIO36","GPIO39"],
       flash=["GPIO6","GPIO7","GPIO8","GPIO9","GPIO10","GPIO11"],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 600, "minV": 3.0},
              {"id": "USB", "source": "usb", "minV": 4.5},
              {"id": "BAT", "source": "lipo_connector", "minV": 3.3, "maxV": 4.2, "note": "1S LiPo with onboard charging"}])),
    ("m5stack-core2", "M5Stack Core2 ESP32 IoT Kit", [54, 54, 22], "#1A1A1A", "custom", 4999,
     "Enclosed ESP32 development kit with 2-inch touchscreen, IMU, RTC, speaker, battery and Grove ports — rapid IoT demos.",
     R("ESP32-D0WDQ6", 3.3,
       GPIOS(0, 36),
       ["GPIO25","GPIO26","GPIO27","GPIO32","GPIO33","GPIO34","GPIO35","GPIO36","GPIO39"],
       GPIOS(0, 36),
       {"sda": "GPIO21", "scl": "GPIO22"},
       {"mosi": "GPIO23", "miso": "GPIO38", "sck": "GPIO18", "ss": "GPIO5"},
       {"tx": "TX0", "rx": "RX0"},
       GPIOS(0, 36),
       strapping=["GPIO0","GPIO2","GPIO12","GPIO15"], inputOnly=["GPIO34","GPIO35","GPIO36","GPIO39"],
       flash=["GPIO6","GPIO7","GPIO8","GPIO9","GPIO10","GPIO11"],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 600, "minV": 3.0},
              {"id": "5V", "source": "usb_or_battery_boost", "maxMa": 500, "minV": 4.5},
              {"id": "BAT", "source": "lipo", "minV": 3.3, "maxV": 4.2}])),
    ("digispark-attiny85", "Digispark ATtiny85 Board", [26, 19, 9], "#1A56A8", "custom", 129,
     "Minimal ATtiny85 board with direct USB bootloading — 6 I/O for the simplest USB gadgets.",
     R("ATtiny85", 5,
       ["P0","P1","P2","P3","P4","P5"],
       ["P1","P2","P3","P4","P5"],
       ["P0","P1","P4"],
       {"sda": "P0", "scl": "P2"},
       {"mosi": "P1", "miso": "P0", "sck": "P2", "ss": "P5"},
       {"tx": "P0", "rx": "P2"},
       ["P0","P1","P2","P3","P4","P5"],
       rails=[{"id": "5V", "source": "usb", "maxMa": 500, "minV": 4.5},
              {"id": "VIN", "source": "external", "minV": 7, "maxV": 12, "note": "Onboard LDO input"}])),
    ("stm32-nucleo-f103rb", "STM32 Nucleo-64 (F103RB)", [70, 60, 18], "#116b73", "custom", 1199,
     "ST's official Nucleo education board: F103RB Cortex-M3 with Arduino headers, morpho pins and onboard ST-LINK debugger.",
     R("STM32F103RBT6", 3.3,
       [f"D{i}" for i in range(0, 16)] + ["A0","A1","A2","A3","A4","A5"],
       ["A0","A1","A2","A3","A4","A5"],
       [f"D{i}" for i in range(0, 16)],
       {"sda": "D14", "scl": "D15"}, {"mosi": "D11", "miso": "D12", "sck": "D13", "ss": "D10"},
       {"tx": "D0", "rx": "D1"},
       [f"D{i}" for i in range(0, 16)],
       rails=[{"id": "3V3", "source": "onboard_ldo", "maxMa": 500, "minV": 3.0},
              {"id": "5V", "source": "onboard_ldo", "maxMa": 500, "minV": 4.75},
              {"id": "E5V", "source": "external", "minV": 5, "maxV": 12},
              {"id": "VIN", "source": "external", "minV": 7, "maxV": 12}])),
]
for pid, name, bb, color, arch, price, summ, rules in BOARDS:
    D(pid, name, "board", arch, bb, color=color, price=price, summary=summ,
      behavior="mcu_board", params={"idleMa": 50, "burstMa": 300}, rules=rules,
      ppins=None, ma=50, mass=10,
      mistakes=["Feeding 5 V into 3.3 V GPIO", "Breadboard contact issues on castellated boards", "Forgetting USB logic levels when wiring UART"])

POWER = [
    ("18650-cell", "18650 Li-ion Cell 2600mAh (unprotected)", [65, 18, 18], "lipo", 399, "power_source",
     "Bare 18650 cylindrical lithium cell (3.6/4.2 V) — the robotics power staple (add a BMS or protected cell for safety)."),
    ("18650-holder-1s", "18650 Single Cell Holder", [78, 22, 22], "custom", 49, "passive",
     "Single 18650 spring-contact holder with 2-pin output — battery packs and field nodes."),
    ("18650-holder-2s", "18650 2-Cell Holder (2x1)", [158, 22, 22], "custom", 89, "passive",
     "Two-cell 18650 holder for 7.4 V nominal packs — motor rails on rover builds."),
    ("cr2032-holder", "CR2032 Coin Cell Holder + Cell", [26, 26, 8], "custom", 39, "power_source",
     "20 mm coin cell holder with tab terminals — RTC and wearable power."),
    ("ip5306-powerbank-module", "IP5306 Power Bank Module 2A", [66, 28, 10], "custom", 299, "power_module",
     "Integrated 2 A charge/boost power-bank module with USB-A out and micro USB in — UPS for Pi Zero builds."),
    ("bms-2s-protect", "2S 3A Li-ion BMS Protection Board", [52, 38, 5], "custom", 99, "power_module",
     "2-cell battery management board (over-charge/discharge/short protection) — required with unprotected cells."),
    ("bms-3s-protect", "3S 10A Li-ion BMS Protection Board", [60, 50, 6], "custom", 199, "power_module",
     "3-cell 10 A BMS for 11.1 V packs — rover and drone battery builds."),
    ("xl4015-buck", "XL4015 5A Buck Converter Module", [55, 30, 20], "power_lm2596", 349, "power_module",
     "5 A step-down module with trimpots and voltage display pads — 12 V to 5 V motor rails."),
    ("mp1584-buck", "MP1584 Mini Buck Converter 3A", [23, 17, 7], "custom", 99, "power_module",
     "Tiny 1.5 A (3 A peak) mini buck module — squeezing 12 V down to 5 V in tight enclosures."),
    ("xl6009-boost", "XL6009 Boost Converter 4A", [43, 21, 15], "power_mt3608", 149, "power_module",
     "Step-up module (3-32 V to 5-35 V) — 12 V accessories from single LiPo cells."),
    ("solar-panel-6v-2w", "Solar Panel 6V 2W (110x80)", [110, 80, 5], "solar_panel", 449, "power_source",
     "6 V 2 W polycrystalline panel with 2 m lead — off-grid sensor nodes with a 6 V charge controller."),
    ("cn3065-solar-charger", "CN3065 Solar LiPo Charger Module", [45, 26, 12], "custom", 149, "power_module",
     "MPPT-ish single-cell solar charge module (4.5-6 V panel in, LiPo out) — energy-harvesting research."),
    ("lipo-battery-2500mah", "LiPo Battery 3.7V 2500mAh (flat)", [95, 60, 12], "lipo", 899, "power_source",
     "Flat 3.7 V 2500 mAh lithium-polymer pack with JST-PH connector — Raspberry Pi Zero and ESP32 runtime."),
    ("dc-adapter-12v-2a", "12V 2A DC Wall Adapter (5.5x2.1)", [90, 50, 40], "custom", 399, "power_source",
     "12 V 2 A mains wall-wart with 5.5x2.1 mm barrel plug — powering motor rails on the bench."),
    ("ams1117-module", "AMS1117 Regulator Module 3.3V/5V", [26, 20, 11], "custom", 49, "power_module",
     "SOT-package linear regulator breakout for clean 3.3/5 V rails off 5-12 V inputs."),
    ("dps5005-bench-module", "DPS5005 Programmable Buck Module", [57, 36, 20], "custom", 1299, "power_module",
     "Constant-voltage/current programmable mini bench supply (UART + display) — precision lab power for experiments."),
]
for pid, name, bb, arch, price, beh, summ in POWER:
    cat = "power" if beh != "passive" else "passive"
    pp = pins_inline(P("V+", "power", "power", v=12, rail="VIN"), P("V-", "ground", "power")) if beh == "passive" else \
         pins_edge(P("VIN", "power", "power", v=12, rail="VIN"), GND, P("VOUT", "power", "power", v=5, rail="5V"))
    if beh == "power_source":
        pp = pins_inline(P("+", "power", "power", v=3.7, rail="BAT"), P("-", "ground", "power"))
    D(pid, name, cat, arch, bb, color="#1A4B8C" if arch != "solar_panel" else None,
      custom="Battery holder: black plastic shell with spring contacts + wire leads" if arch == "custom" else None,
      price=price, summary=summ, behavior=beh, params={"kind": pid.split("-")[0], "v": 5}, ppins=pp, mass=30,
      mistakes=["Lithium cells without BMS protection", "Reversing VIN/VOUT on converters", "Cheap boost modules sagging under motor stall"])

RESISTORS = [
    ("resistor-100", "Resistor 100Ω (1/4W)", ["#8B5A2B", "#1A1A1A", "#8B5A2B", "#D4A437"], 100, 2),
    ("resistor-330", "Resistor 330Ω (1/4W)", ["#D22B2B", "#D22B2B", "#8B5A2B", "#D4A437"], 330, 2),
    ("resistor-470", "Resistor 470Ω (1/4W)", ["#D22B2B", "#D22B2B", "#8B4513", "#D4A437"], 470, 2),
    ("resistor-4k7", "Resistor 4.7kΩ (1/4W)", ["#D4A437", "#8B5A2B", "#D22B2B", "#D4A437"], 4700, 2),
    ("resistor-15k", "Resistor 15kΩ (1/4W)", ["#8B5A2B", "#22C55E", "#22C55E", "#D4A437"], 15000, 2),
    ("resistor-47k", "Resistor 47kΩ (1/4W)", ["#D4A437", "#8B5A2B", "#D4A437", "#D4A437"], 47000, 2),
    ("resistor-100k", "Resistor 100kΩ (1/4W)", ["#8B5A2B", "#1A1A1A", "#D4A437", "#D4A437"], 100000, 2),
    ("resistor-1m", "Resistor 1MΩ (1/4W)", ["#8B5A2B", "#1A1A1A", "#22C55E", "#D4A437"], 1000000, 2),
]
for pid, name, bands, ohms, price in RESISTORS:
    D(pid, name, "passive", "resistor", [10, 4, 4], extra={"bands": bands}, price=price,
      summary=name.split(" (")[0] + " carbon-film resistor — the breadboard workhorse for pull-ups, dividers and LED current limiting.",
      behavior="resistor", params={"ohms": ohms},
      ppins=pins_inline(P("A", "other", "io", v=5), P("B", "other", "io", v=5)), mass=0.2,
      mistakes=["Exceeding 1/4 W power rating", "Misreading band order (tolerance band last)", "4.7k written as 4k7 confusion"])

CAPS = [
    ("capacitor-10uf", "Electrolytic Capacitor 10µF 25V", 10, 5),
    ("capacitor-47uf", "Electrolytic Capacitor 47µF 25V", 47, 8),
    ("capacitor-100uf", "Electrolytic Capacitor 100µF 25V", 100, 12),
    ("capacitor-220uf", "Electrolytic Capacitor 220µF 25V", 220, 15),
    ("capacitor-1000uf", "Electrolytic Capacitor 1000µF 16V", 1000, 39),
    ("capacitor-2200uf", "Electrolytic Capacitor 2200µF 16V", 2200, 59),
]
for pid, name, uf, price in CAPS:
    bb = [10 + uf ** 0.5, 10 + uf ** 0.5, 8 + uf ** 0.5 * 0.9]
    D(pid, name, "passive", "electrolytic", [round(v, 1) for v in bb], price=price,
      summary=f"{uf} µF aluminium electrolytic — supply decoupling and smoothing for motor drivers and regulators.",
      behavior="capacitor", params={"uf": uf, "v": 25}, ppins=pins_inline(P("+", "power", "power", v=5, rail="5V"), P("-", "ground", "power")), mass=1 + uf / 200,
      mistakes=["Reversed polarity (violent failure)", "Rating voltage below rail peaks", "Assuming low ESR where switching regulators need it"])
for pid, name, pf, price in [
    ("capacitor-22pf", "Ceramic Capacitor 22pF (crystal load)", 22, 2),
    ("capacitor-10nf", "Ceramic Capacitor 10nF (104 style disc)", 10, 2),
    ("capacitor-1uf", "Ceramic Capacitor 1µF", 1, 3),
]:
    D(pid, name, "passive", "ceramic_cap", [9, 6, 5], price=price,
      summary=f"{pf} pF/nF ceramic capacitor — crystal load caps, bypass and signal coupling.",
      behavior="capacitor", params={"uf": pf / 1000 if pf > 100 else pf / 1e6, "v": 50},
      ppins=pins_inline(P("A", "other", "io", v=5), P("B", "other", "io", v=5)), mass=0.5,
      mistakes=["Non-polar but still needs the right rating", "103 = 10 nF vs 104 = 100 nF confusion", "Cracked discs from lead bending at the body"])
DIODES = [
    ("diode-1n4148", "Switching Diode 1N4148", 9, "Fast small-signal switching diode — logic clamps and small flyback."),
    ("diode-zener-5v1", "Zener Diode 5.1V 1W", 29, "5.1 V zener for reference and input clamp circuits."),
    ("diode-1n5819", "Schottky Diode 1N5819 1A", 19, "Low-drop 1 A schottky — reverse-polarity guards and ORing supplies."),
]
for pid, name, price, summ in DIODES:
    D(pid, name, "passive", "diode", [8, 4, 4], price=price, summary=summ,
      behavior="diode", params={"kind": pid}, ppins=pins_inline(P("A", "other", "io", v=5), P("K", "other", "io", v=5)), mass=0.3,
      mistakes=["Band is the cathode, not anode", "Zeners installed backwards (acting as normal diode)", "Schottky reverse leakage in hot battery circuits"])
TRANS = [
    ("transistor-2n2222", "NPN Transistor 2N2222 (TO-92)", 19, "800 mA general-purpose NPN — first transistor everyone uses for switching loads."),
    ("transistor-s8550", "PNP Transistor S8550 (TO-92)", 19, "Complementary PNP switch transistor — high-side switching with S8050 NPN."),
    ("transistor-tip120", "Darlington Transistor TIP120", 49, "5 A NPN darlington — driving heaters, strips and motors from logic pins (with heatsink)."),
    ("mosfet-irlz44n", "Logic-Level MOSFET IRLZ44N (TO-220)", 59, "47 A logic-level N-channel MOSFET — 5 V gate drive for high-current PWM loads."),
]
for pid, name, price, summ in TRANS:
    bb = [10, 5, 10] if "tip" not in pid and "mosfet" not in pid else [10, 9, 15]
    D(pid, name, "passive", "transistor", bb, price=price, summary=summ,
      behavior="transistor", params={"kind": pid}, ppins=pins_inline(P("B", "other", "in", v=5), P("C", "other", "out", v=12), P("E", "ground", "power")), mass=1,
      mistakes=["TO-92 pinout varies by part (check datasheet!)", "No gate resistor on MOSFETs (ringing)", "Running darlingtons without heatsinks at >1 A"])
LEDS = [
    ("led-3mm-red", "LED 3mm (Red)", "#e23b3b"), ("led-3mm-green", "LED 3mm (Green)", "#39d353"),
    ("led-3mm-blue", "LED 3mm (Blue)", "#4479ff"), ("led-3mm-yellow", "LED 3mm (Yellow)", "#e6c229"),
    ("led-5mm-green", "LED 5mm (Green)", "#39d353"), ("led-5mm-blue", "LED 5mm (Blue)", "#4479ff"),
    ("led-5mm-yellow", "LED 5mm (Yellow)", "#e6c229"), ("led-5mm-white", "LED 5mm (White)", "#f2f4f8"),
    ("led-10mm-red", "LED 10mm (Red)", "#e23b3b"), ("led-10mm-blue", "LED 10mm (Blue)", "#4479ff"),
]
for pid, name, colr in LEDS:
    size = int(pid.split("-")[1].replace("mm", ""))
    D(pid, name, "display", "led", [size, size, size + 3], color=colr, mark=name.split(" ")[-1].strip("()"),
      price=5, summary=f"{size} mm diffused LED — indicator lights with matching {size} mm panel holes.",
      behavior="led", params={"forwardV": 2.0, "currentMa": 15, "color": colr},
      ppins=pins_inline(P("A", "other", "in", v=5), P("K", "other", "in", v=5)), ma=15, mass=0.3,
      mistakes=["No series resistor (instant death)", "Anode/cathode swapped (long leg = anode)", "White/blue need ~3 V, not 2 V"])
D("regulator-lm7805", "LM7805 5V Regulator (TO-220)", "passive", "custom", [10, 9, 15], color="#1A1A1A",
  custom="TO-220 package: black epoxy body + metal tab with hole + 3 legs (IN GND OUT)",
  price=19, summary="Classic 1 A 5 V linear regulator — simple rail conversion with heatsink tab.",
  behavior="power_module", params={"kind": "linear_reg", "v": 5, "maxA": 1},
  ppins=pins_inline(P("IN", "power", "power", v=12, rail="VIN"), P("GND", "ground", "power"), P("OUT", "power", "power", v=5, rail="5V")), mass=2,
  mistakes=["Dropping 12->5 V at 1 A = 7 W of heat (needs heatsink)", "No input/output decoupling caps (oscillation)", "Tab is not ground on some regs (isolated)"])
D("shift-register-74hc595-module", "74HC595 Shift Register Module", "passive", "custom", [22, 21, 10], color="#1553A0",
  custom="Small blue board with 16-pin DIP 74HC595 + 8 output pin holes + 5-pin input header + decoupling cap",
  price=49, summary="8-bit serial-in parallel-out shift register carrier — expanding outputs to 8 LEDs/drivers with 3 wires.",
  behavior="logic", params={"chip": "74HC595", "outputs": 8},
  ppins=pins_edge(V5, GND, P("DS", "spi", "in", v=5), P("SHCP", "spi", "in", v=5), P("STCP", "spi", "in", v=5)), mass=3,
  mistakes=["Forgetting STCP latch pulse (blank outputs)", "MR tied low (outputs held in reset)", "Racing clock/latch on shared SPI buses"])
MECH = [
    ("pan-tilt-sg90-kit", "Pan-Tilt Camera Bracket Kit (2x SG90)", [95, 60, 100], 599,
     "Two-axis servo pan-tilt bracket with mounting plates — camera gimbals and laser pointer rigs.",
     "Two stacked black acrylic brackets + 2 blue SG90 servos + horns; U-joint between plates"),
    ("mecanum-wheel-60", "Mecanum Wheel 60mm", [62, 62, 32], 749,
     "60 mm mecanum wheel with angled rollers — omnidirectional robot platforms for research demos.",
     "Round hub with 9 angled barrel rollers around the rim + centre hex bore"),
    ("omni-wheel-48", "Omni Wheel 48mm (double)", [50, 50, 26], 499,
     "48 mm double omniwheel with rubber rollers — holonomic drive trains.",
     "Twin rubber-roller discs on a centre hub with top rollers facing sideways"),
    ("limit-switch-roller", "Roller Lever Limit Switch", [40, 18, 18], 69,
     "Snap-action micro limit switch with roller lever — end-stops on gantries and arms.",
     "Black micro-switch body with metal roller lever arm + 3 solder tabs"),
    ("drone-frame-f450", "F450 Quadcopter Frame", [280, 280, 60], 1499,
     "Classic F450 glass-fibre quad frame: centre plates + four red arms — the university drone standard.",
     "Two stacked black centre plates + 4 red arms radiating out + motor mounts + landing legs"),
    ("propeller-1045", "Propeller 10x4.5 (CW/CCW pair)", [265, 30, 12], 299,
     "1045 plastic props in CW and CCW pairs — F450-class thrust with 2212 motors.",
     "Two crossed two-blade plastic props with hub circles (show pair flat)"),
    ("bearing-608zz", "Bearing 608ZZ (8x22x7)", [22, 22, 7], 29,
     "Sealed 608ZZ deep-groove bearing — fidget spinners, pulleys and idler wheels.",
     "Steel ring bearing with inner/outer races + orange seals both sides"),
    ("gt2-pulley-20t", "GT2 Pulley 20 Tooth (6.3mm bore)", [16, 16, 16], 99,
     "20 T GT2 timing pulley with grub screws — belt-drive linear motion and 3D-printer axes.",
     "Aluminium toothed pulley cylinder with flanges + bore + 2 grub screws"),
]
for pid, name, bb, price, summ, hint in MECH:
    D(pid, name, "mechanical", "custom", bb, color="#1A1A1A", price=price, summary=summ,
      behavior="mechanical", params={"kind": pid.split("-")[0]},
      ppins=pins_inline(), mass=100, custom=hint)


# ═════════════════════════════════════════════════════════════════════════════
# SECTION F — remaining high-demand parts to complete the 300  (11)
# ═════════════════════════════════════════════════════════════════════════════

D("dht12", "DHT12 Temp & Humidity Sensor (I2C)", "sensor", "dht", [15, 12, 6], mark="DHT12", price=89,
  summary="I2C successor to the DHT11 with a similar blue grid housing — easier bus wiring than the 1-wire DHTs.",
  params={"sensor": "dht12", "interface": "i2c", "typicalMa": 2}, ppins=I2C4(), ma=2, mass=3,
  mistakes=["1-wire libraries won't talk to it (use I2C)", "Pull-ups required on SDA/SCL", "Less accurate than SHT31 despite the similar price"])
D("shtc3", "SHTC3 Ultra-Low-Power Temp & Humidity Sensor", "sensor", "i2c_sensor", [16, 12, 5], mark="SHTC3", price=499,
  summary="Tiny 1.8 uA-average I2C climate sensor — coin-cell weather tags and wearables.",
  params={"sensor": "shtc3", "interface": "i2c", "typicalMa": 0.002}, ppins=I2C4_33(), ma=0.002, mass=1,
  mistakes=["2.1 V minimum supply (not for 1.8 V rails)", "Waking it incorrectly (comms fail until sleep/wake cycle)", "Condensation on the port during cold starts"])
D("pmw3901", "PMW3901 Optical Flow Sensor", "sensor", "custom", [32, 28, 12], color="#1A1A1A",
  custom="Flat black optical-flow module with square lens + 6-pin SPI header + FOV label",
  price=3499, summary="PixArt PMW3901 optical-flow (velocity) sensor over SPI — 2D motion tracking for drones and mobile robots.",
  params={"sensor": "pmw3901", "interface": "spi", "typicalMa": 30},
  ppins=pins_edge(V33, GND, *SPI(3.3)), ma=30, mass=3,
  mistakes=["Needs >4 lux textured ground at 8 cm-ish height", "Mounting vibration blurring flow", "Deltas are in counts, not metres (scale it)"])
D("as5600-encoder", "AS5600 Magnetic Angle Encoder Module", "sensor", "custom", [23, 23, 10], color="#1553A0",
  custom="Round encoder board with centre dip chip hole pattern + 4-pin I2C header + diametral magnet 6x2.5",
  price=199, summary="12-bit contactless magnetic rotary encoder over I2C/analog — joint-angle sensing for robot arms.",
  params={"sensor": "as5600", "interface": "i2c", "typicalMa": 7},
  ppins=I2C4_33(), ma=7, mass=3,
  mistakes=["Magnet not diametral (radial magnets give garbage)", "Air gap over 0.5-3 mm window", "Missing GPO/DIR burn configuration"])
D("level-shifter-8ch", "8-Channel Logic Level Shifter (TXS0108E)", "driver", "level_shifter", [26, 22, 9], price=199,
  summary="8-channel bidirectional level shifter (1.2-3.3 V to 1.65-5.5 V) — 3.3 V sensors on 5 V boards.",
  behavior="logic", params={"chip": "TXS0108E", "channels": 8},
  ppins=pins_dual(P("A1", "gpio", "io", v=3.3), P("A2", "gpio", "io", v=3.3), P("A3", "gpio", "io", v=3.3), P("A4", "gpio", "io", v=3.3),
                   P("B1", "gpio", "io", v=5), P("B2", "gpio", "io", v=5), P("B3", "gpio", "io", v=5), P("B4", "gpio", "io", v=5)),
  ma=1, mass=3,
  mistakes=["Forgetting OE tie-off (outputs disabled)", "Powering VA before VB or vice versa (latch-up)", "Expecting fast push-pull speeds (series pass elements)"])
D("optocoupler-module", "4-Channel Optocoupler Isolation Board (PC817)", "driver", "custom", [55, 28, 14], color="#1553A0",
  custom="Isolation board with 4 PC817 DIP optocouplers + 2 rows of pin headers + labels IN1-4 / OUT1-4",
  price=249, summary="Quad PC817 optocoupler isolation board — separating MCU logic from noisy/high-voltage inputs.",
  behavior="logic", params={"chip": "PC817", "channels": 4},
  ppins=pins_dual(P("IN1", "gpio", "in", v=5), P("IN2", "gpio", "in", v=5),
                   P("OUT1", "gpio", "out", v=5), P("OUT2", "gpio", "out", v=5)),
  ma=5, mass=10,
  mistakes=["Opto current-limit resistors needed on inputs", "CTR degradation over years (design margin)", "Common-ground defeats the isolation"])
D("usb-c-breakout", "USB-C Breakout Board (16-pin)", "passive", "custom", [27, 12, 8], color="#1553A0",
  custom="Tiny USB-C receptacle breakout with 16-pin header + CC resistors + shell pads",
  price=99, summary="USB-C female breakout with CC pull-downs — powering projects and USB-PD experiments.",
  behavior="passive" if False else "logic", params={"kind": "usb_c"},
  ppins=pins_inline(P("VBUS", "power", "power", v=5, rail="5V"), GND, P("CC1", "other", "io", v=5), P("CC2", "other", "io", v=5)), mass=3,
  mistakes=["Missing 5.1 k CC resistors (no power from legacy chargers)", "VBUS diode drop on cheap boards", "Exceeding 3 A on unshunted pins"])
D("breadboard-400-points", "Half-Size Breadboard 400 Points", "passive", "breadboard", [170, 55, 10], price=99,
  summary="400-point half-size solderless breadboard — the middle sibling of the 830-point board.",
  behavior="logic", params={"kind": "breadboard", "points": 400},
  ppins=pins_inline(), mass=35,
  mistakes=["Split power rails in the middle (often two halves!)", "Worn spring contacts on old boards", "Assuming standard rail hole pitch at the ends"])
D("tactile-switch-12mm", "Tactile Push Button 12mm (with cap)", "sensor", "push_button", [12, 12, 15], price=19,
  summary="12 mm square tactile switch with coloured cap — chunky arcade-style panel buttons.",
  params={"kind": "button_12mm"}, ppins=pins_inline(P("1", "other", "in", v=5), P("2", "other", "in", v=5)), mass=3,
  mistakes=["Diagonal vs adjacent pin pairs", "Cap lost (interchangeable sizes)", "Tactile life ~100k presses for panel duty"])
D("slide-switch-spdt", "Slide Switch SPDT (panel mount)", "passive", "custom", [22, 12, 10], color="#1A1A1A",
  custom="Metal slide switch body with actuator nub + 3 solder legs + threaded bushing",
  price=15, summary="SPDT slide switch — power selection and mode toggles on enclosures.",
  behavior="button", params={"kind": "slide_switch", "channels": 2},
  ppins=pins_inline(P("COM", "other", "io", v=5), P("A", "other", "io", v=5), P("B", "other", "io", v=5)), mass=3,
  mistakes=["Middle pin is common, not ground", "Panel nut torque cracking the bushing", "Low current rating on signal-only switches"])
D("motor-mount-lbracket", "N20 Motor Mount L-Bracket", "mechanical", "custom", [20, 16, 16], color="#1A1A1A",
  custom="Small aluminium L-bracket with 2 screw holes + motor clamp slot",
  price=49, summary="L-shaped mounting bracket for N20 micro gearmotors — chassis motor mounts.",
  behavior="mechanical", params={"kind": "bracket"}, ppins=pins_inline(), mass=8,
  mistakes=["Clamp screw crushing the gearbox", "Vibration loosening M2 screws (loctite)", "Bracket shorting motor tabs"])

# ── validation + emit ────────────────────────────────────────────────────────
chk_total(300)
BATCHES = 5
PER = 300 // BATCHES
out = []
for i, d in enumerate(DEV):
    entry = dict(d)
    entry["batch"] = 16 + i // PER
    out.append(entry)
plan = {
    "wave": 3,
    "total": len(out),
    "perBatch": PER,
    "description": "300 researched IoT prototyping components for students & researchers worldwide",
    "devices": out,
}
dst = os.path.join(MODELS3D, "wave3-plan.json")
json.dump(plan, open(dst, "w"), indent=1, ensure_ascii=False)
by_batch = {}
for e in out:
    by_batch.setdefault(e["batch"], []).append(e)
cats = {}
arch_custom = 0
for e in out:
    cats[e["part"]["category"]] = cats.get(e["part"]["category"], 0) + 1
    if e["model"]["archetype"] == "custom":
        arch_custom += 1
print(f"wrote {dst}: {len(out)} devices across batches 16-{16+BATCHES-1} ({PER}/batch)")
print("categories:", json.dumps(cats, sort_keys=True))
print("custom-archetype models (need tweaks.py geometry):", arch_custom)
for b in sorted(by_batch):
    cs = {}
    for e in by_batch[b]:
        cs[e["part"]["category"]] = cs.get(e["part"]["category"], 0) + 1
    print(f"  batch-{b}: {len(by_batch[b])} models {json.dumps(cs, sort_keys=True)}")
