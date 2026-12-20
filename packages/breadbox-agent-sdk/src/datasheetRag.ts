// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Curated verified datasheet snippets and pure TypeScript hybrid RAG retriever
 * (BM25 lexical scoring + hashed character-ngram cosine similarity + exact
 * part-ID/alias/pin boosting) with provenance citations and budget truncation.
 *
 * Zero external network calls or vector database dependencies.
 */

export type DatasheetSection =
  | 'electrical'
  | 'pinout'
  | 'timing'
  | 'interface'
  | 'power'
  | 'mechanical'
  | 'constraints'
  | 'wiring';

export interface DatasheetSource {
  document: string;
  publisher: string;
  revision?: string;
  sectionRef?: string;
}

export interface DatasheetSnippet {
  id: string;
  partId: string;
  partName: string;
  aliases: readonly string[];
  section: DatasheetSection;
  title: string;
  content: string;
  keywords: readonly string[];
  pins?: readonly string[];
  source: DatasheetSource;
  verified: true;
}

export interface DatasheetCitation {
  snippetId: string;
  partId: string;
  section: DatasheetSection;
  title: string;
  source: DatasheetSource;
  formatted: string;
}

export interface DatasheetRetrievalHit {
  snippet: DatasheetSnippet;
  citation: DatasheetCitation;
  score: number;
  bm25Score: number;
  cosineScore: number;
  exactBoost: number;
  matchedTerms: string[];
  matchedPins: string[];
  truncatedContent?: boolean;
}

export interface RetrieveOptions {
  /** Maximum number of snippets to return. Defaults to 5. */
  topK?: number;
  /** Optional filter restricting results to specific part IDs or aliases. */
  partIds?: readonly string[];
  /** Optional filter restricting results to specific sections. */
  sections?: readonly DatasheetSection[];
  /** Maximum total character budget across returned snippet contents. */
  maxChars?: number;
  /** Maximum approximate token budget (~4 chars/token) across returned contents. */
  maxTokens?: number;
  /** Allow truncating the final snippet on a word boundary to fit budget. Defaults to true. */
  allowPartialLast?: boolean;
  /** Minimum combined score threshold. Defaults to 0.05. */
  minScore?: number;
  /** Hybrid fusion weights. */
  weights?: {
    bm25?: number;
    cosine?: number;
    exact?: number;
  };
}

export interface DatasheetRetrievalResult {
  query: string;
  hits: DatasheetRetrievalHit[];
  citations: DatasheetCitation[];
  totalChars: number;
  estimatedTokens: number;
  truncated: boolean;
  droppedCount: number;
}

