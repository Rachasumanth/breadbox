import type { ProjectDoc, Vec3 } from '@breadbox/schema';
import { getTemplate } from '@breadbox/projects';

export interface PartRequirement {
  /** Human-readable label for reporting. */
  label: string;
  /** At least one component in the build must match one of these catalog partIds. */
  oneOf: string[];
  /** Minimum count matching `oneOf`. Defaults to 1. */
  minCount?: number;
}

export interface AgentEvalRequirements {
  boardPartId: string;
  requiredParts: PartRequirement[];
  forbiddenParts?: string[];
  /** Required firmware regexes checked against the combined firmware source. */
  firmwarePatterns: Array<{ label: string; pattern: string }>;
  /** Firmware regexes that must NOT appear (e.g. driving input-only pins). */
  forbiddenFirmwarePatterns?: Array<{ label: string; pattern: string }>;
  /** Required library names (case-insensitive substring match against `firmware.libraries`). */
  requiredLibraries?: string[];
  /** Assembly bounding-box limit [X, Y, Z] in mm (computed from component positions + catalog bboxes). */
  maxBedSizeMm?: Vec3;
  /** Diagnostic codes that MUST NOT appear. */
  forbiddenCodes?: string[];
  /** Require zero ERC/power errors. Defaults to true. */
  requireZeroErrors?: boolean;
  /** Require zero warnings (stricter than errors-only). Defaults to true for reference specs. */
  requireZeroWarnings?: boolean;
}

export interface AgentEvalCase {
  id: string;
  title: string;
  prompt: string;
  domain: 'robotics' | 'iot' | 'automation' | 'embedded';
  requirements: AgentEvalRequirements;
  /** Deterministic offline reference build (requires zero LLM/network keys). */
  referenceBuild: () => ProjectDoc;
}

const DEFAULT_BED_MM: Vec3 = [220, 220, 250];

function cloneTemplate(id: string): ProjectDoc {
  const tpl = getTemplate(id);
  if (!tpl) throw new Error(`Missing template "${id}" for agent eval case.`);
  return structuredClone(tpl);
}

function withBme280OnEsp32(): ProjectDoc {
  const d = cloneTemplate('esp32-weather-station');
  d.components['bme'] = {
    id: 'bme',
    partId: 'bme280-environmental',
    label: 'BME280',
    transform: { position: [0, 45, 0], rotation: [0, 0, 0, 1] },
  };
  d.nets['rail-3v3'].connections.push({ componentId: 'bme', pinId: 'VCC' });
  d.nets['i2c-sda'].connections.push({ componentId: 'bme', pinId: 'SDA' });
  d.nets['i2c-scl'].connections.push({ componentId: 'bme', pinId: 'SCL' });
  d.nets['gnd'].connections.push({ componentId: 'bme', pinId: 'GND' });
  d.firmware.libraries.push('Adafruit BME280 Library');
  d.firmware.files[d.firmware.entry] += '\n// BME280 I2C reading stub: Wire.begin(21, 22);\n';
  return d;
}

function withBme280OnPico(): ProjectDoc {
  const d = cloneTemplate('pico-blink-button');
  d.components['bme'] = {
    id: 'bme',
    partId: 'bme280-environmental',
    label: 'BME280',
    transform: { position: [0, -50, 0], rotation: [0, 0, 0, 1] },
  };
  d.nets['rail-3v3'] = {
    id: 'rail-3v3',
    kind: 'power',
    connections: [
      { componentId: 'pico', pinId: '3V3' },
      { componentId: 'bme', pinId: 'VCC' },
    ],
  };
  d.nets['i2c-sda'] = {
    id: 'i2c-sda',
    kind: 'signal',
    connections: [
      { componentId: 'pico', pinId: 'GP4' },
      { componentId: 'bme', pinId: 'SDA' },
    ],
  };
  d.nets['i2c-scl'] = {
    id: 'i2c-scl',
    kind: 'signal',
    connections: [
      { componentId: 'pico', pinId: 'GP5' },
      { componentId: 'bme', pinId: 'SCL' },
    ],
  };
  d.nets['gnd'].connections.push({ componentId: 'bme', pinId: 'GND' });
  d.firmware.libraries.push('Wire');
  d.firmware.files[d.firmware.entry] += '\n// I2C sensors on GP4 (SDA) / GP5 (SCL): Wire.begin();\n';
  return d;
}

