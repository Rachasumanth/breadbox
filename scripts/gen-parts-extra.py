# SPDX-License-Identifier: AGPL-3.0-only
import json, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
M = {m['id']: m for m in json.load(open(os.path.join(ROOT, 'assets/models3d/wave2-manifest.json')))}

# helper to build pin specs: (id, role, dir, extras dict)
def p(id, role, direction, **kw): return (id, role, direction, kw)

def pins_edge(*specs): return {'layout': 'edge', 'specs': list(specs)}
def pins_dual(*specs): return {'layout': 'dual', 'specs': list(specs)}
def pins_inline(*specs): return {'layout': 'inline', 'specs': list(specs)}

VCC5 = p('VCC','power','power',v=5,rail='5V')
VCC33 = p('VCC','power','power',v=3.3,rail='3V3')
GND = p('GND','ground','power',v=0)
IO_OUT = lambda id='OUT': p(id,'gpio','out',v=5)
ADC_OUT = lambda id='AO': p(id,'adc','out',v=5)
GPIO_IN = lambda id='IN': p(id,'gpio','in',v=5)
I2C = lambda: [p('SDA','i2c_sda','io',v=5), p('SCL','i2c_scl','in',v=5)]
SPI = lambda: [p('SCK','spi','in',v=5), p('MOSI','spi','out',v=5), p('MISO','spi','in',v=5)]

D = []
def add(id, name, category, price, summary, behavior, params, pins, **kw):
    m = M[id]
    d = dict(id=id, name=name, category=category, bbox=m['bbox'], color=m.get('color','#1553A0'), price=price,
             summary=summary, behavior=behavior, params=params, pins=pins)
    d.update(kw)
    D.append(d)

# ── boards (7 new) ───────────────────────────────────────────────────────────
ESP_DIG = [f'GPIO{i}' for i in range(0, 34) if i not in (6,7,8,9,10,11)]
add('esp8266-nodemcu-v3','NodeMCU ESP8266 V3','board',249,
    'Budget Wi-Fi MCU board (ESP8266EX, 80 MHz) with 11 usable GPIOs, one ADC and micro-USB. Great for cloud dashboards and MQTT sensors.',
    'mcu_board', {'idleMa':70,'burstMa':300,'clockHz':80000000,'flashBytes':4194304},
    None, boardRules='esp8266', typicalMa=70,
    mistakes=['Feeding 5 V into GPIOs (3.3 V only)','Using GPIO16 for I2C without pull-ups','Powering from a weak 3.3 V source during Wi-Fi bursts'])
add('raspberry-pi-5','Raspberry Pi 5','board',14500,
    'Flagship Linux single-board computer (BCM2712 quad Cortex-A76) for edge AI, cameras and IoT gateways. 40-pin GPIO, USB 3, Gigabit Ethernet, Wi-Fi/BLE.',
    'mcu_board', {'idleMa':600,'burstMa':2500,'clockHz':2400000000,'flashBytes':0},
    None, boardRules='pi5', typicalMa=600, mass=55,
    mistakes=['Powering from a 5 V 2 A phone charger (needs 5 V/5 A USB-C PD)','Using 5 V on 3.3 V GPIO','Forgetting a heatsink under sustained load'])
add('arduino-mega-2560','Arduino Mega 2560 R3','board',899,
    'High-pin-count ATmega2560 board: 54 digital I/O, 16 analog inputs, 4 hardware UARTs. Used for 3D printers, multi-motor robots and large sensor arrays.',
    'mcu_board', {'idleMa':60,'burstMa':120,'clockHz':16000000,'flashBytes':253952},
    None, boardRules='mega', typicalMa=60,
    mistakes=['Powering 5 V servos from the 5V pin','Using D0/D1 while uploading','Exceeding 200 mA total on the 5V rail'])
add('raspberry-pi-4-model-b','Raspberry Pi 4 Model B','board',5200,
    'Classroom Linux SBC (BCM2711 quad Cortex-A72) with 40-pin GPIO, dual micro-HDMI, USB 3 and Gigabit Ethernet. Runs Python, Node-RED and Home Assistant.',
    'mcu_board', {'idleMa':550,'burstMa':1800,'clockHz':1500000000,'flashBytes':0},
    None, boardRules='pi4', typicalMa=550, mass=50,
    mistakes=['Powering from a 5 V 2 A supply (use 5 V 3 A USB-C)','Using 5 V on 3.3 V GPIO','Booting from a corrupted SD card without backup'])
add('arduino-uno-r4-wifi','Arduino Uno R4 WiFi','board',3200,
    'Modern Uno with Renesas RA4M1, ESP32-S3 Wi-Fi/BLE module, 12x8 LED matrix and USB-C. Same shield footprint as the Uno R3.',
    'mcu_board', {'idleMa':70,'burstMa':350,'clockHz':48000000,'flashBytes':262144},
    None, boardRules='uno_r4', typicalMa=70,
    mistakes=['Assuming 5 V tolerance on every pin (RA4M1 is 5 V tolerant, ESP32-S3 is not)','Using 3.3 V-only sensors on 5 V without level shifting','Drawing motor current from the 5V pin'])
add('esp32-cam','ESP32-CAM (OV2640)','board',649,
    'Wi-Fi camera board with ESP32-S, OV2640 2 MP lens, microSD slot and 4 MB PSRAM. Used for smart doorbells, vision IoT and remote monitoring.',
    'mcu_board', {'idleMa':120,'burstMa':500,'clockHz':240000000,'flashBytes':4194304},
    None, boardRules='esp32cam', typicalMa=120,
    mistakes=['Powering from a weak 3.3 V supply during Wi-Fi camera bursts','Using GPIO0/GPIO16 reserved for camera or SD','Forgetting to pull GPIO0 low before flashing'])
add('esp32-s3-devkitc-1','ESP32-S3 DevKitC-1','board',649,
    'Dual-core ESP32-S3 with Wi-Fi/BLE, USB-OTG, PSRAM and vector AI instructions. Ideal for displays, cameras and TinyML at the edge.',
    'mcu_board', {'idleMa':60,'burstMa':350,'clockHz':240000000,'flashBytes':8388608},
    None, boardRules='esp32s3', typicalMa=60,
    mistakes=['Using 5 V on GPIOs (3.3 V only)','Using GPIO0/3/45/46 strapping pins for loads','Powering 5 V peripherals from 3V3'])

# ── sensors ─────────────────────────────────────────────────────────────────
add('mpu6050-imu','MPU6050 6-Axis IMU (GY-521)','sensor',149,
    '6-axis MEMS IMU: 3-axis accelerometer + 3-axis gyroscope + temperature over I2C. Used for balancing robots, drones and gesture detection.',
    'analog_sensor', {'sensor':'mpu6050','interface':'i2c','typicalMa':4},
    pins_edge(VCC5, GND, *I2C(), p('XDA','gpio','io',v=3.3), p('XCL','gpio','out',v=3.3), p('AD0','gpio','in',v=3.3), p('INT','gpio','out',v=3.3)),
    mistakes=['Mounting the board at an angle and forgetting to calibrate','Using 5 V I2C pull-ups on a 3.3 V MCU','Ignoring the gyro drift (needs complementary/Mahony filter)'])
add('hc-sr501-pir','HC-SR501 PIR Motion Sensor','sensor',79,
    'Pyroelectric PIR motion detector with Fresnel dome, 3-7 m range and adjustable sensitivity/delay. Digital HIGH output on motion.',
    'analog_sensor', {'sensor':'pir','digital':True,'typicalMa':0.1},
    pins_edge(VCC5, IO_OUT('OUT'), GND),
    mistakes=['Expecting instant detection (PIR needs ~1 min warm-up)','Mounting near heat/AC vents','Using 3.3 V supply on 5 V-only clones'])
add('bmp280-barometer','BMP280 Barometric Pressure Sensor','sensor',129,
    'Calibrated barometric pressure and temperature sensor over I2C/SPI. Used for altimeters, weather stations and indoor floor detection.',
    'analog_sensor', {'sensor':'bmp280','interface':'i2c','typicalMa':1},
    pins_edge(VCC33, GND, p('SDA','i2c_sda','io',v=3.3), p('SCL','i2c_scl','in',v=3.3), p('CS','spi','in',v=3.3)),
    mistakes=['Powering with 5 V (3.3 V max on most breakouts)','Using the wrong I2C address (0x76 vs 0x77)','Expecting weather-station accuracy without calibration'])
