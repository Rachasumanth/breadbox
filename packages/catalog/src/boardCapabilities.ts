export type McuFamily = 'avr' | 'esp32' | 'esp8266' | 'rp2040' | 'renesas-ra' | 'bcm27xx';

export type SupportedFramework = 'arduino' | 'micropython' | 'circuitpython' | 'esp-idf';

export type SimulationRuntime =
  | 'avr8js'
  | 'rp2040js'
  | 'esp32-qemu'
  | 'compile-only'
  | 'static-only';

export type HardwareCaveatSeverity = 'info' | 'warning' | 'critical';

export type HardwareCaveatCategory =
  | 'pin-direction'
  | 'adc-conflict'
  | 'strapping'
  | 'flash-bus'
  | 'power-limit'
  | 'voltage-tolerance'
  | 'peripheral-conflict'
  | 'runtime-limit';

export interface HardwareCaveat {
  id: string;
  severity: HardwareCaveatSeverity;
  category: HardwareCaveatCategory;
  pins?: readonly string[];
  message: string;
}

export interface I2cBusProfile {
  id: string;
  sda: string;
  scl: string;
}

export interface SpiBusProfile {
  id: string;
  mosi: string;
  miso: string;
  sck: string;
  ss: string;
}

export interface UartBusProfile {
  id: string;
  tx: string;
  rx: string;
}

export interface BoardCapabilityProfile {
  boardId: string;
  mcuFamily: McuFamily;
  mcu: string;
  logicVoltageV: number;
  fiveVoltTolerant: boolean;
  /** Safe recommended continuous source/sink current per GPIO (mA). */
  maxPinCurrentMa: number;
  /** Datasheet absolute max current per GPIO (mA), when distinct from recommended. */
  absoluteMaxPinCurrentMa: number;
  /** Safe total continuous GPIO current across the chip / bank (mA). */
  totalGpioCurrentMa: number;
  pwmPins: readonly string[];
  adcPins: readonly string[];
  /** Resolution in bits; 0 when the board has no onboard ADC. */
  adcBits: number;
  dacPins: readonly string[];
  inputOnlyPins: readonly string[];
  strappingPins: readonly string[];
  adc2Pins: readonly string[];
  flashPins: readonly string[];
  i2c: readonly I2cBusProfile[];
  spi: readonly SpiBusProfile[];
  uart: readonly UartBusProfile[];
  wifi: boolean;
  ble: boolean;
  can: boolean;
  /** Onboard user-programmable flash in bytes; 0 for SD/NVMe-booted Linux SBCs. */
  flashBytes: number;
  ramBytes: number;
  frameworks: readonly SupportedFramework[];
  simulationRuntime: SimulationRuntime;
  /** Arduino CLI FQBN when compilation is configured in @breadbox/sim. */
  compileTarget?: string;
  /** Honest summary of what is and is not simulated in Breadbox. */
  simulationNotes: string;
  caveats: readonly HardwareCaveat[];
}

export interface SimulationSupportEntry {
  boardId: string;
  mcu: string;
  mcuFamily: McuFamily;
  simulationRuntime: SimulationRuntime;
  compiles: boolean;
  emulates: boolean;
  compileTarget?: string;
  simulationNotes: string;
}

export interface BoardRequirements {
  logicVoltageV?: number;
  fiveVoltTolerant?: boolean;
  mcuFamily?: McuFamily;
  minPwmPins?: number;
  minAdcPins?: number;
  minAdcBits?: number;
  minDacPins?: number;
  requiresI2c?: boolean;
  requiresSpi?: boolean;
  requiresUart?: boolean;
  minUartBuses?: number;
  wifi?: boolean;
  ble?: boolean;
  can?: boolean;
  minFlashBytes?: number;
  minRamBytes?: number;
  minPinCurrentMa?: number;
  framework?: SupportedFramework;
  simulationRuntimes?: readonly SimulationRuntime[];
  requireEmulation?: boolean;
  requireCompile?: boolean;
}

const RP2040_GPIO_PINS = [
  ...Array.from({ length: 23 }, (_, i) => `GP${i}`),
  'GP26',
  'GP27',
  'GP28',
] as const;

const ESP32_S3_PWM_PINS = [
  ...Array.from({ length: 22 }, (_, i) => `GPIO${i}`),
  ...Array.from({ length: 14 }, (_, i) => `GPIO${i + 35}`),
] as const;

const ESP32_S3_ADC_PINS = Array.from({ length: 20 }, (_, i) => `GPIO${i + 1}`);
const ESP32_S3_ADC2_PINS = Array.from({ length: 10 }, (_, i) => `GPIO${i + 11}`);