export const CORE_DATASHEET_SNIPPETS: readonly DatasheetSnippet[] = [
  // ───────────────────────────── Boards / MCUs ─────────────────────────────
  {
    id: 'arduino-uno-r3:electrical',
    partId: 'arduino-uno-r3',
    partName: 'Arduino Uno R3',
    aliases: ['uno', 'uno r3', 'atmega328p', 'arduino uno'],
    section: 'electrical',
    title: 'Electrical Ratings & Logic Levels',
    content:
      'ATmega328P MCU at 16 MHz, 32 KB Flash (0.5 KB bootloader), 2 KB SRAM, 1 KB EEPROM. Logic level is 5V. Recommended VIN input 7-12V (absolute max 6-20V via NCP1117 linear regulator). Per-pin DC current max 40 mA absolute (20 mA recommended); total VCC/GND current max 200 mA. Onboard 3.3V LP2985 rail supplies max 50 mA (150 mA peak on clones—do not power ESP8266/Wi-Fi directly). Typical board draw ~50 mA.',
    keywords: ['5v', 'vin', 'current', 'flash', 'sram', 'regulator', 'logic', 'atmega328p'],
    pins: ['5V', '3V3', 'VIN', 'GND', 'IOREF'],
    source: { document: 'ATmega328P Datasheet / Arduino Uno R3 Spec', publisher: 'Microchip / Arduino', revision: 'DS40002061B', sectionRef: '§29' },
    verified: true,
  },
  {
    id: 'arduino-uno-r3:pinout',
    partId: 'arduino-uno-r3',
    partName: 'Arduino Uno R3',
    aliases: ['uno', 'uno r3', 'atmega328p', 'arduino uno'],
    section: 'pinout',
    title: 'Digital, PWM, Analog & Bus Pinout',
    content:
      '14 digital I/O pins D0-D13. Hardware PWM on D3, D5, D6, D9, D10, D11 (~490 Hz; D5/D6 ~980 Hz). External interrupts on D2 (INT0) and D3 (INT1). UART Serial on D0 (RX) and D1 (TX) shared with USB-serial converter. SPI on D10 (SS), D11 (MOSI), D12 (MISO), D13 (SCK). 6 analog inputs A0-A5 (10-bit ADC, 0-5V default). I2C (TWI) on A4 (SDA) and A5 (SCL), also mirrored on dedicated SDA/SCL header pins. Dimensions 68.6 x 53.4 mm.',
    keywords: ['pwm', 'i2c', 'spi', 'uart', 'adc', 'interrupt', 'serial', 'timer'],
    pins: ['D0', 'D1', 'D2', 'D3', 'D5', 'D6', 'D9', 'D10', 'D11', 'D12', 'D13', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'SDA', 'SCL', 'MOSI', 'MISO', 'SCK', 'SS', 'RX', 'TX'],
    source: { document: 'Arduino Uno R3 Pinout Reference', publisher: 'Arduino', revision: 'A000066', sectionRef: 'Pin Mapping' },
    verified: true,
  },
  {
    id: 'arduino-nano-v3:electrical',
    partId: 'arduino-nano-v3',
    partName: 'Arduino Nano V3',
    aliases: ['nano', 'nano v3', 'arduino nano', 'atmega328p nano'],
    section: 'electrical',
    title: 'Electrical Ratings & Compact Form Factor',
    content:
      'ATmega328P at 16 MHz, 5V logic, 32 KB Flash, 2 KB SRAM, 1 KB EEPROM. Recommended VIN 7-12V (absolute 6-20V). Typical board draw ~45 mA. Max 20 mA recommended (40 mA absolute) per GPIO pin. 3V3 pin comes from FT232RL/CH340 USB-serial chip (~50 mA max; clones often weaker—do not power high-current radios). Compact breadboard-friendly footprint 45 x 18 mm.',
    keywords: ['5v', 'vin', 'compact', 'breadboard', 'current', 'ch340', 'ft232'],
    pins: ['5V', '3V3', 'VIN', 'GND1', 'GND2', 'RESET'],
    source: { document: 'Arduino Nano V3 Specification', publisher: 'Arduino', revision: 'A000005', sectionRef: 'Tech Specs' },
    verified: true,
  },
  {
    id: 'arduino-nano-v3:pinout',
    partId: 'arduino-nano-v3',
    partName: 'Arduino Nano V3',
    aliases: ['nano', 'nano v3', 'arduino nano'],
    section: 'pinout',
    title: 'Nano V3 Pinout & Analog-Only Pins',
    content:
      'Digital I/O D0-D13 (PWM on D3, D5, D6, D9, D10, D11). External interrupts D2, D3. UART D0 (RX)/D1 (TX). SPI D10 (SS), D11 (MOSI), D12 (MISO), D13 (SCK). 8 analog inputs A0-A7 (10-bit ADC). Note: A6 and A7 are strictly analog-input-only (no digitalRead/digitalWrite or internal pull-up). I2C on A4 (SDA) and A5 (SCL).',
    keywords: ['a6', 'a7', 'analog only', 'pwm', 'i2c', 'spi', 'uart', 'pullup'],
    pins: ['D2', 'D3', 'D5', 'D6', 'D9', 'D10', 'D11', 'D12', 'D13', 'A0', 'A4', 'A5', 'A6', 'A7', 'SDA', 'SCL'],
    source: { document: 'Arduino Nano V3 Pinout Reference', publisher: 'Arduino', revision: 'A000005', sectionRef: 'Pin Mapping' },
    verified: true,
  },
  {
    id: 'arduino-mega-2560:electrical',
    partId: 'arduino-mega-2560',
    partName: 'Arduino Mega 2560 R3',
    aliases: ['mega', 'mega 2560', 'atmega2560', 'arduino mega'],
    section: 'electrical',
    title: 'Electrical Ratings & Memory',
    content:
      'ATmega2560 MCU at 16 MHz, 256 KB Flash (8 KB bootloader), 8 KB SRAM, 4 KB EEPROM. 5V logic level. Recommended VIN 7-12V (6-20V limits). Per-pin DC current 20 mA recommended (40 mA absolute); 3.3V pin max 50 mA. Total port current limits apply (200 mA per VCC/GND bank). Dimensions 101.5 x 53.3 mm.',
    keywords: ['5v', 'atmega2560', 'flash', 'sram', 'vin', 'ports', 'high io'],
    pins: ['5V', '3V3', 'VIN', 'GND'],
    source: { document: 'ATmega2560 Datasheet / Arduino Mega Spec', publisher: 'Microchip / Arduino', revision: 'DS40002211A', sectionRef: '§31' },
    verified: true,
  },
  {
    id: 'arduino-mega-2560:pinout',
    partId: 'arduino-mega-2560',
    partName: 'Arduino Mega 2560 R3',
    aliases: ['mega', 'mega 2560', 'atmega2560'],
    section: 'pinout',
    title: 'Mega 2560 Expanded Bus & Interrupt Pinout',
    content:
      '54 digital I/O pins (D0-D53), 15 PWM outputs (D2-D13, D44-D46), 16 analog inputs (A0-A15). 4 hardware UARTs: Serial (D0/D1), Serial1 (D19 RX1/D18 TX1), Serial2 (D17 RX2/D16 TX2), Serial3 (D15 RX3/D14 TX3). I2C on D20 (SDA) and D21 (SCL) — different from Uno! SPI on D50 (MISO), D51 (MOSI), D52 (SCK), D53 (SS). External interrupts on D2, D3, D18, D19, D20, D21.',
    keywords: ['uart', 'serial1', 'serial2', 'serial3', 'i2c', 'spi', 'pwm', 'interrupt', '54 digital'],
    pins: ['D14', 'D15', 'D16', 'D17', 'D18', 'D19', 'D20', 'D21', 'D44', 'D45', 'D46', 'D50', 'D51', 'D52', 'D53', 'SDA', 'SCL', 'MOSI', 'MISO', 'SCK', 'SS'],
    source: { document: 'Arduino Mega 2560 R3 Pinout', publisher: 'Arduino', revision: 'A000067', sectionRef: 'Pin Mapping' },
    verified: true,
  },
  {
    id: 'esp32-devkit-v1:electrical',
    partId: 'esp32-devkit-v1',
    partName: 'ESP32 DevKit V1 (30-pin)',
    aliases: ['esp32', 'esp32 devkit', 'esp32-wroom-32', 'devkit v1', 'wroom'],
    section: 'electrical',
    title: 'Electrical Ratings, Wi-Fi/BLE & Power',
    content:
      'Dual-core Xtensa LX6 up to 240 MHz, 520 KB SRAM, 4 MB Flash, 2.4 GHz Wi-Fi (802.11 b/g/n) + Bluetooth Classic/BLE 4.2. Strictly 3.3V logic — GPIOs are NOT 5V tolerant (use level shifter or voltage divider for 5V sensors like HC-SR04 ECHO). Typical active current ~80 mA; Wi-Fi TX peaks up to 300-500 mA (ensure 5V USB or buck supply can deliver >=600 mA). Deep sleep ~10 uA (chip; higher with USB-UART/AMS1117 quiescent).',
    keywords: ['3.3v', 'not 5v tolerant', 'wifi', 'ble', 'bluetooth', 'current', 'deep sleep', 'peak'],
    pins: ['3V3', 'VIN', 'GND', 'EN'],
    source: { document: 'ESP32-WROOM-32 Datasheet', publisher: 'Espressif Systems', revision: 'v3.4', sectionRef: '§4' },
    verified: true,
  },
  {
    id: 'esp32-devkit-v1:pinout',
    partId: 'esp32-devkit-v1',
    partName: 'ESP32 DevKit V1 (30-pin)',
    aliases: ['esp32', 'esp32 devkit', 'esp32-wroom-32', 'devkit v1'],
    section: 'pinout',
    title: 'GPIO Constraints, Strapping Pins, ADC2 & Buses',
    content:
      'Input-only pins (NO output driver, NO internal pull-up/pull-down): GPIO34, GPIO35, GPIO36 (VP), GPIO39 (VN). Strapping pins affect boot: GPIO0 (must not be held LOW at boot), GPIO2 (must be floating/LOW for flashing), GPIO12 (MTDI: HIGH selects 1.8V flash and breaks boot!), GPIO15 (boot log). Avoid GPIO6-GPIO11 (internal SPI flash). Default I2C: GPIO21 (SDA), GPIO22 (SCL). VSPI: GPIO18 (SCK), GPIO19 (MISO), GPIO23 (MOSI), GPIO5 (CS). ADC2 channels (GPIO0,2,4,12-15,25-27) CANNOT be read reliably while Wi-Fi is active — use ADC1 (GPIO32-39) for analog sensors with Wi-Fi. Safe general PWM/output pins: GPIO4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33.',
    keywords: ['strapping', 'input only', 'adc1', 'adc2', 'wifi', 'i2c', 'spi', 'boot', 'pwm', 'dac'],
    pins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO15', 'GPIO16', 'GPIO17', 'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23', 'GPIO25', 'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39', 'SDA', 'SCL'],
    source: { document: 'ESP32 Series Datasheet', publisher: 'Espressif Systems', revision: 'v4.3', sectionRef: '§2.2 / §3.1' },
    verified: true,
  },
  {
    id: 'esp32-s3-devkitc-1:electrical',
    partId: 'esp32-s3-devkitc-1',
    partName: 'ESP32-S3 DevKitC-1',
    aliases: ['esp32-s3', 'esp32s3', 's3', 'devkitc-1', 'esp32 s3'],
    section: 'electrical',
    title: 'Electrical Ratings, Native USB & AI Vector Extensions',
    content:
      'Dual-core Xtensa LX7 up to 240 MHz with SIMD/vector instructions, 512 KB SRAM (commonly paired with 2-8 MB PSRAM, 8-16 MB Flash), 2.4 GHz Wi-Fi + BLE 5.0 (no Classic BT). Strictly 3.3V logic (NOT 5V tolerant). Built-in USB OTG / USB-Serial-JTAG on GPIO19 (D-) and GPIO20 (D+). Power via 5V USB or regulated 3V3; design for >=500 mA peak during Wi-Fi transmit. Per-GPIO recommended source/sink <=20 mA (40 mA max).',
    keywords: ['3.3v', 'usb', 'otg', 'psram', 'ble5', 'wifi', 'ai', 'simd', 'lx7'],
    pins: ['3V3', '5V', 'GND', 'GPIO19', 'GPIO20', 'EN'],
    source: { document: 'ESP32-S3 Series Datasheet', publisher: 'Espressif Systems', revision: 'v1.8', sectionRef: '§2 / §4' },
    verified: true,
  },
  {
    id: 'esp32-s3-devkitc-1:pinout',
    partId: 'esp32-s3-devkitc-1',
    partName: 'ESP32-S3 DevKitC-1',
    aliases: ['esp32-s3', 'esp32s3', 'devkitc-1'],
    section: 'pinout',
    title: 'ESP32-S3 Strapping, PSRAM & Safe I/O Pins',
    content:
      'Strapping pins: GPIO0 (boot mode), GPIO3 (JTAG select), GPIO45 (VDD_SPI voltage), GPIO46 (ROM log/boot). Do NOT use GPIO26-GPIO32 (internal flash/PSRAM), and on octal PSRAM modules (N8R8/N16R8) avoid GPIO33-GPIO37 as well! Native USB uses GPIO19/GPIO20. ADC1 is GPIO1-GPIO10 (usable with Wi-Fi); ADC2 is GPIO11-GPIO20 (conflicts with Wi-Fi). Any peripheral (I2C/SPI/UART/PWM) can be routed through the GPIO matrix; common I2C choices are GPIO8 (SDA)/GPIO9 (SCL). Onboard RGB LED is typically GPIO48 (v1.0) or GPIO38 (v1.1).',
    keywords: ['strapping', 'octal psram', 'adc1', 'adc2', 'gpio matrix', 'rgb led', 'i2c', 'spi'],
    pins: ['GPIO0', 'GPIO3', 'GPIO8', 'GPIO9', 'GPIO19', 'GPIO20', 'GPIO35', 'GPIO36', 'GPIO37', 'GPIO38', 'GPIO45', 'GPIO46', 'GPIO48'],
    source: { document: 'ESP32-S3-DevKitC-1 User Guide', publisher: 'Espressif Systems', revision: 'v1.1', sectionRef: 'Pin Layout' },
    verified: true,
  },
  {
    id: 'raspberry-pi-pico:electrical',
    partId: 'raspberry-pi-pico',
    partName: 'Raspberry Pi Pico (RP2040)',
    aliases: ['pico', 'rp2040', 'raspberry pi pico', 'rpi pico'],
    section: 'electrical',
    title: 'Electrical Ratings, VSYS & Buck-Boost Regulator',
    content:
      'Dual-core ARM Cortex-M0+ up to 133 MHz, 264 KB SRAM, 2 MB external QSPI Flash, 8 programmable I/O (PIO) state machines. Strictly 3.3V logic — NOT 5V tolerant. VSYS input range 1.8V-5.5V via onboard RT6150B buck-boost regulator (3V3_OUT supplies up to ~300 mA). VBUS is raw 5V from USB. Default per-GPIO drive strength 4 mA (configurable 2/4/8/12 mA); total GPIO current across bank <=50 mA.',
    keywords: ['3.3v', 'rp2040', 'pio', 'vsys', 'vbus', 'not 5v tolerant', 'buck-boost', 'adc'],
    pins: ['VBUS', 'VSYS', '3V3', '3V3_EN', 'GND', 'RUN', 'ADC_VREF'],
    source: { document: 'Raspberry Pi Pico Datasheet', publisher: 'Raspberry Pi Ltd', revision: '2024-06', sectionRef: '§3 / §4' },
    verified: true,
  },
  {
    id: 'raspberry-pi-pico:pinout',
    partId: 'raspberry-pi-pico',
    partName: 'Raspberry Pi Pico (RP2040)',
    aliases: ['pico', 'rp2040', 'raspberry pi pico'],
    section: 'pinout',
    title: 'RP2040 GPIO, ADC, I2C, SPI & UART Pinout',
    content:
      '26 exposed GPIOs: GP0-GP22, GP26-GP28 (GP25 is onboard LED on non-W Pico). 3 user 12-bit ADC inputs: GP26 (ADC0), GP27 (ADC1), GP28 (ADC2). All GPIOs support PWM (16 channels / 8 slices, A/B pairs). Hardware peripheral mux: I2C0 (e.g. GP0/GP1, GP4/GP5, GP8/GP9, GP12/GP13, GP16/GP17, GP20/GP21); I2C1 (GP2/GP3, GP6/GP7, GP10/GP11, GP14/GP15, GP18/GP19, GP26/GP27); UART0 (GP0/GP1, GP12/GP13, GP16/GP17); SPI0 (GP16-19). Dimensions 51 x 21 mm.',
    keywords: ['gp0', 'gp26', 'adc0', 'adc1', 'adc2', 'i2c0', 'i2c1', 'spi0', 'uart0', 'pwm'],
    pins: ['GP0', 'GP1', 'GP2', 'GP3', 'GP4', 'GP5', 'GP16', 'GP17', 'GP18', 'GP19', 'GP20', 'GP21', 'GP25', 'GP26', 'GP27', 'GP28', 'SDA', 'SCL'],
    source: { document: 'RP2040 Datasheet', publisher: 'Raspberry Pi Ltd', revision: '2024-06', sectionRef: '§1.4.3' },
    verified: true,
  },

  // ───────────────────────────── Sensors ─────────────────────────────
  {
    id: 'hc-sr04:electrical',
    partId: 'hc-sr04',
    partName: 'HC-SR04 Ultrasonic Sensor',
    aliases: ['hc-sr04', 'hcsr04', 'ultrasonic', 'sonar', 'distance sensor'],
    section: 'electrical',
    title: 'Electrical Ratings, Range & 3.3V Level Shifting Warning',
    content:
      'Operating voltage: 5V DC (standard module; HC-SR04P accepts 3.3-5V). Quiescent current <2 mA; active burst ~15 mA. Measuring range 2 cm to 400 cm, accuracy ~3 mm, effective angle ~15 degrees. WARNING: ECHO outputs a 5V HIGH pulse! When connecting to ESP32, ESP32-S3, or RP2040 Pico (3.3V logic), ALWAYS step ECHO down with a resistor divider (e.g., 1 kOhm top / 2 kOhm bottom -> ~3.33V) or logic level shifter.',
    keywords: ['5v', 'echo', 'trig', 'divider', 'level shifter', '3.3v', 'range', 'distance', 'sonar', 'ultrasonic'],
    pins: ['VCC', 'TRIG', 'ECHO', 'GND'],
    source: { document: 'HC-SR04 Ultrasonic Module Datasheet', publisher: 'ElecFreaks / Cytron', revision: 'Rev 1.0', sectionRef: 'Electrical Characteristics' },
    verified: true,
  },
  {
    id: 'hc-sr04:timing',
    partId: 'hc-sr04',
    partName: 'HC-SR04 Ultrasonic Sensor',
    aliases: ['hc-sr04', 'hcsr04', 'ultrasonic', 'sonar'],
    section: 'timing',
    title: 'Trigger Pulse & Distance Calculation Timing',
    content:
      'Send a >=10 us HIGH pulse on TRIG to initiate an 8-cycle 40 kHz ultrasonic burst. ECHO goes HIGH for the round-trip flight time: distance_cm = pulse_us / 58.0 (or pulse_us * 0.0343 / 2). Wait at least 60 ms between measurements to avoid stray echoes. Use a ~25-30 ms timeout on pulseIn() so missing echoes do not stall firmware loops.',
    keywords: ['timing', '10us', '40khz', 'pulsein', 'timeout', '60ms', 'formula'],
    pins: ['TRIG', 'ECHO'],
    source: { document: 'HC-SR04 User Guide', publisher: 'ElecFreaks', revision: 'Rev 1.0', sectionRef: 'Timing Diagram' },
    verified: true,
  },
  {
    id: 'mpu6050-imu:interface',
    partId: 'mpu6050-imu',
    partName: 'MPU6050 6-Axis IMU (GY-521)',
    aliases: ['mpu6050', 'mpu-6050', 'gy-521', 'gy521', 'imu', 'gyro', 'accelerometer'],
    section: 'interface',
    title: 'I2C Addressing, Power & 6-Axis Ranges',
    content:
      '3-axis gyroscope (±250/500/1000/2000 deg/s) + 3-axis accelerometer (±2/4/8/16 g) with 16-bit ADCs and onboard Digital Motion Processor (DMP). I2C Fast-mode up to 400 kHz. Address is 0x68 when AD0 is LOW (default on GY-521 pull-down) or 0x69 when AD0 is HIGH. Bare IC is 2.375-3.46V; GY-521 breakout includes an onboard 3.3V LDO so VCC accepts 3.3V-5V, while I2C lines stay 3.3V. Typical current ~3.9 mA (gyro + accel active).',
    keywords: ['i2c', '0x68', '0x69', 'ad0', 'gyroscope', 'accelerometer', 'dmp', '6-axis', 'imu'],
    pins: ['VCC', 'GND', 'SCL', 'SDA', 'XDA', 'XCL', 'AD0', 'INT'],
    source: { document: 'MPU-6000 / MPU-6050 Product Specification', publisher: 'TDK InvenSense', revision: 'PS-MPU-6000A-00 v3.4', sectionRef: '§6 / §9' },
    verified: true,
  },
  {
    id: 'bmp280-barometer:interface',
    partId: 'bmp280-barometer',
    partName: 'BMP280 Barometric Pressure Sensor',
    aliases: ['bmp280', 'barometer', 'pressure sensor', 'altimeter'],
    section: 'interface',
    title: 'Electrical Ratings, I2C/SPI & Precision',
    content:
      'Digital barometric pressure (300-1100 hPa, ±1 hPa absolute) and temperature (-40 to +85 °C, ±1.0 °C) sensor; note BMP280 has NO humidity sensor (use BME280 for humidity). Bare chip is 1.71-3.6V ONLY (do NOT connect 5V directly unless breakout has level shifter + LDO). Typical current 2.7 uA at 1 Hz (0.1 uA sleep). I2C address: 0x76 when SDO=GND, 0x77 when SDO=VDDIO (up to 3.4 MHz). Also supports 4-wire SPI via CSB/SCK/SDI/SDO. Chip ID register 0xD0 returns 0x58.',
    keywords: ['i2c', 'spi', '0x76', '0x77', 'sdo', '3.3v', 'pressure', 'altitude', 'no humidity'],
    pins: ['VCC', 'GND', 'SCL', 'SDA', 'SCK', 'SDI', 'CSB', 'SDO'],
    source: { document: 'BMP280 Digital Pressure Sensor Datasheet', publisher: 'Bosch Sensortec', revision: 'BST-BMP280-DS001-19', sectionRef: '§4 / §5' },
    verified: true,
  },
  {
    id: 'bh1750-light:interface',
    partId: 'bh1750-light',
    partName: 'BH1750 Digital Light Sensor',
    aliases: ['bh1750', 'gy-30', 'gy-302', 'light sensor', 'lux sensor', 'ambient light'],
    section: 'interface',
    title: 'I2C Addressing, Lux Range & Voltage',
    content:
      '16-bit digital ambient light sensor calibrated directly in lux (1-65535 lx, high-res 0.5 lx mode available). Bare IC supply 2.4-3.6V (GY-30/GY-302 modules add 3.3V LDO for 3-5V VCC). Active current ~0.12 mA (1 uA power-down). I2C address: 0x23 when ADDR pin is LOW (<0.3xVCC, default) or 0x5C when ADDR pin is HIGH (>=0.7xVCC). Typical measurement time: 120 ms (max 180 ms) in high-res mode.',
    keywords: ['lux', 'i2c', '0x23', '0x5c', 'addr', 'ambient', 'photometric', '16-bit'],
    pins: ['VCC', 'GND', 'SCL', 'SDA', 'ADDR'],
    source: { document: 'BH1750FVI Digital Ambient Light Sensor IC', publisher: 'ROHM Semiconductor', revision: 'Rev 002', sectionRef: 'Electrical / I2C' },
    verified: true,
  },
  {
    id: 'dht11:electrical',
    partId: 'dht11',
    partName: 'DHT11 Temperature & Humidity Sensor',
    aliases: ['dht11', 'dht-11', 'temperature sensor', 'humidity sensor'],
    section: 'electrical',
    title: 'Range, Accuracy & Single-Wire Timing',
    content:
      'Supply 3.3-5.5V DC, ~2.5 mA max during conversion (~0.5 mA average). Range: 0-50 °C (±2 °C accuracy, 1 °C resolution) and 20-90% RH (±5% RH accuracy). Proprietary single-wire bidirectional protocol on DATA (NOT 1-Wire). Requires 4.7-10 kOhm pull-up resistor between DATA and VCC (built into 3-pin breakout modules). Maximum polling rate: 1 Hz (wait >=1-2 s between reads).',
    keywords: ['single-wire', 'pullup', 'humidity', 'temperature', '1hz', '3.3v', '5v'],
    pins: ['VCC', 'DATA', 'GND'],
    source: { document: 'DHT11 Humidity & Temperature Sensor Datasheet', publisher: 'Aosong (ASAIR)', revision: 'v1.4', sectionRef: 'Specifications' },
    verified: true,
  },
  {
    id: 'dht22:electrical',
    partId: 'dht22',
    partName: 'DHT22 / AM2302 Temperature & Humidity Sensor',
    aliases: ['dht22', 'am2302', 'dht-22', 'temperature sensor', 'humidity sensor'],
    section: 'electrical',
    title: 'Extended Range, Accuracy & Sampling Rate',
    content:
      'Supply 3.3-5.5V DC, ~1.5 mA active (50 uA standby). Range: -40 to +80 °C (±0.5 °C accuracy, 0.1 °C resolution) and 0-100% RH (±2-5% RH accuracy, 0.1% resolution). Proprietary single-wire protocol on DATA requiring a 4.7-10 kOhm pull-up resistor to VCC. Maximum polling rate: 0.5 Hz — wait AT LEAST 2 seconds between consecutive reads or readings will fail/return stale data.',
    keywords: ['am2302', 'single-wire', 'pullup', '0.5hz', '2s', 'humidity', 'temperature', 'precision'],
    pins: ['VCC', 'DATA', 'GND'],
    source: { document: 'AM2302 / DHT22 Digital Sensor Datasheet', publisher: 'Aosong (ASAIR)', revision: 'v1.0', sectionRef: 'Specifications' },
    verified: true,
  },
  {
    id: 'vl53l0x-tof:interface',
    partId: 'vl53l0x-tof',
    partName: 'VL53L0X Time-of-Flight Distance Sensor',
    aliases: ['vl53l0x', 'tof', 'time of flight', 'laser distance', 'lidar'],
    section: 'interface',
    title: 'Laser ToF Range, I2C Multi-Sensor XSHUT & Power',
    content:
      '940 nm Class 1 eye-safe IR laser Time-of-Flight ranging sensor. Range ~30 mm to 2000 mm (long-range mode in dark indoor conditions; shorter outdoors under sunlight), ±3% accuracy. Bare chip is 2.6-3.5V (breakout boards typically include 2.8V LDO + level shifters for 3-5V VIN). Peak current ~19-40 mA during ranging. Default I2C address 0x29 (fixed at power-up); to use multiple VL53L0X sensors on one bus, hold each sensor in reset via XSHUT and reassign addresses sequentially over I2C. GPIO1 is open-drain interrupt.',
    keywords: ['tof', 'laser', 'i2c', '0x29', 'xshut', 'multi sensor', 'distance', '2m', '940nm'],
    pins: ['VIN', 'VCC', 'GND', 'SCL', 'SDA', 'XSHUT', 'GPIO1'],
    source: { document: 'VL53L0X World Smallest ToF Ranging Sensor Datasheet', publisher: 'STMicroelectronics', revision: 'DocID029104 Rev 1', sectionRef: '§2 / §3' },
    verified: true,
  },
  {
    id: 'soil-moisture-sensor:electrical',
    partId: 'soil-moisture-sensor',
    partName: 'Soil Moisture Sensor Module',
    aliases: ['soil moisture', 'moisture sensor', 'plant sensor', 'fc-28', 'yl-69', 'capacitive soil'],
    section: 'electrical',
    title: 'Analog/Digital Outputs & Corrosion Mitigation',
    content:
      'Operating voltage 3.3-5V DC (~5-15 mA). Provides AO (analog voltage proportional to dryness; higher voltage = drier on typical capacitive/LM393 modules) and DO (LM393 comparator digital output, threshold set by trimmer pot). Resistive fork probes (FC-28/YL-69) corrode rapidly if powered continuously — power VCC from a GPIO or MOSFET only during periodic readings, or prefer capacitive corrosion-resistant probes. Output voltage tracks VCC: stay at 3.3V when feeding ESP32/RP2040 ADC.',
    keywords: ['analog', 'ao', 'do', 'lm393', 'corrosion', 'calibration', 'plant', 'watering', '3.3v'],
    pins: ['VCC', 'GND', 'AO', 'DO'],
    source: { document: 'LM393 Soil Moisture Module Reference', publisher: 'Breadbox Hardware Notes', revision: 'v1.0', sectionRef: 'Interface' },
    verified: true,
  },
  {
    id: 'ldr-module:electrical',
    partId: 'ldr-module',
    partName: 'LDR Light Sensor Module',
    aliases: ['ldr', 'photoresistor', 'cds', 'light sensor module'],
    section: 'electrical',
    title: 'LM393 Comparator Module & Analog Reading',
    content:
      'CdS photoresistor paired with LM393 comparator and potentiometer. Supply 3.3-5V DC, ~2-5 mA. AO outputs continuous divider voltage (varies nonlinearly with light intensity; lower resistance in bright light); DO outputs digital HIGH/LOW switched at the pot-configured threshold. For calibrated lux measurements use BH1750 instead. On 3.3V MCUs (ESP32/RP2040), power the LDR module at 3.3V so AO stays safely within ADC range.',
    keywords: ['photoresistor', 'cds', 'lm393', 'ao', 'do', 'analog', 'threshold', 'darkness'],
    pins: ['VCC', 'GND', 'AO', 'DO'],
    source: { document: 'LM393 LDR Module Reference', publisher: 'Breadbox Hardware Notes', revision: 'v1.0', sectionRef: 'Interface' },
    verified: true,
  },

  // ───────────────────────────── Actuators & Drivers ─────────────────────────────
  {
    id: 'sg90-servo:electrical',
    partId: 'sg90-servo',
    partName: 'SG90 Micro Servo',
    aliases: ['sg90', 'micro servo', 'servo', '9g servo'],
    section: 'electrical',
    title: 'Supply Voltage, Stall Current & PWM Control',
    content:
      'Operating voltage 4.8-6.0V (5V nominal). Typical running current 100-250 mA; STALL current 550-750 mA (up to ~1A peak)! Do NOT power multiple servos from MCU 5V USB pin or linear regulator — use a dedicated 5V buck/battery rail with common GND. Stall torque ~1.8 kg-cm at 4.8V. Control signal (SIG/orange): 50 Hz (20 ms period) PWM, pulse width ~500-2400 us (1000 us = ~0 deg, 1500 us = 90 deg, 2000 us = 180 deg). Wire colors: Brown=GND, Red=VCC, Orange=SIG. Accepts 3.3V or 5V PWM logic.',
    keywords: ['servo', 'pwm', '50hz', 'stall current', '5v', 'common gnd', 'orange', 'brown', 'red', 'angle'],
    pins: ['SIG', 'VCC', 'GND'],
    source: { document: 'TowerPro SG90 Micro Servo Datasheet', publisher: 'TowerPro', revision: 'Rev 1.1', sectionRef: 'Specifications' },
    verified: true,
  },
  {
    id: 'l298n-module:electrical',
    partId: 'l298n-module',
    partName: 'L298N Motor Driver Module',
    aliases: ['l298n', 'l298', 'h-bridge', 'dual h-bridge', 'motor driver'],
    section: 'electrical',
    title: 'Dual H-Bridge Ratings, Voltage Drop & 5V Jumper',
    content:
      'Bipolar dual H-bridge driver: 2 DC motors (or 1 bipolar stepper). Continuous 2A per channel (peak 3A non-repetitive), motor supply VS/12V 5-35V (effective ~7V+ due to drop). CRITICAL: Bipolar Darlington stages incur 1.8V-3.2V voltage drop (up to ~4V at 2A) — generates significant heat (needs heatsink) and wastes battery power compared to MOSFET drivers like TB6612FNG. Onboard 78M05 5V regulator jumper: keep ENABLED only for 7-12V motor supplies (outputs 5V to power MCU logic); REMOVE jumper when motor supply >12V or when supplying external 5V logic. Logic HIGH threshold >=2.3V (works with 3.3V/5V). Always tie GND to MCU GND.',
    keywords: ['h-bridge', 'motor driver', 'voltage drop', '78m05', 'jumper', 'heatsink', '2a', '12v', 'common gnd'],
    pins: ['IN1', 'IN2', 'IN3', 'IN4', 'ENA', 'ENB', '12V', 'GND', '5V', 'OUT1', 'OUT2', 'OUT3', 'OUT4'],
    source: { document: 'L298 Dual Full-Bridge Driver Datasheet', publisher: 'STMicroelectronics', revision: 'DS0477 Rev 12', sectionRef: '§3 / §4' },
    verified: true,
  },
  {
    id: 'tb6612fng-module:electrical',
    partId: 'tb6612fng-module',
    partName: 'TB6612FNG Motor Driver Module',
    aliases: ['tb6612fng', 'tb6612', 'mosfet motor driver', 'motor driver', 'h-bridge'],
    section: 'electrical',
    title: 'Efficient MOSFET Dual H-Bridge Ratings & STBY Pin',
    content:
      'Low-RDS(on) (~0.5 Ohm typ) MOSFET dual H-bridge driver — much cooler and lower voltage drop than L298N. Motor supply VM: 2.5-13.5V (do NOT exceed 15V absolute max!). Logic supply VCC: 2.7-5.5V (match MCU: 3.3V for ESP32/Pico, 5V for Uno). Continuous 1.2A per channel (peak 3.2A single pulse). PWM frequency up to 100 kHz on PWMA/PWMB. GOTCHA: STBY pin MUST be pulled HIGH (to VCC or MCU GPIO) to enable outputs — leaving STBY floating/LOW disables both motors! Outputs AO1/AO2 drive motor A; BO1/BO2 drive motor B.',
    keywords: ['mosfet', 'h-bridge', 'stby', 'vm', 'vcc', '1.2a', 'low drop', 'pwm', '100khz'],
    pins: ['PWMA', 'AIN1', 'AIN2', 'STBY', 'BIN1', 'BIN2', 'PWMB', 'GND', 'VCC', 'VM', 'AO1', 'AO2', 'BO1', 'BO2'],
    source: { document: 'TB6612FNG Dual Motor Driver IC Datasheet', publisher: 'Toshiba', revision: '2014-10-01', sectionRef: '§2 / §4' },
    verified: true,
  },

  // ───────────────────────────── Displays & LEDs ─────────────────────────────
  {
    id: 'ssd1306-oled-i2c:interface',
    partId: 'ssd1306-oled-i2c',
    partName: '0.96" OLED Display (SSD1306, I2C)',
    aliases: ['ssd1306', 'oled', '0.96 oled', 'i2c oled', '128x64'],
    section: 'interface',
    title: 'I2C Address, Resolution & Power Draw',
    content:
      '128x64 (or 128x32) monochrome OLED driver. Typical breakout includes 3.3V regulator (accepts 3.3-5V VCC); check PCB pin order because some modules swap GND and VCC! Default I2C address: 0x3C (7-bit; sometimes 0x3D if jumper resistor moved; Silkscreen may print 0x78/0x7A which are 8-bit shifted addresses). Current draw ~10-25 mA depending on lit pixels (~0.04 mA when blank). Supports I2C Fast Mode 400 kHz.',
    keywords: ['oled', '128x64', 'i2c', '0x3c', '0x3d', '0x78', 'monochrome', 'pin order'],
    pins: ['GND', 'VCC', 'SCL', 'SDA'],
    source: { document: 'SSD1306 128x64 Dot Matrix OLED Datasheet', publisher: 'Solomon Systech', revision: 'Rev 1.1', sectionRef: '§8.1' },
    verified: true,
  },
  {
    id: 'lcd-16x2-i2c:interface',
    partId: 'lcd-16x2-i2c',
    partName: '16x2 Character LCD with I2C Backpack',
    aliases: ['lcd1602', 'lcd 16x2', '1602', 'hd44780', 'pcf8574', 'character lcd'],
    section: 'interface',
    title: '5V Supply, PCF8574 I2C Address & Contrast',
    content:
      'HD44780-compatible 16-column x 2-row character LCD with PCF8574(A) I2C expander backpack. Requires 5V VCC for proper contrast and backlight (~25-40 mA with backlight ON). Common I2C addresses: 0x27 (PCF8574T) or 0x3F (PCF8574AT). Note: On 3.3V MCUs (ESP32/RP2040), backlight needs 5V and backpack pull-ups pull SDA/SCL toward 5V — use a bidirectional I2C logic level shifter. Adjust blue potentiometer if screen shows blank boxes.',
    keywords: ['lcd', '1602', '16x2', 'i2c', '0x27', '0x3f', 'pcf8574', 'hd44780', 'contrast', '5v', 'backlight'],
    pins: ['GND', 'VCC', 'SDA', 'SCL'],
    source: { document: 'HD44780U / PCF8574 I2C Backpack Reference', publisher: 'Hitachi / TI', revision: 'ADE-207-272', sectionRef: 'Interface' },
    verified: true,
  },
  {
    id: 'ws2812b-led-strip:electrical',
    partId: 'ws2812b-led-strip',
    partName: 'WS2812B Addressable RGB LED Strip',
    aliases: ['ws2812b', 'ws2812', 'neopixel', 'rgb strip', 'addressable led'],
    section: 'electrical',
    title: 'Current Budget, 5V Logic Threshold & Wiring Protection',
    content:
      'Addressable 24-bit RGB LEDs with integrated driver. Supply: 5V DC (3.5-5.3V absolute). Max current: ~60 mA PER LED at full white (20 mA each R/G/B) — 30 LEDs full white = 1.8 A, 60 LEDs = 3.6 A! Never power more than ~8 LEDs at full brightness from an MCU 5V pin. Timing: single-wire 800 kHz NRZ data protocol on DIN->DOUT (strict timing; disable interrupts or use RMT/PIO on ESP32/RP2040). VIH threshold is 0.7 x VDD = 3.5V at 5V supply — use a 74AHCT125 level shifter when driving from 3.3V MCU. Best practice: 330-470 Ohm series resistor on DIN and 1000 uF capacitor across 5V/GND.',
    keywords: ['neopixel', '60ma', 'rgb', '5v', '800khz', 'level shifter', '330 ohm', '1000uf', 'capacitor', 'din', 'rmt'],
    pins: ['5V', 'DIN', 'DOUT', 'GND'],
    source: { document: 'WS2812B Intelligent Control LED Datasheet', publisher: 'Worldsemi', revision: 'V5', sectionRef: 'Electrical / Timing' },
    verified: true,
  },

  // ───────────────────────────── Power & Regulation ─────────────────────────────
  {
    id: 'lipo-2s:power',
    partId: 'lipo-2s',
    partName: '2S LiPo Battery Pack (7.4V)',
    aliases: ['lipo 2s', '2s lipo', '7.4v lipo', 'battery-2s-18650', '2s 18650', '7.4v battery'],
    section: 'power',
    title: '2S Cell Voltage Range, Discharge & Cutoff Limits',
    content:
      '2 cells in series (2S1P). Nominal voltage 7.4V; full charge 8.4V (4.2V/cell); storage 7.6-7.7V (3.8-3.85V/cell); minimum safe cutoff under load 6.4-6.6V (never discharge below 3.0V/cell to prevent permanent damage/swelling). High discharge rate (typical 10C-30C for RC LiPo, 2-5A for 18650 packs) handles motor stall spikes. Do NOT connect directly to 5V or 3.3V logic rails — regulate down with LM2596 buck converter or L298N VIN/78M05.',
    keywords: ['lipo', '2s', '7.4v', '8.4v', 'cutoff', 'discharge', 'battery', '18650', 'bms'],
    pins: ['PLUS', 'MINUS', 'BAL'],
    source: { document: 'Lithium-Polymer Cell Safety & Discharge Specification', publisher: 'IEC 62133 / Breadbox Power Ref', revision: 'v1.0', sectionRef: '2S Pack' },
    verified: true,
  },
  {
    id: 'lipo-3s:power',
    partId: 'lipo-3s',
    partName: '3S LiPo Battery Pack (11.1V)',
    aliases: ['lipo 3s', '3s lipo', '11.1v lipo', '11.1v battery', '3s'],
    section: 'power',
    title: '3S Cell Voltage Range, Regulator Limits & Cutoff',
    content:
      '3 cells in series (3S1P). Nominal voltage 11.1V; full charge 12.6V (4.2V/cell); storage 11.4-11.55V; safe cutoff 9.6-9.9V (hard floor 9.0V / 3.0V per cell). WARNING: Full charge 12.6V EXCEEDS the 12V recommended limit of Arduino Uno/Nano VIN and approaches TB6612FNG VM max (13.5V) — use an LM2596 switching buck converter for 5V/3.3V logic and verify motor/driver rating! Always use balance charging and LiPo low-voltage protection.',
    keywords: ['lipo', '3s', '11.1v', '12.6v', 'cutoff', 'buck', 'overvoltage', 'battery', 'balance'],
    pins: ['PLUS', 'MINUS', 'BAL'],
    source: { document: 'Lithium-Polymer Cell Safety & Discharge Specification', publisher: 'IEC 62133 / Breadbox Power Ref', revision: 'v1.0', sectionRef: '3S Pack' },
    verified: true,
  },
  {
    id: 'lm2596-buck-converter:power',
    partId: 'lm2596-buck-converter',
    partName: 'LM2596 Step-Down Buck Converter',
    aliases: ['lm2596', 'buck converter', 'step down', 'dc-dc buck', 'switching regulator'],
    section: 'power',
    title: 'Efficiency, Current Limits & Dropout Headroom',
    content:
      '150 kHz switching step-down (buck) DC-DC regulator. Input range: 4.5-40V DC (3.2-35V on common modules — check input cap rating!). Output adjustable 1.25-35V (set pot with multimeter BEFORE connecting load!). Input MUST be at least ~1.5-2V higher than output (dropout headroom). Rated 3A peak, ~1.5-2A continuous without heatsink (~80-92% efficiency depending on ratio). Ideal for stepping 2S/3S LiPo (7.4-12.6V) down to 5V for ESP32, servos, and WS2812B strips.',
    keywords: ['buck', 'step-down', 'switching', '3a', '2a', 'efficiency', 'potentiometer', 'dropout', '150khz'],
    pins: ['IN+', 'IN-', 'OUT+', 'OUT-'],
    source: { document: 'LM2596 SIMPLE SWITCHER 3A Step-Down Regulator', publisher: 'Texas Instruments', revision: 'SNVS124F', sectionRef: '§6 / §8' },
    verified: true,
  },
  {
    id: 'ams1117-3v3:power',
    partId: 'ams1117-3v3',
    partName: 'AMS1117-3.3 Linear Voltage Regulator (LDO)',
    aliases: ['ams1117', 'ams1117-3.3', 'ams1117-3v3', 'ldo', '3.3v regulator', 'lm1117'],
    section: 'power',
    title: 'Dropout Voltage, Thermal Dissipation & Capacitors',
    content:
      'Linear regulator producing fixed 3.3V (±1.5%). Input 4.5-15V (keep <=12V, prefer 5V due to heat!). Dropout voltage ~1.1-1.3V at 800 mA (NOT a true ultra-low-dropout regulator — needs >=4.6V input!). Max current 800 mA (1A peak), heavily thermally limited: P_diss = (Vin - Vout) * I. At 12V->3.3V and 300 mA, P_diss = 2.6W (will overheat SOT-223 quickly without copper pour!). Requires >=10-22 uF tantalum/electrolytic stability capacitor on VOUT. Quiescent current ~5-10 mA (poor for battery deep-sleep).',
    keywords: ['ldo', 'linear regulator', '3.3v', 'dropout', '1.1v', 'thermal', 'heat', 'sot-223', 'capacitor', 'quiescent'],
    pins: ['GND', 'VOUT', 'VIN', 'TAB'],
    source: { document: 'AMS1117 1A Low Dropout Voltage Regulator Datasheet', publisher: 'Advanced Monolithic Systems', revision: 'Rev 2.0', sectionRef: 'Electrical / Thermal' },
    verified: true,
  },
] as const;