add('bme280-environmental','BME280 Temp / Humidity / Pressure','sensor',249,
    '3-in-1 environmental sensor: temperature, humidity and barometric pressure over I2C/SPI. The go-to indoor weather-station sensor.',
    'analog_sensor', {'sensor':'bme280','interface':'i2c','typicalMa':1},
    pins_edge(VCC33, GND, p('SDA','i2c_sda','io',v=3.3), p('SCL','i2c_scl','in',v=3.3), p('CS','spi','in',v=3.3)),
    mistakes=['Reading faster than the sensor updates (use forced mode)','Placing near a heat source (ESP32/regulator)','Powering from 5 V'])
add('rc522-rfid','RC522 RFID Reader 13.56 MHz','sensor',129,
    '13.56 MHz MIFARE RFID reader/writer with SPI interface and 3.3 V logic. Used for attendance, access control and smart lock projects.',
    'rfid_rc522', {'frequency':'13.56MHz','typicalMa':13},
    pins_edge(p('3V3','power','power',v=3.3,rail='3V3'), GND, p('SDA','spi','in',v=3.3), p('SCK','spi','in',v=3.3), p('MOSI','spi','out',v=3.3), p('MISO','spi','in',v=3.3), p('IRQ','gpio','out',v=3.3), p('RST','gpio','in',v=3.3)),
    mistakes=['Powering from 5 V (3.3 V only)','Using 5 V SPI without level shifting','Holding the card too far from the antenna (>3 cm)'])
add('ds18b20-temperature','DS18B20 Waterproof Temperature Probe','sensor',99,
    '1-Wire digital temperature probe (-55 to +125 C, +/-0.5 C) in a stainless steel waterproof sleeve. Great for soil, water tanks and cold chains.',
    'analog_sensor', {'sensor':'ds18b20','interface':'1-wire','typicalMa':1.5},
    pins_edge(VCC33, GND, p('DQ','gpio','io',v=3.3)),
    mistakes=['Missing the 4.7 kOhm pull-up on DQ','Wiring the bare TO-92 pins in the wrong order (GND-DQ-VCC)','Using a long cable without checking parasitic capacitance'])
add('neo-6m-gps','NEO-6M GPS Module','sensor',449,
    'u-blox NEO-6M GPS/GNSS receiver with ceramic patch antenna and UART. Gives latitude, longitude, speed and UTC time for trackers and weather buoys.',
    'analog_sensor', {'sensor':'gps','interface':'uart','typicalMa':45},
    pins_edge(VCC5, GND, p('TX','uart_tx','out',v=3.3), p('RX','uart_rx','in',v=3.3)),
    mistakes=['Testing indoors (needs clear sky view for a fix)','Crossing TX/RX (GPS TX -> MCU RX)','Powering from 3.3 V when the module needs 5 V'])
add('mq-2-gas','MQ-2 Gas & Smoke Sensor','sensor',119,
    'Tin-dioxide gas sensor for LPG, methane, propane, hydrogen and smoke. Analog AO plus comparator DO output.',
    'analog_sensor', {'sensor':'mq2','typicalMa':150},
    pins_edge(VCC5, GND, IO_OUT('DO'), ADC_OUT('AO')),
    mistakes=['Forgetting the 24-48 h burn-in for accurate readings','Powering the heater from a 3.3 V pin (needs 5 V, ~150 mA)','Treating raw readings as calibrated ppm'])
add('ttp223-touch','TTP223 Capacitive Touch Module','sensor',39,
    'Single-key capacitive touch switch with digital output. No moving parts; can be set to momentary or toggle mode via solder jumpers.',
    'analog_sensor', {'sensor':'touch','digital':True,'typicalMa':0.01},
    pins_edge(VCC5, GND, IO_OUT('OUT')),
    mistakes=['Mounting behind thick metal (reduces sensitivity)','Leaving the pad floating in humid environments','Expecting 5 V output on a 3.3 V-powered clone'])
add('ir-obstacle-sensor','IR Obstacle Avoidance Sensor','sensor',39,
    'Reflective IR emitter/photodiode pair with LM393 comparator and sensitivity trimpot; detects obstacles 2-30 cm away with a digital output.',
    'analog_sensor', {'sensor':'ir_obstacle','digital':True,'typicalMa':15},
    pins_edge(VCC5, GND, IO_OUT('OUT')),
    mistakes=['Direct sunlight or black surfaces reducing range','Trimpot set too close to the threshold (false triggers)','Reversing VCC and GND'])
add('flame-sensor','Flame Sensor Module','sensor',59,
    'IR-sensitive phototransistor (760-1100 nm) for detecting fire/flame within ~1 m. Analog AO and comparator DO outputs.',
    'analog_sensor', {'sensor':'flame','typicalMa':15},
    pins_edge(VCC5, GND, IO_OUT('DO'), ADC_OUT('AO')),
    mistakes=['Using it as a calibrated temperature sensor','Mounting near sunlight/IR remotes (false positives)','Not adding a series resistor to the LED indicator'])
add('sound-sensor-ky038','Sound Sensor KY-038','sensor',69,
    'Electret microphone + LM393 comparator for clap, knock and sound-level detection. Analog AO and digital DO outputs.',
    'analog_sensor', {'sensor':'sound','typicalMa':5},
    pins_edge(VCC5, GND, IO_OUT('DO'), ADC_OUT('AO')),
    mistakes=['Expecting dB-accurate SPL values','Setting the trimpot threshold too low (noise triggers)','Powering from a noisy rail (add 100 nF decoupling)'])
add('rotary-encoder-module','KY-040 Rotary Encoder Module','sensor',79,
    'Infinite-turn incremental rotary encoder with push switch (CLK, DT, SW). Used for menus, volume and motor feedback.',
    'analog_sensor', {'sensor':'rotary_encoder','digital':True,'typicalMa':1},
    pins_edge(GND, VCC5, p('SW','gpio','out',v=5), p('DT','gpio','out',v=5), p('CLK','gpio','out',v=5)),
    mistakes=['Missing pull-ups on CLK/DT (module has weak 10 kOhm ones)','Not debouncing in software','Counting edges on both pins without quadrature decoding'])
add('joystick-module','KY-023 2-Axis Joystick Module','sensor',99,
    'Two potentiometers (VRX/VRY) plus a push switch (SW) on a thumbstick. Used for robot control, menus and camera pan/tilt.',
    'analog_sensor', {'sensor':'joystick','typicalMa':1},
    pins_edge(GND, VCC5, ADC_OUT('VRX'), ADC_OUT('VRY'), p('SW','gpio','out',v=5)),
    mistakes=['Assuming the centre is exactly 512 (calibrate it)','Powering from 3.3 V and expecting full 5 V swing','Forgetting SW is active-low with a pull-up'])
add('potentiometer-10k','10k Potentiometer with Knob','passive',19,
    'Three-terminal rotary potentiometer (10 kOhm) for analog voltage dividers, threshold knobs and calibration inputs.',
    'analog_sensor', {'sensor':'potentiometer','typicalMa':0.1},
    pins_inline(p('VCC','power','power',v=5,rail='5V'), p('OUT','adc','out',v=5), p('GND','ground','power',v=0)),
    mistakes=['Connecting only two terminals and leaving the wiper floating','Expecting a linear response from a log-taper pot','Drawing current from the wiper into a heavy load'])
add('bh1750-light','BH1750 Digital Light Sensor','sensor',129,
    'Calibrated ambient light sensor with 16-bit lux output over I2C (1-65535 lx). Used for smart lighting and greenhouse monitoring.',
    'analog_sensor', {'sensor':'bh1750','interface':'i2c','typicalMa':0.2},
    pins_edge(VCC33, GND, p('SDA','i2c_sda','io',v=3.3), p('SCL','i2c_scl','in',v=3.3), p('ADDR','gpio','in',v=3.3)),
    mistakes=['Covering the optical window with opaque tape/glue','Using the wrong I2C address after tying ADDR high','Powering from 5 V'])
add('vl53l0x-tof','VL53L0X Time-of-Flight Distance Sensor','sensor',299,
    'Laser-ranging ToF sensor with millimetre resolution up to ~2 m over I2C. Better than ultrasonic for small robots and liquid-level sensing.',
    'analog_sensor', {'sensor':'vl53l0x','interface':'i2c','typicalMa':20},
    pins_edge(VCC33, GND, p('SDA','i2c_sda','io',v=3.3), p('SCL','i2c_scl','in',v=3.3), p('XSHUT','gpio','in',v=3.3)),
    mistakes=['Using 5 V on VCC (3.3 V only)','Pointing at glass or very dark surfaces (poor return)','Not changing the I2C address when using two sensors'])