export const AGENT_EVAL_CASES: AgentEvalCase[] = [
  {
    id: 'agent-line-follower-uno',
    title: 'Two-Wheel Line-Following Robot (Uno)',
    prompt:
      'Build an Arduino Uno line-following robot with two IR line sensors, two TT gear motors through an L298N or TB6612 driver, a 2S Li-ion battery pack, and a bulk capacitor for motor noise.',
    domain: 'robotics',
    requirements: {
      boardPartId: 'arduino-uno-r3',
      requiredParts: [
        { label: 'IR line sensors', oneOf: ['ir-line-sensor'], minCount: 2 },
        { label: 'Motor driver', oneOf: ['l298n-module', 'tb6612fng-module'] },
        { label: 'DC motors', oneOf: ['tt-gear-motor'], minCount: 2 },
        { label: 'High-current battery', oneOf: ['battery-2s-18650'] },
        { label: 'Bulk capacitor', oneOf: ['capacitor-470uf'] },
      ],
      forbiddenParts: ['battery-9v-pp3'],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'digitalRead', pattern: '\\bdigitalRead\\s*\\(' },
        { label: 'analogWrite PWM', pattern: '\\banalogWrite\\s*\\(' },
      ],
      maxBedSizeMm: [240, 280, 250],
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: () => cloneTemplate('line-follower'),
  },
  {
    id: 'agent-obstacle-rover-uno',
    title: 'Obstacle-Avoiding Rover (Uno)',
    prompt:
      'Design an Arduino Uno obstacle-avoiding rover with an HC-SR04 ultrasonic sensor mounted on a panning SG90 servo, dual TT gear motors with an L298N driver, 2S 18650 pack, and bulk capacitor.',
    domain: 'robotics',
    requirements: {
      boardPartId: 'arduino-uno-r3',
      requiredParts: [
        { label: 'Ultrasonic sensor', oneOf: ['hc-sr04'] },
        { label: 'Panning servo', oneOf: ['sg90-servo'] },
        { label: 'Motor driver', oneOf: ['l298n-module', 'tb6612fng-module'] },
        { label: 'DC motors', oneOf: ['tt-gear-motor'], minCount: 2 },
        { label: '2S battery', oneOf: ['battery-2s-18650'] },
      ],
      forbiddenParts: ['battery-9v-pp3'],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'Servo usage', pattern: 'Servo' },
        { label: 'pulseIn distance read', pattern: '\\bpulseIn\\s*\\(' },
      ],
      requiredLibraries: ['Servo'],
      maxBedSizeMm: [240, 300, 250],
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: () => cloneTemplate('obstacle-rover'),
  },
  {
    id: 'agent-weather-station-uno',
    title: 'Desktop Weather Station (Uno)',
    prompt:
      'Create an Arduino Uno weather station using a DHT22 temperature/humidity sensor, an I2C SSD1306 OLED screen, a piezo buzzer alert, and a status LED with a current-limiting resistor.',
    domain: 'iot',
    requirements: {
      boardPartId: 'arduino-uno-r3',
      requiredParts: [
        { label: 'Temp/humidity sensor', oneOf: ['dht22', 'dht11'] },
        { label: 'I2C OLED display', oneOf: ['ssd1306-oled-i2c'] },
        { label: 'Alert buzzer', oneOf: ['piezo-buzzer', 'active-buzzer-5v'] },
        { label: 'Status LED', oneOf: ['led-5mm'] },
        { label: 'Series resistor', oneOf: ['resistor-220', 'resistor-1k'] },
      ],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'DHT usage', pattern: 'DHT' },
      ],
      requiredLibraries: ['SSD1306'],
      maxBedSizeMm: DEFAULT_BED_MM,
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: () => cloneTemplate('weather-station'),
  },
  {
    id: 'agent-plant-waterer-uno',
    title: 'Automated Plant Waterer (Uno)',
    prompt:
      'Build an Arduino Uno smart plant waterer with a soil moisture sensor on an ADC pin, a 5V mini water pump switched through a relay powered by a separate 5V supply, an I2C 16x2 LCD, and a manual override button.',
    domain: 'automation',
    requirements: {
      boardPartId: 'arduino-uno-r3',
      requiredParts: [
        { label: 'Soil moisture sensor', oneOf: ['soil-moisture-sensor'] },
        { label: 'Relay module', oneOf: ['relay-module-5v'] },
        { label: 'Water pump', oneOf: ['pump-5v-mini'] },
        { label: 'Dedicated pump PSU', oneOf: ['usb-power-5v'] },
        { label: 'I2C LCD', oneOf: ['lcd-16x2-i2c', 'lcd-20x4-i2c'] },
        { label: 'Manual button', oneOf: ['push-button'] },
      ],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'analogRead moisture', pattern: '\\banalogRead\\s*\\(' },
      ],
      requiredLibraries: ['LiquidCrystal'],
      maxBedSizeMm: DEFAULT_BED_MM,
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: () => cloneTemplate('plant-waterer'),
  },
  {
    id: 'agent-smart-dustbin-uno',
    title: 'Touchless Smart Dustbin (Uno)',
    prompt:
      'Build an Arduino Uno touchless smart dustbin with an HC-SR04 ultrasonic sensor, an SG90 servo on a hardware PWM pin to open the lid, a buzzer beep, and an I2C OLED status screen.',
    domain: 'automation',
    requirements: {
      boardPartId: 'arduino-uno-r3',
      requiredParts: [
        { label: 'Ultrasonic sensor', oneOf: ['hc-sr04'] },
        { label: 'Lid servo', oneOf: ['sg90-servo'] },
        { label: 'Buzzer', oneOf: ['piezo-buzzer', 'active-buzzer-5v'] },
        { label: 'I2C OLED', oneOf: ['ssd1306-oled-i2c'] },
      ],
      forbiddenParts: ['mg996r-servo'],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'Servo usage', pattern: 'Servo' },
      ],
      requiredLibraries: ['Servo'],
      maxBedSizeMm: DEFAULT_BED_MM,
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: () => cloneTemplate('smart-dustbin'),
  },
  {
    id: 'agent-esp32-wifi-weather',
    title: 'ESP32 Wi-Fi Weather Station',
    prompt:
      'Build a 3.3V ESP32 DevKit Wi-Fi weather station with a DHT22 sensor, SSD1306 I2C OLED on GPIO21/22, and a buzzer on a safe output pin (avoid strapping, flash, input-only, and ADC2+Wi-Fi conflicts).',
    domain: 'iot',
    requirements: {
      boardPartId: 'esp32-devkit-v1',
      requiredParts: [
        { label: 'DHT22 sensor', oneOf: ['dht22'] },
        { label: 'I2C OLED', oneOf: ['ssd1306-oled-i2c'] },
        { label: 'Buzzer', oneOf: ['piezo-buzzer'] },
      ],
      firmwarePatterns: [
        { label: 'WiFi include or begin', pattern: 'WiFi' },
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
      ],
      forbiddenFirmwarePatterns: [
        { label: 'Output on ESP32 input-only pin', pattern: 'pinMode\\s*\\(\\s*(34|35|36|39)\\s*,\\s*OUTPUT\\s*\\)' },
      ],
      requiredLibraries: ['WiFi'],
      maxBedSizeMm: DEFAULT_BED_MM,
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: () => cloneTemplate('esp32-weather-station'),
  },
  {
    id: 'agent-pico-blink-button',
    title: 'Pico Blink, Button & Buzzer Starter',
    prompt:
      'Build a Raspberry Pi Pico (RP2040) starter circuit with a status LED protected by a 220Ω resistor, a push button input, and a piezo buzzer.',
    domain: 'embedded',
    requirements: {
      boardPartId: 'raspberry-pi-pico',
      requiredParts: [
        { label: 'LED', oneOf: ['led-5mm'] },
        { label: 'Series resistor', oneOf: ['resistor-220', 'resistor-1k'] },
        { label: 'Push button', oneOf: ['push-button'] },
        { label: 'Buzzer', oneOf: ['piezo-buzzer'] },
      ],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'pinMode', pattern: '\\bpinMode\\s*\\(' },
      ],
      maxBedSizeMm: DEFAULT_BED_MM,
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: () => cloneTemplate('pico-blink-button'),
  },
  {
    id: 'agent-esp32-blink-button',
    title: 'ESP32 QEMU Blink, Button & Buzzer',
    prompt:
      'Build a non-Wi-Fi ESP32 DevKit V1 circuit with a resistor-protected LED on GPIO18, a push button on GPIO16, and a buzzer on GPIO19.',
    domain: 'embedded',
    requirements: {
      boardPartId: 'esp32-devkit-v1',
      requiredParts: [
        { label: 'LED', oneOf: ['led-5mm'] },
        { label: 'Series resistor', oneOf: ['resistor-220', 'resistor-1k'] },
        { label: 'Push button', oneOf: ['push-button'] },
        { label: 'Buzzer', oneOf: ['piezo-buzzer'] },
      ],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'digitalWrite', pattern: '\\bdigitalWrite\\s*\\(' },
      ],
      forbiddenFirmwarePatterns: [
        { label: 'Output on ESP32 input-only pin', pattern: 'pinMode\\s*\\(\\s*(34|35|36|39)\\s*,\\s*OUTPUT\\s*\\)' },
      ],
      maxBedSizeMm: DEFAULT_BED_MM,
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: () => cloneTemplate('esp32-blink-button'),
  },
  {
    id: 'agent-esp32-bme280-station',
    title: 'ESP32 Multi-Sensor I2C Environmental Node',
    prompt:
      'Extend an ESP32 DevKit Wi-Fi weather station with a 3.3V BME280 barometric sensor sharing the hardware I2C bus (GPIO21/22) alongside an SSD1306 OLED without overloading the 3.3V rail.',
    domain: 'iot',
    requirements: {
      boardPartId: 'esp32-devkit-v1',
      requiredParts: [
        { label: 'BME280 sensor', oneOf: ['bme280-environmental'] },
        { label: 'I2C OLED', oneOf: ['ssd1306-oled-i2c'] },
        { label: 'DHT22 sensor', oneOf: ['dht22'] },
      ],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'Wire I2C init', pattern: 'Wire\\.begin' },
      ],
      requiredLibraries: ['BME280'],
      maxBedSizeMm: DEFAULT_BED_MM,
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: withBme280OnEsp32,
  },
  {
    id: 'agent-pico-bme280-logger',
    title: 'Pico I2C BME280 Logger',
    prompt:
      'Create a Raspberry Pi Pico logger combining a 3.3V BME280 on hardware I2C GP4/GP5 with a resistor-protected status LED, push button, and piezo buzzer.',
    domain: 'iot',
    requirements: {
      boardPartId: 'raspberry-pi-pico',
      requiredParts: [
        { label: 'BME280 sensor', oneOf: ['bme280-environmental'] },
        { label: 'LED', oneOf: ['led-5mm'] },
        { label: 'Series resistor', oneOf: ['resistor-220', 'resistor-1k'] },
        { label: 'Push button', oneOf: ['push-button'] },
      ],
      firmwarePatterns: [
        { label: 'setup()', pattern: 'void\\s+setup\\s*\\(' },
        { label: 'loop()', pattern: 'void\\s+loop\\s*\\(' },
        { label: 'Wire I2C init', pattern: 'Wire\\.begin' },
      ],
      maxBedSizeMm: DEFAULT_BED_MM,
      requireZeroErrors: true,
      requireZeroWarnings: true,
    },
    referenceBuild: withBme280OnPico,
  },
];