// ───────────────────────────── Normalization & Synonyms ─────────────────────────────

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'not', 'can', 'will', 'use', 'used', 'using', 'into', 'when', 'what', 'how',
  'does', 'have', 'has', 'had', 'its', 'but', 'all', 'any', 'per', 'via', 'may',
  'max', 'min', 'pin', 'pins', 'on', 'in', 'to', 'of', 'at', 'by', 'or', 'is', 'be', 'as', 'an', 'a',
]);

/** Bidirectional synonym groups for embedded electronics retrieval. */
const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['ultrasonic', 'sonar', 'acoustic', 'rangefinder', 'hc-sr04', 'hcsr04'],
  ['tof', 'lidar', 'laser', 'vl53l0x'],
  ['distance', 'range', 'ranging', 'proximity'],
  ['imu', 'gyro', 'gyroscope', 'accelerometer', 'accel', '6axis', 'mpu6050'],
  ['barometer', 'barometric', 'pressure', 'altimeter', 'altitude', 'bmp280'],
  ['temperature', 'temp', 'thermometer', 'humidity', 'hygrometer', 'rh', 'dht11', 'dht22', 'am2302'],
  ['light', 'lux', 'ambient', 'luminosity', 'brightness', 'illuminance', 'photoresistor', 'ldr', 'cds', 'bh1750'],
  ['oled', 'ssd1306', '128x64', 'display', 'screen'],
  ['lcd', 'lcd1602', '1602', '16x2', 'hd44780', 'pcf8574', 'backlight'],
  ['neopixel', 'ws2812', 'ws2812b', 'rgb', 'strip', 'addressable', 'led'],
  ['servo', 'sg90', 'angle', 'horn'],
  ['motor', 'hbridge', 'driver', 'dc', 'l298', 'l298n', 'tb6612', 'tb6612fng'],
  ['buck', 'stepdown', 'switching', 'dcdc', 'lm2596'],
  ['ldo', 'linear', 'regulator', 'ams1117', 'lm1117'],
  ['battery', 'lipo', 'liion', 'pack', 'cell', '18650', 'power'],
  ['soil', 'moisture', 'plant', 'watering', 'irrigation', 'moisture'],
  ['i2c', 'twi', 'iic', 'sda', 'scl', 'wire'],
  ['spi', 'mosi', 'miso', 'sck', 'clk', 'cs', 'ss'],
  ['uart', 'serial', 'rs232', 'tx', 'rx'],
  ['wifi', 'wireless', 'wlan', '80211'],
  ['ble', 'bluetooth', 'bt'],
  ['voltage', 'volt', 'level', 'shifter', 'divider', 'tolerance', 'tolerant'],
  ['current', 'amp', 'amps', 'draw', 'stall', 'ma'],
  ['boot', 'strapping', 'flash', 'flashing'],
  ['dropout', 'headroom', 'heat', 'thermal', 'overheat', 'dissipation'],
];