add('hx711-load-cell','HX711 + 5kg Load Cell Kit','sensor',249,
    '24-bit strain-gauge amplifier (HX711) plus a 5 kg aluminium load cell for digital scales, force sensing and inventory bins.',
    'analog_sensor', {'sensor':'hx711','typicalMa':1.5},
    pins_edge(VCC33, GND, p('DT','gpio','out',v=3.3), p('SCK','gpio','in',v=3.3)),
    mistakes=['Mounting the load cell in the wrong direction (arrow must point along load)','Using a 5 V supply with a 3.3 V MCU without level shifting','Skipping tare calibration'])
add('acs712-current','ACS712 20A Current Sensor','sensor',179,
    'Hall-effect linear current sensor (+/-20 A) with 100 mV/A output and 2.1 kV isolation. Used for energy monitoring and motor current sensing.',
    'analog_sensor', {'sensor':'acs712','typicalMa':10},
    pins_edge(VCC5, GND, p('OUT','adc','out',v=5)),
    mistakes=['Exceeding the 20 A range (saturates)','Forgetting the 2.5 V mid-point offset (bidirectional current)','Using a 5 V ADC with a 3.3 V MCU'])
add('water-level-sensor','Water Level Sensor Module','sensor',59,
    'Conductive PCB water-level sensor with exposed parallel traces; analog output rises with immersion depth. Used in tanks and plant systems.',
    'analog_sensor', {'sensor':'water_level','typicalMa':5},
    pins_edge(VCC5, GND, p('S','adc','out',v=5)),
    mistakes=['Leaving it powered in water (electrolysis/corrosion)','Using it for drinking water (copper traces)','Expecting linear depth readings'])
add('lm35-temperature','LM35 Analog Temperature Sensor','sensor',49,
    'Precision analog temperature sensor (10 mV/C, 0-100 C) in a TO-92 package. Simple 3-pin analog input for any MCU with an ADC.',
    'analog_sensor', {'sensor':'lm35','typicalMa':0.06},
    pins_edge(p('VCC','power','power',v=5,rail='5V'), p('OUT','adc','out',v=5), GND),
    mistakes=['Reversing the TO-92 pinout (VCC-OUT-GND)','Using a 3.3 V ADC reference without scaling','Mounting far from the measured surface'])
add('mq-135-air-quality','MQ-135 Air Quality Sensor','sensor',119,
    'Air-quality sensor for NH3, NOx, alcohol, benzene, smoke and CO2 trend sensing. Analog AO and comparator DO outputs.',
    'analog_sensor', {'sensor':'mq135','typicalMa':150},
    pins_edge(VCC5, GND, IO_OUT('DO'), ADC_OUT('AO')),
    mistakes=['Treating it as a calibrated CO2 ppm meter','Forgetting the heater burn-in','Powering the heater from a GPIO pin'])
add('hall-sensor-a3144','A3144 Hall Effect Sensor Module','sensor',39,
    'Digital Hall-effect switch that goes LOW in a magnetic field. Used for RPM counting, door/window sensing and endstops.',
    'analog_sensor', {'sensor':'hall','digital':True,'typicalMa':5},
    pins_edge(VCC5, GND, IO_OUT('OUT')),
    mistakes=['Using a magnet that is too weak or too far','Forgetting the open-collector output needs a pull-up','Mounting near ferrous metal that distorts the field'])
add('pulse-heart-sensor','MAX30102 Pulse / Heart-Rate Sensor','sensor',149,
    'Optical pulse oximeter and heart-rate sensor (red + IR LEDs, I2C) for wearable and health-IoT prototypes.',
    'analog_sensor', {'sensor':'max30102','interface':'i2c','typicalMa':50},
    pins_edge(VCC33, GND, p('SDA','i2c_sda','io',v=3.3), p('SCL','i2c_scl','in',v=3.3), p('INT','gpio','out',v=3.3)),
    mistakes=['Expecting medical-grade readings from a fingertip clone','Using 5 V on VCC (3.3 V only)','Reading raw FIFO without motion compensation'])
add('fingerprint-r503','R503 Fingerprint Sensor Module','sensor',899,
    'Capacitive fingerprint sensor with onboard template matching and UART interface. Used for biometric attendance and smart locks.',
    'analog_sensor', {'sensor':'fingerprint','interface':'uart','typicalMa':40},
    pins_edge(VCC33, GND, p('TX','uart_tx','out',v=3.3), p('RX','uart_rx','in',v=3.3)),
    mistakes=['Connecting TX-TX instead of crossing TX/RX','Using 5 V power (3.3 V only)','Not enrolling fingerprints before verification'])

# ── actuators / displays ────────────────────────────────────────────────────
add('mg996r-servo','MG996R Metal-Gear Servo','actuator',349,
    'High-torque metal-gear servo (9.4 kg.cm at 4.8 V) for robot arms, steering and heavy lids. Needs a dedicated 5-6 V supply.',
    'servo', {'minPulseUs':500,'maxPulseUs':2500,'stallCurrentA':2.5,'noLoadCurrentA':0.1,'nominalV':5,'angleRangeDeg':180},
    pins_edge(p('SIG','pwm','in',v=5), p('VCC','power','power',v=5,rail='5V'), GND), typicalMa=500,
    mistakes=['Powering from the Arduino 5V pin (brownout)','Forgetting the common ground with the MCU','Commanding beyond 0-180 degrees (mechanical stall)'])
add('ws2812b-led-strip','WS2812B Addressable RGB Strip','display',249,
    '8 individually addressable RGB LEDs (WS2812B, 5 V) on a flexible strip with a single-wire data input. Used for status bars and ambient IoT feedback.',
    'display_generic', {'displayType':'strip','pixels':8,'currentMa':480},
    pins_edge(p('5V','power','power',v=5,rail='5V'), p('DIN','gpio','in',v=5), GND), typicalMa=480,
    mistakes=['Driving from a GPIO pin (needs 5 V and up to ~480 mA)','No 330-470 Ohm series resistor on DIN','No 470-1000 uF bulk capacitor across 5 V/GND'])
add('rgb-led-module','RGB LED Module','display',39,
    'Common-cathode RGB LED breakout with current-limiting resistors. Three PWM inputs (R, G, B) mix any colour.',
    'display_generic', {'displayType':'rgb','currentMa':60},
    pins_edge(p('R','pwm','in',v=5), p('G','pwm','in',v=5), p('B','pwm','in',v=5), GND), typicalMa=60,
    mistakes=['Connecting the LED directly to 5 V without resistors','Assuming common cathode (some modules are common anode)','Driving all three channels at full current from one pin'])
add('active-buzzer-5v','5V Active Buzzer','actuator',29,
    'Fixed-tone active buzzer (approx. 2.3 kHz) that beeps when powered from a DC level. Simpler than a piezo for alarms.',
    'buzzer', {'freqHz':2300,'currentMa':30,'active':True},
    pins_edge(p('PLUS','gpio','in',v=5), p('MINUS','ground','power',v=0)), typicalMa=30,
    mistakes=['Driving directly from a 3.3 V GPIO (quiet or no sound)','Reversing polarity','Using a transistor without a flyback diode'])
add('28byj-48-stepper','28BYJ-48 Geared Stepper Motor','actuator',129,
    '5 V unipolar geared stepper (1:64, 5.625 deg/step) for precise low-speed positioning. Pair with a ULN2003 driver board.',
    'stepper', {'stepAngleDeg':5.625,'gearRatio':64,'nominalV':5,'phaseCurrentMa':250},
    pins_edge(p('C1','gpio','in',v=5), p('C2','gpio','in',v=5), p('C3','gpio','in',v=5), p('C4','gpio','in',v=5), p('COM','power','power',v=5,rail='5V')), typicalMa=250,
    mistakes=['Driving coils directly from MCU pins (use ULN2003)','Energising all coils continuously (overheats)','Expecting high speed (geared for torque)'])
add('nema17-stepper','NEMA 17 Stepper Motor','actuator',699,
    '1.8 deg bipolar stepper motor (42x42 mm frame, ~1.5 A/phase) for 3D printers, CNC and robot joints. Needs a current-limiting driver (A4988/DRV8825/TMC2209).',
    'stepper', {'stepAngleDeg':1.8,'nominalV':12,'phaseCurrentA':1.5},
    pins_edge(p('A+','motor_out','power',v=12,rail='VM'), p('A-','motor_out','power',v=12,rail='VM'), p('B+','motor_out','power',v=12,rail='VM'), p('B-','motor_out','power',v=12,rail='VM')), typicalMa=1200,
    mistakes=['Connecting to a motor driver without setting the current limit','Hot-plugging coils while powered (kills the driver)','Assuming colour-code order matches coil pairs (measure with a meter)'])
