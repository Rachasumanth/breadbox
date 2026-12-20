import type { Part, ProjectDoc } from '../types';

export interface LibraryEntry {
  id: string;
  name: string;
  headers: string[];
  description: string;
  platforms: Array<'avr' | 'esp32' | 'rp2040' | 'python'>;
  builtin?: boolean;
  installHint: string;
  keywords: string[];
}

export const LIBRARY_REGISTRY: LibraryEntry[] = [
  { id: 'Servo', name: 'Servo', headers: ['Servo.h'], description: 'Standard Arduino hobby servo library (PWM pulse control).', platforms: ['avr', 'esp32', 'rp2040'], builtin: true, installHint: 'Bundled with arduino:avr core', keywords: ['servo', 'sg90', 'mg996r', 'motor', 'pwm'] },
  { id: 'ESP32Servo', name: 'ESP32Servo', headers: ['ESP32Servo.h'], description: 'LEDC-backed servo control for ESP32 boards.', platforms: ['esp32'], installHint: 'arduino-cli lib install ESP32Servo', keywords: ['servo', 'esp32'] },
  { id: 'NewPing', name: 'NewPing', headers: ['NewPing.h'], description: 'HC-SR04 / ultrasonic distance sensor driver with timeout handling.', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install NewPing', keywords: ['hc-sr04', 'ultrasonic', 'distance', 'sonar'] },
  { id: 'DHT sensor library', name: 'DHT sensor library', headers: ['DHT.h'], description: 'Adafruit DHT11/DHT22 temperature + humidity sensor library.', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install "DHT sensor library"', keywords: ['dht11', 'dht22', 'temperature', 'humidity'] },
  { id: 'Adafruit_SSD1306', name: 'Adafruit SSD1306', headers: ['Adafruit_SSD1306.h'], description: 'Monochrome OLED display driver (I2C / SPI).', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install "Adafruit SSD1306"', keywords: ['oled', 'ssd1306', 'display', 'i2c'] },
  { id: 'Adafruit_GFX', name: 'Adafruit GFX Library', headers: ['Adafruit_GFX.h'], description: 'Core graphics primitives for Adafruit displays.', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install "Adafruit GFX Library"', keywords: ['display', 'gfx', 'oled', 'tft'] },
  { id: 'LiquidCrystal_I2C', name: 'LiquidCrystal I2C', headers: ['LiquidCrystal_I2C.h'], description: '16x2 / 20x4 character LCD over PCF8574 I2C backpack.', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install "LiquidCrystal I2C"', keywords: ['lcd', '1602', '2004', 'i2c'] },
  { id: 'AccelStepper', name: 'AccelStepper', headers: ['AccelStepper.h'], description: 'Acceleration-aware stepper motor control.', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install AccelStepper', keywords: ['stepper', 'a4988', 'uln2003', '28byj', 'nema17'] },
  { id: 'FastLED', name: 'FastLED', headers: ['FastLED.h'], description: 'High-performance addressable RGB LED (WS2812B) library.', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install FastLED', keywords: ['ws2812', 'neopixel', 'rgb', 'led', 'strip'] },
  { id: 'Adafruit NeoPixel', name: 'Adafruit NeoPixel', headers: ['Adafruit_NeoPixel.h'], description: 'Adafruit WS2812B / NeoPixel driver.', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install "Adafruit NeoPixel"', keywords: ['ws2812', 'neopixel', 'rgb'] },
  { id: 'ArduinoJson', name: 'ArduinoJson', headers: ['ArduinoJson.h'], description: 'Zero-allocation JSON serialization for telemetry and config.', platforms: ['avr', 'esp32', 'rp2040'], installHint: 'arduino-cli lib install ArduinoJson', keywords: ['json', 'serial', 'telemetry', 'api'] },
  { id: 'PubSubClient', name: 'PubSubClient', headers: ['PubSubClient.h'], description: 'MQTT client for ESP32/ESP8266 and Ethernet boards.', platforms: ['esp32', 'rp2040'], installHint: 'arduino-cli lib install PubSubClient', keywords: ['mqtt', 'iot', 'wifi', 'cloud'] },
  { id: 'Wire', name: 'Wire', headers: ['Wire.h'], description: 'I2C bus library (bundled with Arduino cores).', platforms: ['avr', 'esp32', 'rp2040'], builtin: true, installHint: 'Bundled with Arduino cores', keywords: ['i2c', 'sda', 'scl', 'sensor'] },
  { id: 'SPI', name: 'SPI', headers: ['SPI.h'], description: 'SPI bus library (bundled with Arduino cores).', platforms: ['avr', 'esp32', 'rp2040'], builtin: true, installHint: 'Bundled with Arduino cores', keywords: ['spi', 'mosi', 'miso', 'sck'] },
  { id: 'EEPROM', name: 'EEPROM', headers: ['EEPROM.h'], description: 'On-chip non-volatile storage (AVR).', platforms: ['avr'], builtin: true, installHint: 'Bundled with arduino:avr core', keywords: ['eeprom', 'storage'] },
  { id: 'micropython-servo', name: 'MicroPython Servo', headers: ['servo.py'], description: 'Machine.PWM servo helper for MicroPython boards.', platforms: ['python'], builtin: true, installHint: 'Copy servo.py to /lib', keywords: ['servo', 'micropython', 'pwm'] },
  { id: 'micropython-ssd1306', name: 'MicroPython SSD1306', headers: ['ssd1306.py'], description: 'MicroPython I2C OLED driver.', platforms: ['python'], builtin: true, installHint: 'Copy ssd1306.py to /lib', keywords: ['oled', 'ssd1306', 'micropython'] },
];

export function searchLibraries(query: string): LibraryEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return LIBRARY_REGISTRY;
  return LIBRARY_REGISTRY.filter((l) => `${l.id} ${l.name} ${l.description} ${l.keywords.join(' ')}`.toLowerCase().includes(q));
}

/** Recommend libraries based on the components placed in DESIGN. */
export function recommendedLibraries(doc: ProjectDoc, catalog: Part[]): LibraryEntry[] {
  const kinds = new Set<string>();
  for (const comp of Object.values(doc.components)) {
    const part = catalog.find((p) => p.id === comp.partId);
    if (!part) continue;
    kinds.add(part.id);
    if (part.behavioral?.kind) kinds.add(part.behavioral.kind);
    if (part.category) kinds.add(part.category);
  }
  const out: LibraryEntry[] = [];
  const add = (id: string) => {
    const lib = LIBRARY_REGISTRY.find((l) => l.id === id);
    if (lib && !out.includes(lib)) out.push(lib);
  };
  if (kinds.has('sg90-servo') || kinds.has('mg996r-servo') || kinds.has('servo') || kinds.has('pca9685-servo-driver')) add('Servo');
  if (kinds.has('hc-sr04') || kinds.has('ultrasonic')) add('NewPing');
  if (kinds.has('dht11') || kinds.has('dht22')) add('DHT sensor library');
  if (kinds.has('ssd1306-oled-i2c') || kinds.has('oled_ssd1306')) {
    add('Adafruit_GFX');
    add('Adafruit_SSD1306');
  }
  if (kinds.has('lcd-16x2-i2c') || kinds.has('lcd-20x4-i2c') || kinds.has('lcd_16x2_i2c')) add('LiquidCrystal_I2C');
  if (kinds.has('ws2812b-led-strip') || kinds.has('rgb-led-module') || kinds.has('ws2812b')) add('FastLED');
  if (kinds.has('28byj-48-stepper') || kinds.has('nema17-stepper') || kinds.has('stepper')) add('AccelStepper');
  if (kinds.has('dht22') || kinds.has('mpu6050-imu') || kinds.has('bme280-environmental') || kinds.has('bmp280-barometer')) add('Wire');
  return out;
}

export function installedLibraries(doc: ProjectDoc): string[] {
  const libs = new Set<string>(doc.firmware.libraries ?? []);
  for (const path of Object.keys(doc.firmware.files ?? {})) {
    const m = path.match(/\/lib\/([^/]+)\/library\.json$/);
    if (!m) continue;
    try {
      libs.add(decodeURIComponent(m[1]));
    } catch {
      libs.add(m[1]);
    }
  }
  return [...libs].sort();
}