const SYNONYM_MAP: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const group of SYNONYM_GROUPS) {
    const uniq = [...new Set(group)];
    for (const term of uniq) {
      const existing = map.get(term) ?? [];
      for (const other of uniq) {
        if (other !== term && !existing.includes(other)) existing.push(other);
      }
      map.set(term, existing);
    }
  }
  return map;
})();

function normalizeCompact(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function tokenize(text: string): string[] {
  const lowered = text
    .toLowerCase()
    .replace(/h-bridge/g, 'hbridge')
    .replace(/step-down/g, 'stepdown')
    .replace(/dc-dc/g, 'dcdc')
    .replace(/li-ion/g, 'liion')
    .replace(/16x2/g, '16x2 lcd1602')
    .replace(/3\.3v/g, '3v3 3.3v')
    .replace(/0x([0-9a-f]+)/g, '0x$1')
    .replace(/[^a-z0-9._-]+/g, ' ');

  const out: string[] = [];
  for (const raw of lowered.split(/\s+/)) {
    const tok = raw.replace(/^[._-]+|[._-]+$/g, '');
    if (!tok || tok.length < 2) continue;
    if (STOP_WORDS.has(tok)) continue;
    out.push(tok);
    // Also add stripped alphanumeric variant for IDs like hc-sr04 -> hcsr04
    if (tok.includes('-') || tok.includes('.') || tok.includes('_')) {
      const compact = tok.replace(/[^a-z0-9]/g, '');
      if (compact.length >= 2 && compact !== tok) out.push(compact);
    }
  }
  return out;
}

function extractPinTokens(text: string): string[] {
  const upper = text.toUpperCase();
  const matches = upper.match(/\b(?:GPIO\d{1,2}|GP\d{1,2}|ADC\d|D\d{1,2}|A\d{1,2}|SDA|SCL|MOSI|MISO|SCK|SS|CSB?|SDO|SDI|TX\d?|RX\d?|TRIG|ECHO|VCC|VDD|VIN|VSYS|VBUS|VOUT|GND\d?|EN|STBY|PWMA|PWMB|AIN[12]|BIN[12]|ENA|ENB|IN[1-4]|OUT[1-4]|AO|DO|DIN|DOUT|SIG|DATA|ADDR|AD0|XSHUT|INT|RUN|TAB)\b/g);
  return matches ? [...new Set(matches)] : [];
}

// ───────────────────────────── Hashed Character N-Gram Vectorizer ─────────────────────────────

const HASH_DIM = 512;

function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function buildCharNgramVector(text: string, dim: number = HASH_DIM): Float32Array {
  const vec = new Float32Array(dim);
  const words = tokenize(text);
  for (const w of words) {
    const padded = `<${w}>`;
    for (const n of [3, 4]) {
      if (padded.length < n) {
        const h = fnv1a(padded);
        const idx = h % dim;
        const sign = (h & 0x80000000) !== 0 ? -1 : 1;
        vec[idx] += sign;
        continue;
      }
      for (let i = 0; i <= padded.length - n; i++) {
        const gram = padded.slice(i, i + n);
        const h = fnv1a(gram);
        const idx = h % dim;
        const sign = (h & 0x80000000) !== 0 ? -1 : 1;
        vec[idx] += sign * (n === 4 ? 1.2 : 1.0);
      }
    }
  }
  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < dim; i++) vec[i] /= norm;
  }
  return vec;
}