add('solenoid-lock-12v','12V Solenoid Cabinet Lock','actuator',449,
    'Fail-secure 12 V solenoid latch for smart lockers and cabinets. Needs a MOSFET/relay driver and a flyback diode.',
    'solenoid', {'nominalV':12,'currentA':1.2},
    pins_edge(p('PLUS','power','power',v=12,rail='VM'), p('MINUS','ground','power',v=0)), typicalMa=1200,
    mistakes=['Driving from a logic pin (needs ~1.2 A at 12 V)','No flyback diode (voltage spike kills the MOSFET)','Energising continuously (solenoid overheats)'])

# ── drivers ─────────────────────────────────────────────────────────────────
add('uln2003-stepper-driver','ULN2003 Stepper Driver Board','driver',69,
    'Seven-channel Darlington array board with a 5-pin connector for the 28BYJ-48 stepper. 5-12 V, ~500 mA per channel.',
    'motor_driver', {'type':'uln2003','dropV':0.9,'maxCurrentA':0.5,'logicVoltage':5},
    pins_edge(p('IN1','gpio','in',v=5), p('IN2','gpio','in',v=5), p('IN3','gpio','in',v=5), p('IN4','gpio','in',v=5), p('VCC','power','power',v=5,rail='5V'), GND, p('OUT1','motor_out','power',v=5,rail='OUT'), p('OUT2','motor_out','power',v=5,rail='OUT'), p('OUT3','motor_out','power',v=5,rail='OUT'), p('OUT4','motor_out','power',v=5,rail='OUT')), typicalMa=60,
    mistakes=['Powering the stepper from the 5V logic pin','Reversing the 5-pin stepper connector','Forgetting the common ground'])
add('drv8833-motor-driver','DRV8833 Dual Motor Driver','driver',179,
    'Low-voltage dual H-bridge (1.5 A per channel, 2.7-10.8 V) with PWM and sleep control. Great upgrade from L9110S for small robots.',
    'motor_driver', {'type':'drv8833','dropV':0.2,'maxCurrentA':1.5,'logicVoltage':5},
    pins_dual(p('VCC','power','power',v=5,rail='5V'), GND, p('AIN1','gpio','in',v=5), p('AIN2','gpio','in',v=5), p('BIN1','gpio','in',v=5), p('BIN2','gpio','in',v=5), p('STBY','gpio','in',v=5), p('AOUT1','motor_out','power',v=5,rail='OUT'), p('AOUT2','motor_out','power',v=5,rail='OUT'), p('BOUT1','motor_out','power',v=5,rail='OUT'), p('BOUT2','motor_out','power',v=5,rail='OUT')), typicalMa=10,
    mistakes=['Leaving nSLEEP floating (driver stays asleep)','Exceeding 10.8 V motor supply','Using PWM above ~50 kHz'])
add('l9110s-motor-driver','L9110S Dual Motor Driver','driver',69,
    'Tiny dual H-bridge board (2.5-12 V, ~0.8 A/channel) with two L9110S ICs. Cheap way to drive two small TT motors.',
    'motor_driver', {'type':'l9110s','dropV':0.5,'maxCurrentA':0.8,'logicVoltage':5},
    pins_dual(p('VCC','power','power',v=5,rail='5V'), GND, p('IA','gpio','in',v=5), p('IB','gpio','in',v=5), p('OA','motor_out','power',v=5,rail='OUT'), p('OB','motor_out','power',v=5,rail='OUT')), typicalMa=10,
    mistakes=['Expecting brake mode (L9110S only has forward/reverse/coast)','Driving >0.8 A per channel','No common ground with the MCU'])
add('a4988-stepper-driver','A4988 Stepper Driver (StepStick)','driver',149,
    'Microstepping bipolar stepper driver (8-35 V, 1-2 A) with STEP/DIR interface, adjustable current limit and up to 1/16 microstepping.',
    'motor_driver', {'type':'a4988','dropV':0.3,'maxCurrentA':2.0,'logicVoltage':5},
    pins_dual(p('VDD','power','power',v=5,rail='5V'), GND, p('STEP','gpio','in',v=5), p('DIR','gpio','in',v=5), p('EN','gpio','in',v=5), p('MS1','gpio','in',v=5), p('MS2','gpio','in',v=5), p('MS3','gpio','in',v=5), p('RST','gpio','in',v=5), p('SLP','gpio','in',v=5), p('VMOT','power','power',v=12,rail='VM'), p('1A','motor_out','power',v=12,rail='OUT'), p('1B','motor_out','power',v=12,rail='OUT'), p('2A','motor_out','power',v=12,rail='OUT'), p('2B','motor_out','power',v=12,rail='OUT')), typicalMa=15,
    mistakes=['Setting Vref without measuring (overheats motor/driver)','Hot-plugging the motor (destroys the driver)','Forgetting the 100 uF bulk capacitor on VMOT'])
add('pca9685-servo-driver','PCA9685 16-Channel PWM Driver','driver',179,
    'I2C 16-channel 12-bit PWM controller for servos and LEDs. Only two I2C wires control up to 16 servos with a separate 5-6 V servo rail.',
    'motor_driver', {'type':'pca9685','dropV':0.0,'maxCurrentA':0.5,'logicVoltage':5},
    pins_edge(VCC5, GND, p('SDA','i2c_sda','io',v=5), p('SCL','i2c_scl','in',v=5), p('OE','gpio','in',v=5), p('V+','power','power',v=5,rail='VM')), typicalMa=10,
    mistakes=['Powering servos from the 5V logic pin instead of V+','Forgetting the common ground between V+ supply and MCU','Setting PWM frequency above 50 Hz for analog servos'])
add('irf520-mosfet-module','IRF520 MOSFET Switch Module','driver',79,
    'Logic-level MOSFET switch for PWM dimming and switching DC loads up to ~5 A (with heatsink) at 0-24 V. Uses a SIG input and screw terminals.',
    'relay', {'type':'mosfet','maxSwitchedA':5,'triggerActiveHigh':True},
    pins_edge(p('IN','gpio','in',v=5,label='SIG'), p('VIN','power','power',v=5,rail='5V'), GND, p('V+','power','power',v=12,rail='VM'), p('V-','ground','power',v=0)), typicalMa=5,
    mistakes=['IRF520 needs ~10 V gate drive for full saturation (use a logic-level MOSFET for 3.3 V)','Switching AC mains (not rated for AC)','No flyback diode on inductive loads'])

# ── displays ────────────────────────────────────────────────────────────────
add('tm1637-7seg-display','TM1637 4-Digit 7-Segment Display','display',99,
    '4-digit red 7-segment LED display with TM1637 controller on a 2-wire interface (CLK/DIO). Ideal for clocks, counters and timers.',
    'display_generic', {'displayType':'sevenseg','digits':4,'currentMa':20},
    pins_edge(VCC5, GND, p('DIO','gpio','io',v=5), p('CLK','gpio','in',v=5)), typicalMa=20,
    mistakes=['Using 5 V on the 3.3 V-only clones','Missing pull-ups on DIO/CLK (module usually has 10 kOhm)','Blocking interrupts with long bit-banged writes'])
add('max7219-led-matrix','MAX7219 8x8 LED Matrix Module','display',149,
    '8x8 red LED dot-matrix driven by a MAX7219 serial controller. Cascadable for scrolling text and pixel art.',
    'display_generic', {'displayType':'matrix','pixels':64,'currentMa':120},
    pins_edge(VCC5, GND, p('DIN','spi','in',v=5), p('CS','spi','in',v=5), p('CLK','spi','in',v=5)), typicalMa=120,
    mistakes=['Powering many cascaded matrices from the 5V logic pin','Forgetting the 10 kOhm resistor on ISET (brightness)','Rotating the module 180 degrees in code (orientation)'])
add('ili9341-tft-spi','ILI9341 2.4 inch TFT SPI Display','display',449,
    '240x320 colour TFT LCD with ILI9341 controller over SPI. Used for graphical dashboards, gauges and camera previews.',
    'display_generic', {'displayType':'tft','width':240,'height':320,'currentMa':70},
    pins_edge(VCC5, GND, p('CS','spi','in',v=3.3), p('RST','gpio','in',v=3.3), p('DC','gpio','out',v=3.3), p('MOSI','spi','out',v=3.3), p('SCK','spi','in',v=3.3), p('LED','power','power',v=3.3,rail='3V3')), typicalMa=70,
    mistakes=['Powering the backlight LED without a current-limiting resistor','Using 5 V logic on the 3.3 V-only display inputs','Running out of RAM with a full 240x320 framebuffer on an Uno'])