const MEGA_ADC_PINS = Array.from({ length: 16 }, (_, i) => `A${i}`);

const RAW_PROFILES: readonly BoardCapabilityProfile[] = [
  {
    boardId: 'arduino-uno-r3',
    mcuFamily: 'avr',
    mcu: 'ATmega328P',
    logicVoltageV: 5,
    fiveVoltTolerant: true,
    maxPinCurrentMa: 20,
    absoluteMaxPinCurrentMa: 40,
    totalGpioCurrentMa: 200,
    pwmPins: ['D3', 'D5', 'D6', 'D9', 'D10', 'D11'],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
    adcBits: 10,
    dacPins: [],
    inputOnlyPins: [],
    strappingPins: [],
    adc2Pins: [],
    flashPins: [],
    i2c: [{ id: 'Wire', sda: 'A4', scl: 'A5' }],
    spi: [{ id: 'SPI', mosi: 'D11', miso: 'D12', sck: 'D13', ss: 'D10' }],
    uart: [{ id: 'Serial', tx: 'D1', rx: 'D0' }],
    wifi: false,
    ble: false,
    can: false,
    flashBytes: 32256,
    ramBytes: 2048,
    frameworks: ['arduino'],
    simulationRuntime: 'avr8js',
    compileTarget: 'arduino:avr:uno',
    simulationNotes: 'Full in-browser ATmega328P instruction and peripheral emulation via avr8js (GPIO, PWM, ADC, UART, I2C displays, ultrasonic, servo).',
    caveats: [
      { id: 'uno-uart-usb', severity: 'warning', category: 'peripheral-conflict', pins: ['D0', 'D1'], message: 'D0/D1 are wired to the USB-UART bridge; avoid attaching loads while uploading or using Serial.' },
      { id: 'uno-servo-timer1', severity: 'warning', category: 'peripheral-conflict', pins: ['D9', 'D10'], message: 'The Arduino Servo library takes over Timer1, disabling hardware PWM on D9 and D10.' },
      { id: 'uno-i2c-adc', severity: 'info', category: 'peripheral-conflict', pins: ['A4', 'A5'], message: 'A4 (SDA) and A5 (SCL) are shared between I2C and analog inputs.' },
      { id: 'uno-3v3-limit', severity: 'warning', category: 'power-limit', pins: ['3V3'], message: 'The 3.3 V rail is limited to ~50 mA from the onboard regulator/USB-UART bridge.' },
    ],
  },
  {
    boardId: 'arduino-nano-v3',
    mcuFamily: 'avr',
    mcu: 'ATmega328P',
    logicVoltageV: 5,
    fiveVoltTolerant: true,
    maxPinCurrentMa: 20,
    absoluteMaxPinCurrentMa: 40,
    totalGpioCurrentMa: 200,
    pwmPins: ['D3', 'D5', 'D6', 'D9', 'D10', 'D11'],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'],
    adcBits: 10,
    dacPins: [],
    inputOnlyPins: ['A6', 'A7'],
    strappingPins: [],
    adc2Pins: [],
    flashPins: [],
    i2c: [{ id: 'Wire', sda: 'A4', scl: 'A5' }],
    spi: [{ id: 'SPI', mosi: 'D11', miso: 'D12', sck: 'D13', ss: 'D10' }],
    uart: [{ id: 'Serial', tx: 'D1', rx: 'D0' }],
    wifi: false,
    ble: false,
    can: false,
    flashBytes: 30720,
    ramBytes: 2048,
    frameworks: ['arduino'],
    simulationRuntime: 'avr8js',
    compileTarget: 'arduino:avr:nano',
    simulationNotes: 'Full in-browser ATmega328P instruction and peripheral emulation via avr8js (same core as Uno R3; 2 KiB bootloader reduces usable flash).',
    caveats: [
      { id: 'nano-a6-a7-analog-only', severity: 'warning', category: 'pin-direction', pins: ['A6', 'A7'], message: 'A6 and A7 are analog-input-only pins with no digital I/O or internal pull-up resistors.' },
      { id: 'nano-uart-usb', severity: 'warning', category: 'peripheral-conflict', pins: ['D0', 'D1'], message: 'D0/D1 are wired to the USB-UART bridge; avoid attaching loads while uploading or using Serial.' },
      { id: 'nano-servo-timer1', severity: 'warning', category: 'peripheral-conflict', pins: ['D9', 'D10'], message: 'The Arduino Servo library takes over Timer1, disabling hardware PWM on D9 and D10.' },
      { id: 'nano-3v3-limit', severity: 'warning', category: 'power-limit', pins: ['3V3'], message: 'The 3.3 V rail comes from the USB-UART bridge and is limited to ~50 mA.' },
    ],
  },
  {
    boardId: 'arduino-mega-2560',
    mcuFamily: 'avr',
    mcu: 'ATmega2560',
    logicVoltageV: 5,
    fiveVoltTolerant: true,
    maxPinCurrentMa: 20,
    absoluteMaxPinCurrentMa: 40,
    totalGpioCurrentMa: 200,
    pwmPins: ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'D44', 'D45', 'D46'],
    adcPins: MEGA_ADC_PINS,
    adcBits: 10,
    dacPins: [],
    inputOnlyPins: [],
    strappingPins: [],
    adc2Pins: [],
    flashPins: [],
    i2c: [{ id: 'Wire', sda: 'D20', scl: 'D21' }],
    spi: [{ id: 'SPI', mosi: 'D51', miso: 'D50', sck: 'D52', ss: 'D53' }],
    uart: [
      { id: 'Serial', tx: 'D1', rx: 'D0' },
      { id: 'Serial1', tx: 'D18', rx: 'D19' },
      { id: 'Serial2', tx: 'D16', rx: 'D17' },
      { id: 'Serial3', tx: 'D14', rx: 'D15' },
    ],
    wifi: false,
    ble: false,
    can: false,
    flashBytes: 253952,
    ramBytes: 8192,
    frameworks: ['arduino'],
    simulationRuntime: 'compile-only',
    compileTarget: 'arduino:avr:mega',
    simulationNotes: 'Compiles via arduino-cli (arduino:avr:mega), but avr8js in Breadbox only emulates ATmega328P (Uno/Nano). Run electrical verification statically and test firmware on hardware.',
    caveats: [
      { id: 'mega-runtime', severity: 'warning', category: 'runtime-limit', message: 'ATmega2560 compiles to HEX but is not executed by the avr8js simulator (ATmega328P-only).' },
      { id: 'mega-uart-usb', severity: 'warning', category: 'peripheral-conflict', pins: ['D0', 'D1'], message: 'D0/D1 (Serial) are wired to USB; use Serial1–Serial3 for external UART modules.' },
      { id: 'mega-3v3-limit', severity: 'warning', category: 'power-limit', pins: ['3V3'], message: 'The 3.3 V rail is limited to ~50 mA; use an external regulator for Wi-Fi or radio modules.' },
    ],
  },
  {
    boardId: 'arduino-uno-r4-wifi',
    mcuFamily: 'renesas-ra',
    mcu: 'RA4M1',
    logicVoltageV: 5,
    fiveVoltTolerant: true,
    maxPinCurrentMa: 8,
    absoluteMaxPinCurrentMa: 8,
    totalGpioCurrentMa: 60,
    pwmPins: ['D3', 'D5', 'D6', 'D9', 'D10', 'D11'],
    adcPins: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'],
    adcBits: 14,
    dacPins: ['A0'],
    inputOnlyPins: [],
    strappingPins: [],
    adc2Pins: [],
    flashPins: [],
    i2c: [{ id: 'Wire', sda: 'A4', scl: 'A5' }],
    spi: [{ id: 'SPI', mosi: 'D11', miso: 'D12', sck: 'D13', ss: 'D10' }],
    uart: [{ id: 'Serial1', tx: 'D1', rx: 'D0' }],
    wifi: true,
    ble: true,
    can: true,
    flashBytes: 262144,
    ramBytes: 32768,
    frameworks: ['arduino'],
    simulationRuntime: 'static-only',
    simulationNotes: 'Static ERC/power/wiring verification only. Renesas RA4M1 core is not yet configured in @breadbox/sim compile targets or emulators.',
    caveats: [
      { id: 'r4-pin-current', severity: 'critical', category: 'power-limit', message: 'RA4M1 GPIO pins are rated for only 8 mA per pin (60 mA total), much lower than Uno R3 (20 mA / 200 mA).' },
      { id: 'r4-esp32-s3-voltage', severity: 'warning', category: 'voltage-tolerance', message: 'The onboard ESP32-S3 Wi-Fi/BLE coprocessor uses 3.3 V logic and is not 5 V tolerant.' },
      { id: 'r4-static-only', severity: 'info', category: 'runtime-limit', message: 'No compiler FQBN or emulator runtime is configured for arduino-uno-r4-wifi yet.' },
    ],
  },
  {
    boardId: 'esp32-devkit-v1',
    mcuFamily: 'esp32',
    mcu: 'ESP32-WROOM-32',
    logicVoltageV: 3.3,
    fiveVoltTolerant: false,
    maxPinCurrentMa: 12,
    absoluteMaxPinCurrentMa: 40,
    totalGpioCurrentMa: 200,
    pwmPins: [
      'GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO16', 'GPIO17',
      'GPIO18', 'GPIO19', 'GPIO21', 'GPIO22', 'GPIO23', 'GPIO25', 'GPIO26', 'GPIO27', 'GPIO32', 'GPIO33',
    ],
    adcPins: [
      'GPIO32', 'GPIO33', 'GPIO34', 'GPIO35', 'GPIO36', 'GPIO39',
      'GPIO0', 'GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO25', 'GPIO26', 'GPIO27',
    ],
    adcBits: 12,
    dacPins: ['GPIO25', 'GPIO26'],
    inputOnlyPins: ['GPIO34', 'GPIO35', 'GPIO36', 'GPIO39'],
    strappingPins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO15'],
    adc2Pins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO25', 'GPIO26', 'GPIO27'],
    flashPins: ['GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11'],
    i2c: [{ id: 'Wire', sda: 'GPIO21', scl: 'GPIO22' }],
    spi: [{ id: 'VSPI', mosi: 'GPIO23', miso: 'GPIO19', sck: 'GPIO18', ss: 'GPIO5' }],
    uart: [
      { id: 'UART0', tx: 'TX0', rx: 'RX0' },
      { id: 'UART2', tx: 'GPIO17', rx: 'GPIO16' },
    ],
    wifi: true,
    ble: true,
    can: true,
    flashBytes: 4194304,
    ramBytes: 327680,
    frameworks: ['arduino', 'micropython', 'esp-idf'],
    simulationRuntime: 'esp32-qemu',
    compileTarget: 'esp32:esp32:esp32',
    simulationNotes: 'Compiles via arduino-cli (esp32:esp32:esp32) and runs the real binary under native Espressif QEMU (qemu-system-xtensa) with UART0 capture. Wi-Fi/BLE radio and external GPIO peripherals are not bridged.',
    caveats: [
      { id: 'esp32-input-only', severity: 'critical', category: 'pin-direction', pins: ['GPIO34', 'GPIO35', 'GPIO36', 'GPIO39'], message: 'GPIO34, GPIO35, GPIO36, and GPIO39 are input-only with no output driver and no internal pull-up/pull-down resistors.' },
      { id: 'esp32-adc2-wifi', severity: 'critical', category: 'adc-conflict', pins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15', 'GPIO25', 'GPIO26', 'GPIO27'], message: 'ADC2 pins cannot be used for analog reads while Wi-Fi is active; use ADC1 (GPIO32–36, GPIO39) instead.' },
      { id: 'esp32-strapping', severity: 'critical', category: 'strapping', pins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO15'], message: 'Boot strapping pins are sampled at reset. Pulling GPIO12 high selects 1.8 V flash and causes a boot loop.' },
      { id: 'esp32-flash-bus', severity: 'critical', category: 'flash-bus', pins: ['GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11'], message: 'GPIO6–GPIO11 are connected to the internal SPI flash chip; do not wire anything to them.' },
      { id: 'esp32-3v3-only', severity: 'critical', category: 'voltage-tolerance', message: 'GPIOs are strictly 3.3 V and not 5 V tolerant; use a level shifter for 5 V sensors.' },
      { id: 'esp32-qemu-limits', severity: 'info', category: 'runtime-limit', message: 'QEMU executes CPU and UART0 only; Wi-Fi/BLE radio and external GPIO peripherals require physical hardware.' },
    ],
  },
  {
    boardId: 'esp32-s3-devkitc-1',
    mcuFamily: 'esp32',
    mcu: 'ESP32-S3',
    logicVoltageV: 3.3,
    fiveVoltTolerant: false,
    maxPinCurrentMa: 12,
    absoluteMaxPinCurrentMa: 40,
    totalGpioCurrentMa: 200,
    pwmPins: ESP32_S3_PWM_PINS,
    adcPins: ESP32_S3_ADC_PINS,
    adcBits: 12,
    dacPins: [],
    inputOnlyPins: [],
    strappingPins: ['GPIO0', 'GPIO3', 'GPIO45', 'GPIO46'],
    adc2Pins: ESP32_S3_ADC2_PINS,
    flashPins: ['GPIO26', 'GPIO27', 'GPIO28', 'GPIO29', 'GPIO30', 'GPIO31', 'GPIO32'],
    i2c: [{ id: 'Wire', sda: 'GPIO8', scl: 'GPIO9' }],
    spi: [{ id: 'FSPI', mosi: 'GPIO11', miso: 'GPIO13', sck: 'GPIO12', ss: 'GPIO10' }],
    uart: [{ id: 'UART0', tx: 'GPIO43', rx: 'GPIO44' }],
    wifi: true,
    ble: true,
    can: true,
    flashBytes: 8388608,
    ramBytes: 524288,
    frameworks: ['arduino', 'micropython', 'circuitpython', 'esp-idf'],
    simulationRuntime: 'compile-only',
    compileTarget: 'esp32:esp32:esp32s3',
    simulationNotes: 'Compiles via arduino-cli (esp32:esp32:esp32s3). The bundled QEMU runtime targets classic ESP32 only, not ESP32-S3.',
    caveats: [
      { id: 'esp32s3-strapping', severity: 'critical', category: 'strapping', pins: ['GPIO0', 'GPIO3', 'GPIO45', 'GPIO46'], message: 'GPIO0, GPIO3, GPIO45, and GPIO46 are boot strapping pins; avoid external pulls that alter boot mode or VDD_SPI voltage.' },
      { id: 'esp32s3-adc2-wifi', severity: 'critical', category: 'adc-conflict', pins: ESP32_S3_ADC2_PINS, message: 'ADC2 (GPIO11–GPIO20) conflicts with Wi-Fi; prefer ADC1 (GPIO1–GPIO10) when Wi-Fi is enabled.' },
      { id: 'esp32s3-usb-pins', severity: 'warning', category: 'peripheral-conflict', pins: ['GPIO19', 'GPIO20'], message: 'GPIO19 (USB D-) and GPIO20 (USB D+) carry native USB-OTG/JTAG signals.' },
      { id: 'esp32s3-psram-octal', severity: 'warning', category: 'flash-bus', pins: ['GPIO35', 'GPIO36', 'GPIO37'], message: 'On octal-flash/PSRAM ESP32-S3 modules (N8R8/N16R8), GPIO35–GPIO37 are reserved internally.' },
      { id: 'esp32s3-3v3-only', severity: 'critical', category: 'voltage-tolerance', message: 'GPIOs are strictly 3.3 V and not 5 V tolerant.' },
      { id: 'esp32s3-no-dac', severity: 'info', category: 'peripheral-conflict', message: 'Unlike the classic ESP32, the ESP32-S3 does not include an internal DAC.' },
    ],
  },
  {
    boardId: 'esp32-cam',
    mcuFamily: 'esp32',
    mcu: 'ESP32-S',
    logicVoltageV: 3.3,
    fiveVoltTolerant: false,
    maxPinCurrentMa: 12,
    absoluteMaxPinCurrentMa: 40,
    totalGpioCurrentMa: 200,
    pwmPins: ['GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15'],
    adcPins: ['GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15'],
    adcBits: 12,
    dacPins: [],
    inputOnlyPins: [],
    strappingPins: ['GPIO0', 'GPIO2', 'GPIO12', 'GPIO15'],
    adc2Pins: ['GPIO0', 'GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15'],
    flashPins: [],
    i2c: [{ id: 'Wire', sda: 'GPIO14', scl: 'GPIO15' }],
    spi: [{ id: 'HSPI', mosi: 'GPIO13', miso: 'GPIO12', sck: 'GPIO14', ss: 'GPIO15' }],
    uart: [{ id: 'UART0', tx: 'GPIO1', rx: 'GPIO3' }],
    wifi: true,
    ble: true,
    can: true,
    flashBytes: 4194304,
    ramBytes: 327680,
    frameworks: ['arduino', 'micropython', 'esp-idf'],
    simulationRuntime: 'static-only',
    simulationNotes: 'Static ERC/power/wiring verification only. ESP32-CAM has no dedicated camera/PSRAM emulator or configured FQBN entry in @breadbox/sim.',
    caveats: [
      { id: 'esp32cam-all-adc2', severity: 'critical', category: 'adc-conflict', pins: ['GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15'], message: 'All broken-out ADC pins on ESP32-CAM belong to ADC2 and cannot be read while Wi-Fi is active.' },
      { id: 'esp32cam-strapping', severity: 'critical', category: 'strapping', pins: ['GPIO0', 'GPIO2', 'GPIO12', 'GPIO15'], message: 'GPIO0 must be pulled low during flashing and released to boot; GPIO12 high selects 1.8 V flash.' },
      { id: 'esp32cam-sd-flashled', severity: 'warning', category: 'peripheral-conflict', pins: ['GPIO2', 'GPIO4', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15'], message: 'GPIO4 drives the onboard high-power flash LED; GPIO2/4/12/13/14/15 are shared with the microSD card slot.' },
      { id: 'esp32cam-psram', severity: 'warning', category: 'flash-bus', pins: ['GPIO16'], message: 'GPIO16 is connected to onboard 4 MiB PSRAM on AI-Thinker ESP32-CAM modules.' },
      { id: 'esp32cam-3v3-only', severity: 'critical', category: 'voltage-tolerance', message: 'GPIOs are strictly 3.3 V and not 5 V tolerant. Use a stable 5 V supply for Wi-Fi + camera bursts.' },
    ],
  },
  {
    boardId: 'esp8266-nodemcu-v3',
    mcuFamily: 'esp8266',
    mcu: 'ESP8266EX',
    logicVoltageV: 3.3,
    fiveVoltTolerant: false,
    maxPinCurrentMa: 12,
    absoluteMaxPinCurrentMa: 12,
    totalGpioCurrentMa: 132,
    pwmPins: ['GPIO0', 'GPIO1', 'GPIO2', 'GPIO3', 'GPIO4', 'GPIO5', 'GPIO12', 'GPIO13', 'GPIO14', 'GPIO15'],
    adcPins: ['A0'],
    adcBits: 10,
    dacPins: [],
    inputOnlyPins: ['A0'],
    strappingPins: ['GPIO0', 'GPIO2', 'GPIO15'],
    adc2Pins: [],
    flashPins: ['GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11'],
    i2c: [{ id: 'Wire', sda: 'GPIO4', scl: 'GPIO5' }],
    spi: [{ id: 'HSPI', mosi: 'GPIO13', miso: 'GPIO12', sck: 'GPIO14', ss: 'GPIO15' }],
    uart: [{ id: 'UART0', tx: 'GPIO1', rx: 'GPIO3' }],
    wifi: true,
    ble: false,
    can: false,
    flashBytes: 4194304,
    ramBytes: 81920,
    frameworks: ['arduino', 'micropython'],
    simulationRuntime: 'compile-only',
    compileTarget: 'esp8266:esp8266:nodemcuv2',
    simulationNotes: 'Compiles via arduino-cli (esp8266:esp8266:nodemcuv2). No ESP8266 emulator runtime is bundled in Breadbox.',
    caveats: [
      { id: 'esp8266-flash-bus', severity: 'critical', category: 'flash-bus', pins: ['GPIO6', 'GPIO7', 'GPIO8', 'GPIO9', 'GPIO10', 'GPIO11'], message: 'GPIO6–GPIO11 connect to the internal SPI flash chip and are not usable as general I/O.' },
      { id: 'esp8266-strapping', severity: 'critical', category: 'strapping', pins: ['GPIO0', 'GPIO2', 'GPIO15'], message: 'GPIO0, GPIO2, and GPIO15 control boot mode; GPIO15 must stay low and GPIO0/2 high for normal boot.' },
      { id: 'esp8266-gpio16', severity: 'warning', category: 'peripheral-conflict', pins: ['GPIO16'], message: 'GPIO16 has no hardware interrupts, PWM, or I2C support; it is primarily used for deep-sleep wake.' },
      { id: 'esp8266-a0-range', severity: 'warning', category: 'voltage-tolerance', pins: ['A0'], message: 'Bare ESP8266EX ADC accepts 0–1.0 V; NodeMCU V3 includes a voltage divider scaling input to ~0–3.2 V.' },
      { id: 'esp8266-3v3-only', severity: 'critical', category: 'voltage-tolerance', message: 'GPIOs are strictly 3.3 V (12 mA max per pin) and not 5 V tolerant.' },
    ],
  },
  {
    boardId: 'raspberry-pi-pico',
    mcuFamily: 'rp2040',
    mcu: 'RP2040',
    logicVoltageV: 3.3,
    fiveVoltTolerant: false,
    maxPinCurrentMa: 4,
    absoluteMaxPinCurrentMa: 12,
    totalGpioCurrentMa: 50,
    pwmPins: RP2040_GPIO_PINS,
    adcPins: ['GP26', 'GP27', 'GP28'],
    adcBits: 12,
    dacPins: [],
    inputOnlyPins: [],
    strappingPins: [],
    adc2Pins: [],
    flashPins: [],
    i2c: [
      { id: 'I2C0', sda: 'GP4', scl: 'GP5' },
      { id: 'I2C1', sda: 'GP6', scl: 'GP7' },
    ],
    spi: [{ id: 'SPI0', mosi: 'GP3', miso: 'GP0', sck: 'GP2', ss: 'GP1' }],
    uart: [{ id: 'UART0', tx: 'GP0', rx: 'GP1' }],
    wifi: false,
    ble: false,
    can: false,
    flashBytes: 2097152,
    ramBytes: 270336,
    frameworks: ['arduino', 'micropython', 'circuitpython'],
    simulationRuntime: 'rp2040js',
    compileTarget: 'rp2040:rp2040:rpipico',
    simulationNotes: 'Full in-browser RP2040 emulation via rp2040js with USB CDC serial, GPIO, PWM, and button/LED/buzzer wiring.',
    caveats: [
      { id: 'rp2040-3v3-only', severity: 'critical', category: 'voltage-tolerance', message: 'All RP2040 GPIOs are strictly 3.3 V and not 5 V tolerant.' },
      { id: 'rp2040-iovdd-limit', severity: 'warning', category: 'power-limit', message: 'RP2040 total GPIO bank (IOVDD) current limit is 50 mA across all pins (4 mA default, up to 12 mA programmable per pin).' },
      { id: 'rp2040-3v3-rail', severity: 'warning', category: 'power-limit', pins: ['3V3'], message: 'Onboard buck-boost 3V3_OUT rail is limited to 300 mA.' },
      { id: 'rp2040-uart0-spi0', severity: 'info', category: 'peripheral-conflict', pins: ['GP0', 'GP1'], message: 'GP0/GP1 carry default UART0 (Serial1) and overlap with SPI0 RX/CSn.' },
    ],
  },
  {
    boardId: 'raspberry-pi-4-model-b',
    mcuFamily: 'bcm27xx',
    mcu: 'BCM2711',
    logicVoltageV: 3.3,
    fiveVoltTolerant: false,
    maxPinCurrentMa: 16,
    absoluteMaxPinCurrentMa: 16,
    totalGpioCurrentMa: 50,
    pwmPins: ['GPIO12', 'GPIO13', 'GPIO18', 'GPIO19'],
    adcPins: [],
    adcBits: 0,
    dacPins: [],
    inputOnlyPins: [],
    strappingPins: [],
    adc2Pins: [],
    flashPins: [],
    i2c: [{ id: 'I2C1', sda: 'GPIO2', scl: 'GPIO3' }],
    spi: [{ id: 'SPI0', mosi: 'GPIO10', miso: 'GPIO9', sck: 'GPIO11', ss: 'GPIO8' }],
    uart: [{ id: 'UART0', tx: 'GPIO14', rx: 'GPIO15' }],
    wifi: true,
    ble: true,
    can: false,
    flashBytes: 0,
    ramBytes: 2147483648,
    frameworks: ['micropython', 'circuitpython'],
    simulationRuntime: 'static-only',
    simulationNotes: 'Static ERC/power/wiring verification only. Linux single-board computers are not compiled via arduino-cli or emulated in-browser.',
    caveats: [
      { id: 'rpi4-no-adc', severity: 'warning', category: 'peripheral-conflict', message: 'Raspberry Pi 4 has no onboard ADC or DAC; use an external I2C/SPI ADC (e.g. ADS1115) for analog sensors.' },
      { id: 'rpi4-3v3-only', severity: 'critical', category: 'voltage-tolerance', message: 'All 40-pin header GPIOs are strictly 3.3 V (not 5 V tolerant) with ~50 mA combined GPIO limit.' },
      { id: 'rpi4-power-supply', severity: 'warning', category: 'power-limit', pins: ['5V'], message: 'Requires a 5 V / 3 A USB-C power supply; booting uses microSD rather than onboard flash.' },
      { id: 'rpi4-static-only', severity: 'info', category: 'runtime-limit', message: 'Linux SBC target — runs full OS software (CPython, C++, Node) on hardware; static checks only in Breadbox.' },
    ],
  },
  {
    boardId: 'raspberry-pi-5',
    mcuFamily: 'bcm27xx',
    mcu: 'BCM2712',
    logicVoltageV: 3.3,
    fiveVoltTolerant: false,
    maxPinCurrentMa: 16,
    absoluteMaxPinCurrentMa: 16,
    totalGpioCurrentMa: 50,
    pwmPins: ['GPIO12', 'GPIO13', 'GPIO18', 'GPIO19'],
    adcPins: [],
    adcBits: 0,
    dacPins: [],
    inputOnlyPins: [],
    strappingPins: [],
    adc2Pins: [],
    flashPins: [],
    i2c: [{ id: 'I2C1', sda: 'GPIO2', scl: 'GPIO3' }],
    spi: [{ id: 'SPI0', mosi: 'GPIO10', miso: 'GPIO9', sck: 'GPIO11', ss: 'GPIO8' }],
    uart: [{ id: 'UART0', tx: 'GPIO14', rx: 'GPIO15' }],
    wifi: true,
    ble: true,
    can: false,
    flashBytes: 0,
    ramBytes: 4294967296,
    frameworks: ['micropython', 'circuitpython'],
    simulationRuntime: 'static-only',
    simulationNotes: 'Static ERC/power/wiring verification only. Linux single-board computers are not compiled via arduino-cli or emulated in-browser.',
    caveats: [
      { id: 'rpi5-no-adc', severity: 'warning', category: 'peripheral-conflict', message: 'Raspberry Pi 5 has no onboard ADC or DAC; use an external I2C/SPI ADC (e.g. ADS1115) for analog sensors.' },
      { id: 'rpi5-3v3-only', severity: 'critical', category: 'voltage-tolerance', message: 'All 40-pin header GPIOs (via RP1 southbridge) are strictly 3.3 V (not 5 V tolerant) with ~50 mA combined GPIO limit.' },
      { id: 'rpi5-power-supply', severity: 'warning', category: 'power-limit', pins: ['5V'], message: 'Requires a 5 V / 5 A USB-C PD power supply for full peripheral budget; boots from microSD/NVMe rather than onboard flash.' },
      { id: 'rpi5-static-only', severity: 'info', category: 'runtime-limit', message: 'Linux SBC target — runs full OS software (CPython, C++, Node) on hardware; static checks only in Breadbox.' },
    ],
  },
];

const BY_ID = new Map<string, BoardCapabilityProfile>(RAW_PROFILES.map((p) => [p.boardId, p]));

const EMULATED_RUNTIMES = new Set<SimulationRuntime>(['avr8js', 'rp2040js', 'esp32-qemu']);

export function getBoardCapabilities(boardId: string): BoardCapabilityProfile | undefined {
  return BY_ID.get(boardId);
}

export function listBoardCapabilities(): BoardCapabilityProfile[] {
  return [...RAW_PROFILES];
}

export function getSimulationSupportMatrix(): SimulationSupportEntry[] {
  return RAW_PROFILES.map((p) => ({
    boardId: p.boardId,
    mcu: p.mcu,
    mcuFamily: p.mcuFamily,
    simulationRuntime: p.simulationRuntime,
    compiles: p.simulationRuntime !== 'static-only',
    emulates: EMULATED_RUNTIMES.has(p.simulationRuntime),
    ...(p.compileTarget ? { compileTarget: p.compileTarget } : {}),
    simulationNotes: p.simulationNotes,
  }));
}

export function findCompatibleBoards(requirements: BoardRequirements = {}): BoardCapabilityProfile[] {
  return RAW_PROFILES.filter((p) => {
    if (requirements.logicVoltageV !== undefined && p.logicVoltageV !== requirements.logicVoltageV) return false;
    if (requirements.fiveVoltTolerant !== undefined && p.fiveVoltTolerant !== requirements.fiveVoltTolerant) return false;
    if (requirements.mcuFamily !== undefined && p.mcuFamily !== requirements.mcuFamily) return false;
    if (requirements.minPwmPins !== undefined && p.pwmPins.length < requirements.minPwmPins) return false;
    if (requirements.minAdcPins !== undefined && p.adcPins.length < requirements.minAdcPins) return false;
    if (requirements.minAdcBits !== undefined && p.adcBits < requirements.minAdcBits) return false;
    if (requirements.minDacPins !== undefined && p.dacPins.length < requirements.minDacPins) return false;
    if (requirements.requiresI2c && p.i2c.length === 0) return false;
    if (requirements.requiresSpi && p.spi.length === 0) return false;
    if (requirements.requiresUart && p.uart.length === 0) return false;
    if (requirements.minUartBuses !== undefined && p.uart.length < requirements.minUartBuses) return false;
    if (requirements.wifi !== undefined && p.wifi !== requirements.wifi) return false;
    if (requirements.ble !== undefined && p.ble !== requirements.ble) return false;
    if (requirements.can !== undefined && p.can !== requirements.can) return false;
    if (requirements.minFlashBytes !== undefined && p.flashBytes < requirements.minFlashBytes) return false;
    if (requirements.minRamBytes !== undefined && p.ramBytes < requirements.minRamBytes) return false;
    if (requirements.minPinCurrentMa !== undefined && p.maxPinCurrentMa < requirements.minPinCurrentMa) return false;
    if (requirements.framework !== undefined && !p.frameworks.includes(requirements.framework)) return false;
    if (requirements.simulationRuntimes !== undefined && !requirements.simulationRuntimes.includes(p.simulationRuntime)) return false;
    if (requirements.requireEmulation && !EMULATED_RUNTIMES.has(p.simulationRuntime)) return false;
    if (requirements.requireCompile && p.simulationRuntime === 'static-only') return false;
    return true;
  });
}