function dotProduct(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

// ───────────────────────────── Citation & Budget Helpers ─────────────────────────────

export function formatDatasheetCitation(snippet: DatasheetSnippet): DatasheetCitation {
  const ref = snippet.source.sectionRef ? ` ${snippet.source.sectionRef}` : '';
  const rev = snippet.source.revision ? ` ${snippet.source.revision}` : '';
  return {
    snippetId: snippet.id,
    partId: snippet.partId,
    section: snippet.section,
    title: snippet.title,
    source: snippet.source,
    formatted: `[${snippet.id} | ${snippet.source.publisher} — ${snippet.source.document}${rev}${ref}]`,
  };
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

function truncateOnWordBoundary(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  const target = maxChars - 3;
  const slice = text.slice(0, target);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(target * 0.5) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}...`;
}

// ───────────────────────────── Hybrid Retriever Class ─────────────────────────────

interface IndexedDoc {
  snippet: DatasheetSnippet;
  citation: DatasheetCitation;
  termFreq: Map<string, number>;
  docLen: number;
  aliasCompacts: Set<string>;
  pinSet: Set<string>;
  vector: Float32Array;
}

export interface DatasheetRetriever {
  readonly size: number;
  retrieve(query: string, options?: RetrieveOptions): DatasheetRetrievalResult;
  getById(snippetId: string): DatasheetSnippet | undefined;
  getByPartId(partId: string): DatasheetSnippet[];
  listPartIds(): string[];
}

export class DatasheetRagIndex implements DatasheetRetriever {
  private readonly docs: IndexedDoc[] = [];
  private readonly byId = new Map<string, DatasheetSnippet>();
  private readonly docFreq = new Map<string, number>();
  private readonly avgDocLen: number;
  private readonly k1 = 1.2;
  private readonly b = 0.75;

  constructor(snippets: readonly DatasheetSnippet[] = CORE_DATASHEET_SNIPPETS) {
    let totalLen = 0;

    for (const snippet of snippets) {
      this.byId.set(snippet.id, snippet);
      const tf = new Map<string, number>();
      const addTokens = (tokens: string[], weight: number) => {
        for (const t of tokens) {
          tf.set(t, (tf.get(t) ?? 0) + weight);
        }
      };

      // Weighted lexical fields (ID/aliases/pins receive stronger weight than body text)
      addTokens(tokenize(snippet.partId), 3);
      addTokens(tokenize(snippet.partName), 2.5);
      for (const alias of snippet.aliases) addTokens(tokenize(alias), 2);
      addTokens(tokenize(snippet.title), 2);
      addTokens(tokenize(snippet.keywords.join(' ')), 2);
      if (snippet.pins) addTokens(snippet.pins.map((p) => p.toLowerCase()), 3);
      addTokens(tokenize(snippet.content), 1);

      let docLen = 0;
      for (const [term, count] of tf) {
        docLen += count;
        this.docFreq.set(term, (this.docFreq.get(term) ?? 0) + 1);
      }
      totalLen += docLen;

      const aliasCompacts = new Set<string>([normalizeCompact(snippet.partId)]);
      for (const a of snippet.aliases) aliasCompacts.add(normalizeCompact(a));

      const pinSet = new Set<string>((snippet.pins ?? []).map((p) => p.toUpperCase()));
      const vectorText = [
        snippet.partId,
        snippet.partName,
        snippet.aliases.join(' '),
        snippet.title,
        snippet.keywords.join(' '),
        (snippet.pins ?? []).join(' '),
        snippet.content,
      ].join(' ');

      this.docs.push({
        snippet,
        citation: formatDatasheetCitation(snippet),
        termFreq: tf,
        docLen,
        aliasCompacts,
        pinSet,
        vector: buildCharNgramVector(vectorText),
      });
    }

    this.avgDocLen = this.docs.length > 0 ? totalLen / this.docs.length : 1;
  }

  get size(): number {
    return this.docs.length;
  }

  getById(snippetId: string): DatasheetSnippet | undefined {
    return this.byId.get(snippetId);
  }

  getByPartId(partId: string): DatasheetSnippet[] {
    const target = normalizeCompact(partId);
    return this.docs
      .filter((d) => d.snippet.partId === partId || d.aliasCompacts.has(target))
      .map((d) => d.snippet);
  }

  listPartIds(): string[] {
    return [...new Set(this.docs.map((d) => d.snippet.partId))];
  }

  private idf(term: string): number {
    const n = this.docs.length;
    const df = this.docFreq.get(term) ?? 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  retrieve(query: string, options: RetrieveOptions = {}): DatasheetRetrievalResult {
    const trimmed = query.trim();
    const topK = Math.max(0, options.topK ?? 5);
    if (!trimmed || topK === 0 || this.docs.length === 0) {
      return {
        query,
        hits: [],
        citations: [],
        totalChars: 0,
        estimatedTokens: 0,
        truncated: false,
        droppedCount: 0,
      };
    }

    const partFilter = options.partIds?.length
      ? new Set(options.partIds.map((p) => normalizeCompact(p)))
      : null;
    const sectionFilter = options.sections?.length
      ? new Set(options.sections)
      : null;

    const queryTokens = tokenize(trimmed);
    const queryPins = extractPinTokens(trimmed);
    const queryCompact = normalizeCompact(trimmed);

    // Build weighted query term map: direct = 1.0, synonym = 0.55
    const queryTerms = new Map<string, number>();
    const directTerms = new Set<string>(queryTokens);
    for (const tok of queryTokens) {
      queryTerms.set(tok, 1.0);
      const syns = SYNONYM_MAP.get(tok);
      if (syns) {
        for (const s of syns) {
          if (!queryTerms.has(s)) queryTerms.set(s, 0.55);
        }
      }
    }
    // Also add lowercase pin tokens as direct terms
    for (const pin of queryPins) {
      const lp = pin.toLowerCase();
      directTerms.add(lp);
      queryTerms.set(lp, Math.max(queryTerms.get(lp) ?? 0, 1.1));
    }

    // Cosine query vector includes direct text + light synonym hints
    const expandedVectorText = [
      trimmed,
      ...[...queryTerms.keys()].filter((t) => !directTerms.has(t)).slice(0, 12),
    ].join(' ');
    const queryVec = buildCharNgramVector(expandedVectorText);

    const wBm25 = options.weights?.bm25 ?? 0.55;
    const wCosine = options.weights?.cosine ?? 0.30;
    const wExact = options.weights?.exact ?? 0.45;
    const minScore = options.minScore ?? 0.05;

    const rawCandidates: Array<{
      doc: IndexedDoc;
      bm25: number;
      cosine: number;
      exactBoost: number;
      matchedTerms: string[];
      matchedPins: string[];
    }> = [];

    let maxBm25 = 0;

    for (const doc of this.docs) {
      if (partFilter) {
        const matchesPart =
          partFilter.has(normalizeCompact(doc.snippet.partId)) ||
          [...doc.aliasCompacts].some((a) => partFilter.has(a));
        if (!matchesPart) continue;
      }
      if (sectionFilter && !sectionFilter.has(doc.snippet.section)) continue;

      // BM25 score
      let bm25 = 0;
      const matchedTerms: string[] = [];
      for (const [term, qWeight] of queryTerms) {
        const tf = doc.termFreq.get(term);
        if (!tf) continue;
        const idf = this.idf(term);
        const denom = tf + this.k1 * (1 - this.b + (this.b * doc.docLen) / this.avgDocLen);
        bm25 += qWeight * idf * ((tf * (this.k1 + 1)) / denom);
        if (matchedTerms.length < 12) matchedTerms.push(term);
      }
      if (bm25 > maxBm25) maxBm25 = bm25;

      // Character-ngram cosine similarity (clamped to [0, 1])
      const cosine = Math.max(0, Math.min(1, dotProduct(queryVec, doc.vector)));

      // Exact part-ID / alias / pin boosts
      let exactBoost = 0;
      const partIdCompact = normalizeCompact(doc.snippet.partId);
      if (partIdCompact.length >= 3 && queryCompact.includes(partIdCompact)) {
        exactBoost += 0.65;
      } else {
        for (const aliasC of doc.aliasCompacts) {
          if (aliasC.length >= 3 && queryCompact.includes(aliasC)) {
            exactBoost += 0.45;
            break;
          }
        }
      }

      const matchedPins: string[] = [];
      for (const p of queryPins) {
        if (doc.pinSet.has(p)) {
          matchedPins.push(p);
        }
      }
      if (matchedPins.length > 0) {
        exactBoost += Math.min(0.6, 0.25 * matchedPins.length);
      }

      // Bonus for matching section name directly (e.g., "pinout", "timing", "power")
      if (directTerms.has(doc.snippet.section)) {
        exactBoost += 0.12;
      }

      rawCandidates.push({ doc, bm25, cosine, exactBoost, matchedTerms, matchedPins });
    }

    // Fuse normalized BM25 + cosine + exact boost, sort deterministically
    const scored: DatasheetRetrievalHit[] = [];
    for (const c of rawCandidates) {
      const bm25Norm = maxBm25 > 0 ? c.bm25 / maxBm25 : 0;
      const score = Number((wBm25 * bm25Norm + wCosine * c.cosine + wExact * c.exactBoost).toFixed(6));
      if (score < minScore) continue;
      scored.push({
        snippet: c.doc.snippet,
        citation: c.doc.citation,
        score,
        bm25Score: Number(c.bm25.toFixed(4)),
        cosineScore: Number(c.cosine.toFixed(4)),
        exactBoost: Number(c.exactBoost.toFixed(4)),
        matchedTerms: c.matchedTerms,
        matchedPins: c.matchedPins,
      });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.exactBoost !== a.exactBoost) return b.exactBoost - a.exactBoost;
      if (b.matchedPins.length !== a.matchedPins.length) return b.matchedPins.length - a.matchedPins.length;
      return a.snippet.id.localeCompare(b.snippet.id);
    });

    const topCandidates = scored.slice(0, topK);

    // Apply character / token budget truncation
    const charLimitFromTokens =
      options.maxTokens !== undefined ? Math.max(0, Math.floor(options.maxTokens * 4)) : undefined;
    const maxChars =
      options.maxChars !== undefined && charLimitFromTokens !== undefined
        ? Math.min(options.maxChars, charLimitFromTokens)
        : (options.maxChars ?? charLimitFromTokens);

    const allowPartialLast = options.allowPartialLast ?? true;

    const hits: DatasheetRetrievalHit[] = [];
    let totalChars = 0;
    let truncated = false;

    for (const hit of topCandidates) {
      const content = hit.snippet.content;
      if (maxChars === undefined) {
        hits.push(hit);
        totalChars += content.length;
        continue;
      }

      const remaining = maxChars - totalChars;
      if (remaining <= 0) {
        truncated = true;
        break;
      }

      if (content.length <= remaining) {
        hits.push(hit);
        totalChars += content.length;
      } else if (allowPartialLast && remaining >= 24) {
        const shortened = truncateOnWordBoundary(content, remaining);
        hits.push({
          ...hit,
          snippet: { ...hit.snippet, content: shortened },
          truncatedContent: true,
        });
        totalChars += shortened.length;
        truncated = true;
        break;
      } else {
        truncated = true;
        break;
      }
    }

    const droppedCount = topCandidates.length - hits.length;

    return {
      query,
      hits,
      citations: hits.map((h) => h.citation),
      totalChars,
      estimatedTokens: Math.ceil(totalChars / 4),
      truncated,
      droppedCount,
    };
  }
}

let _defaultRag: DatasheetRagIndex | null = null;

export function createDefaultDatasheetRag(): DatasheetRagIndex {
  return new DatasheetRagIndex(CORE_DATASHEET_SNIPPETS);
}

export function retrieveDatasheetSnippets(
  query: string,
  options?: RetrieveOptions,
): DatasheetRetrievalResult {
  if (!_defaultRag) _defaultRag = createDefaultDatasheetRag();
  return _defaultRag.retrieve(query, options);
}

/**
 * Format retrieval hits into a compact grounded context block with explicit
 * provenance citations suitable for agent prompts or build reports.
 */
export function formatGroundedContext(result: DatasheetRetrievalResult): string {
  if (result.hits.length === 0) return '';
  return result.hits
    .map(
      (h, idx) =>
        `[${idx + 1}] ${h.snippet.partName} — ${h.snippet.title}\n${h.snippet.content}\nSource: ${h.citation.formatted}`,
    )
    .join('\n\n');
}

/** Verify that every citation resolves to an actual snippet in the index. */
export function validateCitations(
  citations: readonly DatasheetCitation[],
  retriever: DatasheetRetriever = _defaultRag ?? (_defaultRag = createDefaultDatasheetRag()),
): { valid: boolean; unknownIds: string[] } {
  const unknownIds: string[] = [];
  for (const c of citations) {
    if (!retriever.getById(c.snippetId)) unknownIds.push(c.snippetId);
  }
  return { valid: unknownIds.length === 0, unknownIds };
}