add('lcd-20x4-i2c','20x4 LCD with I2C Backpack','display',349,
    '20-character, 4-line character LCD with PCF8574 I2C backpack (4 wires). More room than 16x2 for menus and sensor dashboards.',
    'lcd_16x2_i2c', {'address':39,'cols':20,'rows':4,'currentMa':30},
    pins_edge(GND, VCC5, p('SDA','i2c_sda','io',v=5), p('SCL','i2c_scl','in',v=5)), typicalMa=30,
    mistakes=['Using the 16x2 library without calling begin(20, 4)','Setting the I2C address wrong (0x27 vs 0x3F)','Forgetting the contrast trimpot'])

# ── connectivity ────────────────────────────────────────────────────────────
add('hc-05-bluetooth','HC-05 Bluetooth SPP Module','connectivity',249,
    'Classic Bluetooth 2.0 SPP serial module (2.4 GHz, ~10 m). Lets a phone or PC send UART commands to a robot.',
    'comm_module', {'protocol':'bluetooth-spp','baud':9600},
    pins_edge(VCC5, GND, p('TXD','uart_tx','out',v=3.3), p('RXD','uart_rx','in',v=3.3), p('STATE','gpio','out',v=3.3), p('KEY','gpio','in',v=3.3)), typicalMa=30,
    mistakes=['Connecting 5 V logic directly to RXD (use a divider)','Entering AT mode without holding KEY high at power-up','Pairing with the wrong default PIN (1234 or 0000)'])
add('sim800l-gsm-module','SIM800L GSM/GPRS Module','connectivity',399,
    'Quad-band 2G GSM/GPRS module for SMS, calls and mobile data. UART control, 3.4-4.4 V supply with ~2 A bursts.',
    'comm_module', {'protocol':'gsm','baud':9600},
    pins_edge(p('VCC','power','power',v=4.0,rail='VM'), GND, p('TXD','uart_tx','out',v=2.8), p('RXD','uart_rx','in',v=2.8), p('RST','gpio','in',v=2.8), p('DTR','gpio','in',v=2.8)), typicalMa=120,
    mistakes=['Powering from the Arduino 5V pin (needs 2 A bursts)','Using 5 V logic on RXD/TXD (2.8 V)','Expecting 2G service where networks are sunset'])
add('nrf24l01-module','nRF24L01+ 2.4GHz Transceiver','connectivity',129,
    'Low-power 2.4 GHz packet radio (SPI, ~100 m with PA+LNA). Used for wireless sensor nodes and remote controls.',
    'comm_module', {'protocol':'nrf24','band':'2.4GHz'},
    pins_dual(p('VCC','power','power',v=3.3,rail='3V3'), GND, p('CSN','spi','in',v=3.3), p('CE','gpio','in',v=3.3), p('SCK','spi','in',v=3.3), p('MOSI','spi','out',v=3.3), p('MISO','spi','in',v=3.3), p('IRQ','gpio','out',v=3.3)), typicalMa=14,
    mistakes=['Powering from 5 V (3.3 V only)','No 10-100 uF decoupling capacitor across VCC/GND','Using the same address/pipe for TX and RX'])
add('lora-sx1278-module','LoRa SX1278 Ra-02 433MHz','connectivity',349,
    'Long-range low-power LoRa transceiver (433 MHz, km-scale line of sight) over SPI. Used for farm, campus and city sensor networks.',
    'comm_module', {'protocol':'lora','band':'433MHz'},
    pins_dual(p('3V3','power','power',v=3.3,rail='3V3'), GND, p('NSS','spi','in',v=3.3), p('SCK','spi','in',v=3.3), p('MOSI','spi','out',v=3.3), p('MISO','spi','in',v=3.3), p('DIO0','gpio','out',v=3.3), p('RST','gpio','in',v=3.3)), typicalMa=120,
    mistakes=['Using 5 V power/logic (3.3 V only)','Using an antenna without matching 433 MHz','Not respecting regional duty-cycle limits'])
add('esp-01-wifi','ESP-01 ESP8266 Wi-Fi Module','connectivity',149,
    'Bare ESP8266 serial-to-Wi-Fi transceiver on an 8-pin 2x4 header. Adds Wi-Fi to any Arduino over UART with AT commands.',
    'comm_module', {'protocol':'wifi-uart','baud':115200},
    pins_dual(p('VCC','power','power',v=3.3,rail='3V3'), GND, p('TX','uart_tx','out',v=3.3), p('RX','uart_rx','in',v=3.3), p('CH_PD','gpio','in',v=3.3), p('RST','gpio','in',v=3.3), p('GPIO0','gpio','io',v=3.3), p('GPIO2','gpio','io',v=3.3)), typicalMa=80,
    mistakes=['Powering from 5 V (3.3 V only, ~300 mA bursts)','Leaving CH_PD floating (module stays off)','Pulling GPIO0 low at boot unless flashing'])
add('usb-ttl-ch340-adapter','USB-to-TTL CH340 Adapter','connectivity',129,
    'USB-A to TTL serial adapter (CH340G) with 5 V/3.3 V selection and TX/RX/GND pins. Used for flashing and debugging 3.3 V/5 V MCUs.',
    'comm_module', {'protocol':'usb-uart','baud':115200},
    pins_edge(p('5V','power','power',v=5,rail='5V'), p('3V3','power','power',v=3.3,rail='3V3'), p('TXD','uart_tx','out',v=3.3), p('RXD','uart_rx','in',v=3.3), GND), typicalMa=20,
    mistakes=['Leaving the jumper on 5 V when flashing a 3.3 V board','Connecting TX-TX instead of crossing TX/RX','Powering the target board and USB-TTL at the same time (backfeed)'])

# ── power ───────────────────────────────────────────────────────────────────
add('tp4056-charger-module','TP4056 Li-ion Charger Module','power',49,
    'Single-cell 18650/LiPo linear charger (1 A max) with USB input and protection output (DW01 + FS8205).',
    'power_module', {'type':'charger','chargeCurrentA':1.0},
    pins_edge(p('IN+','power','power',v=5,rail='5V'), p('IN-','ground','power',v=0), p('B+','power','power',v=4.2,rail='BAT'), p('B-','ground','power',v=0), p('OUT+','power','power',v=4.2,rail='BAT'), p('OUT-','ground','power',v=0)), typicalMa=2,
    mistakes=['Charging at 1 A from a weak USB port','Connecting the load to B+/B- instead of OUT+/OUT-','No heatsink/airflow at 1 A (board gets hot)'])
add('lm2596-buck-converter','LM2596 Buck Converter','power',79,
    'Adjustable step-down DC-DC converter (4-35 V in, up to 2-3 A out, 1.25-30 V). Used to make 5 V from a 12 V or 24 V supply.',
    'power_module', {'type':'buck','maxCurrentA':2.0,'inputMinV':4.0,'inputMaxV':35.0},
    pins_edge(p('IN+','power','power',v=12,rail='VM'), p('IN-','ground','power',v=0), p('OUT+','power','power',v=5,rail='5V'), p('OUT-','ground','power',v=0)), typicalMa=5,
    mistakes=['Setting the output voltage BEFORE connecting the load','Expecting 3 A without a heatsink (2 A realistic)','Reversing input polarity (instant death)'])
add('mt3608-boost-converter','MT3608 Boost Converter','power',59,
    'Adjustable step-up DC-DC converter (2-24 V in, up to 28 V out, ~1-2 A). Boosts a LiPo or 5 V rail to 9/12 V for solenoids and fans.',
    'power_module', {'type':'boost','maxCurrentA':1.0,'inputMinV':2.0,'inputMaxV':24.0},
    pins_edge(p('IN+','power','power',v=5,rail='5V'), p('IN-','ground','power',v=0), p('OUT+','power','power',v=9,rail='VM'), p('OUT-','ground','power',v=0)), typicalMa=5,
    mistakes=['Setting output voltage before connecting the load','Drawing more than ~1 A from a small input rail','Reversing input polarity'])
add('lipo-battery-3v7','3.7V LiPo Battery 2000mAh','power',299,
    'Rechargeable single-cell lithium-polymer pouch (3.7 V nominal, 4.2 V full, 2000 mAh) with JST/leads. Pairs with TP4056 and boost converters.',
    'power_source', {'chemistry':'li-po','vocV':4.2,'rintOhm':0.08,'capacityMah':2000,'maxDischargeA':2,'nominalV':3.7},
    pins_inline(p('PLUS','power','power',v=4.2,rail='BAT'), p('MINUS','ground','power',v=0)), typicalMa=0,
    mistakes=['Puncturing or bending the pouch','Discharging below 3.0 V (permanent damage)','Charging without a proper CC/CV charger'])
add('breadboard-power-module','Breadboard Power Supply Module','power',79,
    'Dual-rail breadboard power supply (3.3 V / 5 V selectable) from a 6-12 V DC barrel jack or USB. Plugs directly into breadboard power rails.',
    'power_module', {'type':'breadboard-psu','inputMinV':6.0,'inputMaxV':12.0,'maxCurrentA':0.7},
    pins_edge(p('VIN','power','power',v=9,rail='VIN'), p('GND','ground','power',v=0), p('3V3','power','power',v=3.3,rail='3V3'), p('5V','power','power',v=5,rail='5V')), typicalMa=5,
    mistakes=['Inserting the module backwards into the breadboard rails','Using a 12 V adapter with both rails loaded at 700 mA (regulator overheats)','Leaving both jumpers off (no output)'])
add('solar-panel-5v','5V Solar Panel 1W','power',299,
    'Small polycrystalline solar panel (~5-6 V open circuit, 1 W) for outdoor IoT nodes and STEM energy-harvesting projects.',
    'power_source', {'chemistry':'solar','vocV':6.0,'rintOhm':1.2,'capacityMah':0,'maxDischargeA':0.3,'nominalV':5},
    pins_inline(p('PLUS','power','power',v=6,rail='VIN'), p('MINUS','ground','power',v=0)), typicalMa=0,
    mistakes=['Connecting directly to a LiPo without a charge controller','Expecting full power in shade/indoors','Reversing polarity on the load'])

# ── passives / logic ────────────────────────────────────────────────────────
add('resistor-10k','Resistor 10kΩ','passive',2,
    '10 kOhm 1/4 W axial resistor for pull-ups, pull-downs and voltage dividers.',
    'resistor', {'resistanceOhm':10000,'maxWatt':0.25},
    pins_inline(p('1','other','io',v=5), p('2','other','io',v=5)),
    mistakes=['Using a 10k pull-up on fast I2C lines without checking rise time','Confusing 10k (brown-black-orange) with 1k (brown-black-red)'])
add('resistor-1k','Resistor 1kΩ','passive',2,
    '1 kOhm 1/4 W axial resistor for base current limiting, LED current limiting and dividers.',
    'resistor', {'resistanceOhm':1000,'maxWatt':0.25},
    pins_inline(p('1','other','io',v=5), p('2','other','io',v=5)),
    mistakes=['Using 1k for a 5 V LED without checking current (~3 mA, dim)','Confusing 1k (brown-black-red) with 10k (brown-black-orange)'])
add('capacitor-100nf-ceramic','100nF Ceramic Capacitor','passive',3,
    '0.1 uF 50 V ceramic disc capacitor for high-frequency decoupling next to ICs and sensors.',
    'capacitor', {'capacitanceUf':0.1,'maxV':50},
    pins_inline(p('1','other','io',v=5), p('2','other','io',v=5)),
    mistakes=['Using an electrolytic capacitor in reverse polarity','Placing the decoupling cap far from the IC supply pin','Expecting bulk energy storage from 100 nF'])
add('diode-1n4007','1N4007 Rectifier Diode','passive',3,
    '1 A 1000 V silicon rectifier diode for reverse-polarity protection and relay/motor flyback snubbing.',
    'diode', {'forwardV':0.7,'maxCurrentA':1.0},
    pins_inline(p('A','other','in',v=5), p('K','other','in',v=5)),
    mistakes=['Reversing cathode band orientation in flyback clamps','Using 1N4007 for fast PWM (slow recovery; use Schottky)','Exceeding 1 A average current'])
add('transistor-bc547','BC547 NPN Transistor','passive',3,
    'Small-signal NPN transistor (45 V, 100 mA, hFE ~300) in TO-92 for low-side switching and signal amplification.',
    'transistor', {'type':'npn','gain':300,'maxCurrentA':0.1},
    pins_inline(p('C','other','io',v=5), p('B','other','in',v=5), p('E','other','io',v=0)),
    mistakes=['Swapping collector and emitter (pinout is C-B-E looking at the flat face)','Missing base resistor (GPIO damage)','Driving a motor directly (100 mA limit)'])
add('level-shifter-4ch','4-Channel Logic Level Shifter','passive',49,
    'Bidirectional 4-channel level shifter (HV 5 V <-> LV 3.3 V) using BSS138 MOSFETs. Essential for 3.3 V MCUs talking to 5 V sensors.',
    'logic', {'channels':4,'highV':5,'lowV':3.3},
    pins_dual(p('LV','power','power',v=3.3,rail='3V3'), p('HV','power','power',v=5,rail='5V'), GND, p('LV1','gpio','io',v=3.3), p('LV2','gpio','io',v=3.3), p('LV3','gpio','io',v=3.3), p('LV4','gpio','io',v=3.3), p('HV1','gpio','io',v=5), p('HV2','gpio','io',v=5), p('HV3','gpio','io',v=5), p('HV4','gpio','io',v=5)), typicalMa=1,
    mistakes=['Connecting HV and LV supplies backwards','Using it for high-speed SPI above ~10 MHz without checking rise time','Not sharing GND between both sides'])

# ── mechanical ──────────────────────────────────────────────────────────────
add('jumper-wires-dupont','Dupont Jumper Wire Set','mechanical',79,
    '40-piece 20 cm Dupont jumper wire set (male-male, male-female, female-female) for breadboard and module wiring.',
    'mechanical', {}, pins_inline(), mass=40,
    mistakes=['Using loose fitting jumpers on high-current motor lines','Mixing M-M/M-F/F-F types when buying','Reusing bent/damaged pins (intermittent connections)'])
add('breadboard-830-points','830-Point Full Breadboard','mechanical',89,
    'Full-size 830 tie-point solderless breadboard with two power rails for prototyping circuits without soldering.',
    'mechanical', {}, pins_inline(), mass=30,
    mistakes=['Plugging into the same 5-hole column by mistake (shorts)','Crossing the centre channel with DIP ICs (shorts opposite pins)','Using it for >1 A motor currents'])
add('robot-chassis-2wd-kit','2WD Robot Chassis Kit','mechanical',299,
    'Acrylic 2WD robot car chassis kit with plates, standoffs, 2x TT motor mounts, wheels and caster. The base for line followers and rovers.',
    'mechanical', {}, pins_inline(), mass=250,
    mistakes=['Mounting the caster too low/high (rocker)','Over-tightening acrylic screws (cracks)','Putting the battery above the caster (tips over)'])
add('wheel-65mm-rubber','65mm Rubber Wheel','mechanical',39,
    'Spare 65 mm rubber-tread wheel with white hub for TT gear motors. Press-fit on the double-D output shaft.',
    'mechanical', {}, pins_inline(), mass=15,
    mistakes=['Forcing the wheel on the wrong side of the shaft (hub cracks)','Using different wheel diameters left/right (robot pulls)','Letting tread wear unevenly (slip)'])

# map boardRules key to TS builder name
BOARD_TS = {
    'esp8266': "rules('esp8266-nodemcu-v3','ESP8266EX',3.3,{digital:gpio(0,16), analog:['A0'], pwm:gpio(0,16), i2c:{sda:'GPIO4',scl:'GPIO5'}, spi:{mosi:'GPIO7',miso:'GPIO6',sck:'GPIO5',ss:'GPIO15'}, uart:{tx:'GPIO1',rx:'GPIO3'}, interrupt:gpio(0,16), rails:[{id:'3V3',source:'usb_or_vin_regulator',maxMa:500,minV:3.0,note:'3.3 V rail from the onboard regulator'},{id:'VIN',source:'external',minV:5,maxV:10}]})",
    'pi5': "rules('raspberry-pi-5','BCM2712',3.3,{digital:gpio(2,27), analog:[], pwm:gpio(2,27), i2c:{sda:'GPIO2',scl:'GPIO3'}, spi:{mosi:'GPIO10',miso:'GPIO9',sck:'GPIO11',ss:'GPIO8'}, uart:{tx:'GPIO14',rx:'GPIO15'}, interrupt:gpio(2,27), rails:[{id:'5V',source:'usb_c_5v5a',maxMa:5000,minV:4.75,note:'5 V GPIO header rail (shared with USB-C PD input)'},{id:'3V3',source:'onboard_buck',maxMa:1000,minV:3.2}]})",
    'pi4': "rules('raspberry-pi-4-model-b','BCM2711',3.3,{digital:gpio(2,27), analog:[], pwm:gpio(2,27), i2c:{sda:'GPIO2',scl:'GPIO3'}, spi:{mosi:'GPIO10',miso:'GPIO9',sck:'GPIO11',ss:'GPIO8'}, uart:{tx:'GPIO14',rx:'GPIO15'}, interrupt:gpio(2,27), rails:[{id:'5V',source:'usb_c_3a',maxMa:3000,minV:4.75,note:'5 V GPIO header rail'},{id:'3V3',source:'onboard_buck',maxMa:1000,minV:3.2}]})",
    'mega': "rules('arduino-mega-2560','ATmega2560',5,{digital:['D0','D1','D2','D3','D4','D5','D6','D7','D8','D9','D10','D11','D12','D13','D14','D15','D16','D17','D18','D19','D20','D21','D22','D23','D24','D25','D26','D27','D28','D29','D30','D31','D32','D33','D34','D35','D36','D37','D38','D39','D40','D41','D42','D43','D44','D45','D46','D47','D48','D49','D50','D51','D52','D53'], analog:analog(0,15), pwm:['D2','D3','D4','D5','D6','D7','D8','D9','D10','D11','D12','D13','D44','D45','D46'], i2c:{sda:'D20',scl:'D21'}, spi:{mosi:'D51',miso:'D50',sck:'D52',ss:'D53'}, uart:{tx:'D1',rx:'D0'}, interrupt:['D2','D3','D18','D19','D20','D21'], rails:[{id:'5V',source:'usb_or_vin_regulator',maxMa:500,minV:4.5,note:'USB ~500 mA; VIN regulator thermally limited'},{id:'3V3',source:'ftdi',maxMa:50,minV:3.0},{id:'VIN',source:'external',minV:7,maxV:12}]})",
    'uno_r4': "rules('arduino-uno-r4-wifi','RA4M1',5,{rails:[{id:'5V',source:'usb_c_or_vin_regulator',maxMa:1000,minV:4.5,note:'USB-C 5 V or VIN regulator'},{id:'3V3',source:'onboard_buck',maxMa:500,minV:3.0},{id:'VIN',source:'external',minV:6,maxV:24}]})",
    'esp32cam': "rules('esp32-cam','ESP32-S',3.3,{digital:['GPIO0','GPIO1','GPIO2','GPIO3','GPIO4','GPIO12','GPIO13','GPIO14','GPIO15','GPIO16'], analog:['GPIO2','GPIO4','GPIO12','GPIO13','GPIO14','GPIO15'], pwm:['GPIO2','GPIO4','GPIO12','GPIO13','GPIO14','GPIO15'], i2c:{sda:'GPIO14',scl:'GPIO15'}, spi:{mosi:'GPIO13',miso:'GPIO12',sck:'GPIO14',ss:'GPIO15'}, uart:{tx:'GPIO1',rx:'GPIO3'}, interrupt:['GPIO2','GPIO4','GPIO12','GPIO13','GPIO14','GPIO15'], strapping:['GPIO0','GPIO2','GPIO12','GPIO15'], inputOnly:[], flash:[], adc2:['GPIO0','GPIO2','GPIO4','GPIO12','GPIO13','GPIO14','GPIO15'], rails:[{id:'3V3',source:'onboard_regulator',maxMa:600,minV:3.0,note:'3.3 V rail from USB-TTL adapter or 5 V pin'},{id:'VIN',source:'external',minV:5,maxV:5.5}]})",
    'esp32s3': "rules('esp32-s3-devkitc-1','ESP32-S3',3.3,{digital:gpio(0,21).concat(gpio(35,48)), analog:['GPIO1','GPIO2','GPIO3','GPIO4','GPIO5','GPIO6','GPIO7','GPIO8','GPIO9','GPIO10','GPIO11','GPIO12','GPIO13','GPIO14','GPIO15','GPIO16','GPIO17','GPIO18','GPIO19','GPIO20','GPIO21'], pwm:gpio(0,21).concat(gpio(35,48)), i2c:{sda:'GPIO8',scl:'GPIO9'}, spi:{mosi:'GPIO11',miso:'GPIO13',sck:'GPIO12',ss:'GPIO10'}, uart:{tx:'GPIO43',rx:'GPIO44'}, interrupt:gpio(0,21).concat(gpio(35,48)), strapping:['GPIO0','GPIO3','GPIO45','GPIO46'], inputOnly:[], flash:[], adc2:[], rails:[{id:'3V3',source:'usb_or_vin_regulator',maxMa:600,minV:3.0,note:'3.3 V rail from onboard regulator'},{id:'VIN',source:'external',minV:5,maxV:12}]})",
}

# build TS
ts = []
ts.append('''// AUTO-GENERATED by scripts/gen-parts-extra.py — do not edit by hand; edit the generator/manifest and re-run.
import type { BoardRules, ComponentPackage, Offer, Pin, PinDirection, PinRole, Vec3 } from '@breadbox/schema';

const Q0: [number, number, number, number] = [0, 0, 0, 1];
const CHECKED = '2026-12-18T00:00:00.000Z';

function offer(vendor: 'robocraze' | 'zbotic', sku: string, query: string, priceInr: number): Offer {
  const url = vendor === 'robocraze' ? `https://robocraze.com/search?q=${encodeURIComponent(query)}` : `https://zbotic.in/?s=${encodeURIComponent(query)}`;
  return { vendor, sku, url, priceMinor: Math.round(priceInr * 100), currency: 'INR', inStock: true, checkedAt: CHECKED };
}

function gpio(from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(`GPIO${i}`);
  return out;
}
function analog(from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(`A${i}`);
  return out;
}

interface RuleOpts {
  digital?: string[];
  analog?: string[];
  pwm?: string[];
  i2c?: { sda: string; scl: string };
  spi?: { mosi: string; miso: string; sck: string; ss: string };
  uart?: { tx: string; rx: string };
  interrupt?: string[];
  strapping?: string[];
  inputOnly?: string[];
  flash?: string[];
  adc2?: string[];
  rails?: BoardRules['rails'];
}
function rules(boardId: string, mcu: string, logicVoltage: number, opts: RuleOpts = {}): BoardRules {
  const digital = opts.digital ?? ['D0','D1','D2','D3','D4','D5','D6','D7','D8','D9','D10','D11','D12','D13'];
  const analogPins = opts.analog ?? ['A0','A1','A2','A3','A4','A5'];
  return {
    boardId, mcu, logicVoltage, brownoutV: logicVoltage === 5 ? 2.7 : 2.43,
    digitalPins: digital,
    pwmPins: opts.pwm ?? digital.filter((d) => ['D3','D5','D6','D9','D10','D11'].includes(d)),
    analogPins,
    i2c: opts.i2c ?? { sda: 'A4', scl: 'A5' },
    spi: opts.spi ?? { mosi: 'D11', miso: 'D12', sck: 'D13', ss: 'D10' },
    uart: opts.uart ?? { tx: 'D1', rx: 'D0' },
    interruptPins: opts.interrupt ?? digital.filter((d) => ['D2','D3'].includes(d)),
    pinCurrentRecommendedMa: logicVoltage === 5 ? 20 : 12,
    pinCurrentAbsoluteMa: 40,
    chipTotalMa: 200,
    ...(opts.strapping ? { strappingPins: opts.strapping } : {}),
    ...(opts.inputOnly ? { inputOnlyPins: opts.inputOnly } : {}),
    ...(opts.flash ? { flashPins: opts.flash } : {}),
    ...(opts.adc2 ? { adc2Pins: opts.adc2 } : {}),
    rails: opts.rails ?? [
      { id: '5V', source: 'usb_or_vin_regulator', maxMa: 500, minV: 4.5, note: 'USB ~500 mA; VIN regulator thermally limited' },
      { id: '3V3', source: 'ftdi', maxMa: 50, minV: 3.0, note: '3.3 V comes from the USB-UART bridge; ~50 mA max' },
      { id: 'VIN', source: 'external', minV: 7, maxV: 12 },
    ],
  };
}

interface PinSpec {
  id: string; role: PinRole; dir: PinDirection; v?: number; rail?: string; label?: string; caps?: string[]; maxMa?: number; fiveV?: boolean; req?: boolean;
}
const P = (id: string, role: PinRole, dir: PinDirection, extra: Omit<PinSpec, 'id' | 'role' | 'dir'> = {}): PinSpec => ({ id, role, dir, ...extra });

function mkPin(s: PinSpec, x: number, y: number): Pin {
  return {
    id: s.id, label: s.label, position: [Math.round(x * 100) / 100, Math.round(y * 100) / 100, 0], normal: [0, 0, 1],
    role: s.role, direction: s.dir,
    voltageDomain: s.v ?? (s.role === 'ground' ? 0 : 5),
    ...(s.rail ? { rail: s.rail } : {}),
    ...(s.caps ? { capabilities: s.caps } : {}),
    ...(s.maxMa !== undefined ? { maxCurrentMa: s.maxMa } : {}),
    ...(s.fiveV !== undefined ? { fiveVoltTolerant: s.fiveV } : {}),
    ...(s.req ? { required: s.req } : {}),
  };
}

function spread(bbox: Vec3, n: number, margin = 3.0): number[] {
  const w = bbox[0];
  if (n <= 1) return [0];
  const spacing = Math.min(2.54, (w - 2 * margin) / (n - 1));
  const total = spacing * (n - 1);
  return Array.from({ length: n }, (_, i) => -total / 2 + i * spacing);
}

function layoutPins(bbox: Vec3, layout: string, specs: PinSpec[]): Pin[] {
  const [w, d] = bbox;
  if (layout === 'inline') {
    return specs.map((s, i) => mkPin(s, specs.length === 1 ? 0 : -w * 0.3 + (i * w * 0.6) / (specs.length - 1), 0));
  }
  if (layout === 'dual') {
    const top = specs.slice(0, Math.ceil(specs.length / 2));
    const bottom = specs.slice(Math.ceil(specs.length / 2));
    const tx = spread(bbox, top.length);
    const bx = spread(bbox, bottom.length);
    return [
      ...top.map((s, i) => mkPin(s, tx[i], d / 2)),
      ...bottom.map((s, i) => mkPin(s, bx[i], -d / 2)),
    ];
  }
  const xs = spread(bbox, specs.length);
  return specs.map((s, i) => mkPin(s, xs[i], d / 2));
}

function boardPins(bbox: Vec3, r: BoardRules): Pin[] {
  const [w, d] = bbox;
  const analogSet = new Set(r.analogPins);
  const digitalOnly = r.digitalPins.filter((id) => !analogSet.has(id));
  const pins: Pin[] = [];
  const topXs = spread(bbox, digitalOnly.length, 5);
  digitalOnly.forEach((id, i) => {
    pins.push({ id, position: [Math.round(topXs[i] * 100) / 100, d / 2 - 2, 2], normal: [0, 0, 1], role: 'gpio', direction: 'io', voltageDomain: r.logicVoltage, fiveVoltTolerant: r.logicVoltage === 5, maxCurrentMa: r.pinCurrentRecommendedMa, capabilities: ['digital', ...(r.pwmPins.includes(id) ? ['pwm'] : [])] });
  });
  const botXs = spread(bbox, r.analogPins.length + 4, 5);
  r.analogPins.forEach((id, i) => {
    pins.push({ id, position: [Math.round(botXs[i] * 100) / 100, -d / 2 + 2, 2], normal: [0, 0, 1], role: 'adc', direction: 'io', voltageDomain: r.logicVoltage, fiveVoltTolerant: r.logicVoltage === 5, capabilities: ['digital', 'adc'] });
  });
  const pwr = r.rails.map((rail) => ({ id: rail.id, rail: rail.id }));
  pwr.push({ id: 'GND', rail: undefined as unknown as string });
  pwr.slice(0, 4).forEach((pw, i) => {
    const idx = r.analogPins.length + i;
    const x = botXs[idx] ?? (w / 2 - 4 - i * 3);
    const isGnd = pw.id === 'GND';
    pins.push({ id: isGnd ? 'GND' : pw.id, position: [Math.round(x * 100) / 100, -d / 2 + 2, 2], normal: [0, 0, 1], role: isGnd ? 'ground' : 'power', direction: 'power', voltageDomain: isGnd ? 0 : (pw.id === '3V3' ? 3.3 : 5), ...(isGnd ? {} : { rail: pw.id }) });
  });
  return pins;
}

interface PartDef {
  id: string; name: string; category: ComponentPackage['category']; bbox: Vec3; color?: string; price: number; summary: string;
  behavior: NonNullable<ComponentPackage['behavioral']>['kind']; params?: Record<string, number | string | boolean>;
  pins?: { layout: string; specs: PinSpec[] }; rules?: BoardRules; typicalMa?: number; mass?: number; mistakes?: string[];
}

function part(d: PartDef): ComponentPackage {
  const pins = d.rules ? boardPins(d.bbox, d.rules) : layoutPins(d.bbox, d.pins?.layout ?? 'inline', d.pins?.specs ?? []);
  return {
    schemaVersion: '0.1', id: d.id, name: d.name, category: d.category,
    shape: { kind: 'box', size: d.bbox, color: d.color ?? '#1553A0' },
    mechanical: { model: `models/${d.id}.glb`, bbox: d.bbox, massGrams: d.mass ?? 5, frames: [{ id: 'mount', type: 'mount', position: [0, 0, 0], rotation: Q0 }] },
    electrical: { pins, ...(d.rules ? { boardRules: d.rules } : {}), ...(d.typicalMa !== undefined ? { typicalCurrentMa: d.typicalMa } : {}) },
    behavioral: { kind: d.behavior, params: d.params ?? {} },
    sourcing: {
      offers: [offer('robocraze', `RC-${d.id.toUpperCase()}`, d.name.toLowerCase(), d.price), offer('zbotic', `ZB-${d.id.toUpperCase()}`, d.name.toLowerCase(), Math.max(1, Math.round(d.price * 0.95)))],
      kitTags: ['iot100'],
    },
    education: { summary: d.summary, ...(d.mistakes ? { commonMistakes: d.mistakes } : {}) },
  };
}

function spec(s: PinSpec): string {
  const e = [s.v !== undefined ? `v: ${s.v}` : '', s.rail ? `rail: '${s.rail}'` : '', s.label ? `label: '${s.label}'` : '', s.caps ? `caps: ${JSON.stringify(s.caps)}` : '', s.maxMa !== undefined ? `maxMa: ${s.maxMa}` : '', s.fiveV !== undefined ? `fiveV: ${s.fiveV}` : '', s.req ? 'req: true' : ''].filter(Boolean).join(', ');
  return `P('${s.id}', '${s.role}', '${s.dir}'${e ? `, { ${e} }` : ''})`;
}
function pinBlock(p: PartDef['pins']): string {
  if (!p) return 'pins: undefined';
  return `pins: { layout: '${p.layout}', specs: [${p.specs.map(spec).join(', ')}] }`;
}
''')

def py_spec(sp):
    id, role, direction, kw = sp
    e = []
    if 'v' in kw: e.append(f"v: {kw['v']}")
    if 'rail' in kw: e.append(f"rail: '{kw['rail']}'")
    if 'label' in kw: e.append(f"label: '{kw['label']}'")
    if 'caps' in kw: e.append(f"caps: {json.dumps(kw['caps'])}")
    if 'maxMa' in kw: e.append(f"maxMa: {kw['maxMa']}")
    if 'fiveV' in kw: e.append(f"fiveV: {str(kw['fiveV']).lower()}")
    if 'req' in kw: e.append("req: true")
    return f"P('{id}', '{role}', '{direction}'" + (f", {{ {', '.join(e)} }}" if e else "") + ")"

def pinBlock(p):
    if not p: return 'pins: undefined'
    return f"pins: {{ layout: '{p['layout']}', specs: [{', '.join(py_spec(x) for x in p['specs'])}] }}"

# emit array
lines = ['', 'export const EXTRA_PARTS: ComponentPackage[] = [']
for d in D:
    cat = d['category']
    # color per category default
    lines.append('  part({')
    lines.append(f"    id: '{d['id']}', name: {json.dumps(d['name'])}, category: '{cat}', bbox: {json.dumps(d['bbox'])}, color: '{d['color']}', price: {d['price']},")
    lines.append(f"    summary: {json.dumps(d['summary'])},")
    lines.append(f"    behavior: '{d['behavior']}', params: {json.dumps(d['params'])},")
    if d.get('boardRules'):
        lines.append(f"    rules: {BOARD_TS[d['boardRules']]},")
    else:
        lines.append(f"    {pinBlock(d['pins'])},")
    extras = []
    if d.get('typicalMa') is not None: extras.append(f"typicalMa: {d['typicalMa']}")
    if d.get('mass') is not None: extras.append(f"mass: {d['mass']}")
    if extras: lines.append('    ' + ', '.join(extras) + ',')
    if d.get('mistakes'): lines.append(f"    mistakes: {json.dumps(d['mistakes'])},")
    lines.append('  }),')
lines.append('];')
ts.append('\n'.join(lines))
open(os.path.join(ROOT, 'packages/catalog/src/parts-extra.ts'),'w').write('\n'.join(ts) + '\n')
print('generated parts-extra.ts', len(D), 'parts')
print('ids:', ','.join(d['id'] for d in D))
