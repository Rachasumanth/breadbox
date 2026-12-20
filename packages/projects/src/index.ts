import { buildProject, type TemplateSpec } from './build.js';
import {
  LINE_FOLLOWER_SKETCH,
  OBSTACLE_ROVER_SKETCH,
  WEATHER_STATION_SKETCH,
  PLANT_WATERER_SKETCH,
  ESP32_WEATHER_STATION_SKETCH,
  PICO_BLINK_BUTTON_SKETCH,
  ESP32_BLINK_BUTTON_SKETCH,
} from './firmware.js';
import {
  LIGHT_TRAFFIC_SYSTEM_SPEC,
  ROBOT_DOG_SPEC,
  RL_ROBOT_SPIDER_SPEC,
  SMART_DUSTBIN_SPEC,
} from './premade/index.js';

export * from './build.js';
export * from './firmware.js';
export * from './premade/index.js';
export * from './tradeoffs.js';
export * from './blueprints.js';
export * from './proposalRebase.js';

export const TEMPLATE_SPECS: TemplateSpec[] = [
  LIGHT_TRAFFIC_SYSTEM_SPEC,
  ROBOT_DOG_SPEC,
  RL_ROBOT_SPIDER_SPEC,
  SMART_DUSTBIN_SPEC,
  {
    id: 'line-follower',
    name: 'Line-Following Robot',
    description: 'Two IR sensors, an L298N driver, two TT motors and a 2S 18650 pack.',
    boardPartId: 'arduino-uno-r3',
    components: [
      { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
      { id: 'driver', partId: 'l298n-module', label: 'L298N Driver', position: [0, 80, 0] },
      { id: 'motor-left', partId: 'tt-gear-motor', label: 'Left Motor', position: [-55, 125, 0] },
      { id: 'motor-right', partId: 'tt-gear-motor', label: 'Right Motor', position: [55, 125, 0] },
      { id: 'ir-left', partId: 'ir-line-sensor', label: 'Left IR Sensor', position: [-30, -60, 0] },
      { id: 'ir-right', partId: 'ir-line-sensor', label: 'Right IR Sensor', position: [30, -60, 0] },
      { id: 'battery', partId: 'battery-2s-18650', label: '2S 18650 Pack', position: [0, -110, 0] },
      { id: 'caster', partId: 'caster-wheel', label: 'Caster', position: [-60, 80, 0] },
      { id: 'cap', partId: 'capacitor-470uf', label: 'Bulk Capacitor', position: [45, 0, 25] },
    ],
    nets: [
      { id: 'vin', kind: 'power', pins: ['battery.PLUS', 'driver.12V', 'uno.VIN'] },
      {
        id: 'gnd',
        kind: 'ground',
        pins: ['battery.MINUS', 'uno.GND1', 'uno.GND2', 'driver.GND', 'ir-left.GND', 'ir-right.GND', 'cap.MINUS'],
      },
      { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'ir-left.VCC', 'ir-right.VCC', 'cap.PLUS'] },
      { id: 'm-left-a', kind: 'signal', pins: ['driver.OUT1', 'motor-left.M+'] },
      { id: 'm-left-b', kind: 'signal', pins: ['driver.OUT2', 'motor-left.M-'] },
      { id: 'm-right-a', kind: 'signal', pins: ['driver.OUT3', 'motor-right.M+'] },
      { id: 'm-right-b', kind: 'signal', pins: ['driver.OUT4', 'motor-right.M-'] },
      { id: 'ena', kind: 'signal', pins: ['uno.D5', 'driver.ENA'] },
      { id: 'in1', kind: 'signal', pins: ['uno.D6', 'driver.IN1'] },
      { id: 'in2', kind: 'signal', pins: ['uno.D7', 'driver.IN2'] },
      { id: 'enb', kind: 'signal', pins: ['uno.D9', 'driver.ENB'] },
      { id: 'in3', kind: 'signal', pins: ['uno.D8', 'driver.IN3'] },
      { id: 'in4', kind: 'signal', pins: ['uno.D4', 'driver.IN4'] },
      { id: 'ir-left-out', kind: 'signal', pins: ['ir-left.OUT', 'uno.D2'] },
      { id: 'ir-right-out', kind: 'signal', pins: ['ir-right.OUT', 'uno.D3'] },
    ],
    firmware: { entry: 'line_follower.ino', files: { 'line_follower.ino': LINE_FOLLOWER_SKETCH }, libraries: [] },
  },
  {
    id: 'obstacle-rover',
    name: 'Obstacle-Avoiding Rover',
    description: 'Ultrasonic distance sensor on a panning servo plus a two-motor L298N drivetrain.',
    boardPartId: 'arduino-uno-r3',
    components: [
      { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
      { id: 'driver', partId: 'l298n-module', label: 'L298N Driver', position: [0, 80, 0] },
      { id: 'motor-left', partId: 'tt-gear-motor', label: 'Left Motor', position: [-55, 125, 0] },
      { id: 'motor-right', partId: 'tt-gear-motor', label: 'Right Motor', position: [55, 125, 0] },
      { id: 'ultrasonic', partId: 'hc-sr04', label: 'HC-SR04', position: [0, -70, 0] },
      { id: 'servo', partId: 'sg90-servo', label: 'Scan Servo', position: [55, -45, 0] },
      { id: 'battery', partId: 'battery-2s-18650', label: '2S 18650 Pack', position: [0, -125, 0] },
      { id: 'caster', partId: 'caster-wheel', label: 'Caster', position: [-60, 80, 0] },
      { id: 'cap', partId: 'capacitor-470uf', label: 'Bulk Capacitor', position: [45, 0, 25] },
    ],
    nets: [
      { id: 'vin', kind: 'power', pins: ['battery.PLUS', 'driver.12V', 'uno.VIN'] },
      {
        id: 'gnd',
        kind: 'ground',
        pins: ['battery.MINUS', 'uno.GND1', 'uno.GND2', 'driver.GND', 'ultrasonic.GND', 'servo.GND', 'cap.MINUS'],
      },
      { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'ultrasonic.VCC', 'servo.VCC', 'cap.PLUS'] },
      { id: 'm-left-a', kind: 'signal', pins: ['driver.OUT1', 'motor-left.M+'] },
      { id: 'm-left-b', kind: 'signal', pins: ['driver.OUT2', 'motor-left.M-'] },
      { id: 'm-right-a', kind: 'signal', pins: ['driver.OUT3', 'motor-right.M+'] },
      { id: 'm-right-b', kind: 'signal', pins: ['driver.OUT4', 'motor-right.M-'] },
      { id: 'ena', kind: 'signal', pins: ['uno.D5', 'driver.ENA'] },
      { id: 'in1', kind: 'signal', pins: ['uno.D6', 'driver.IN1'] },
      { id: 'in2', kind: 'signal', pins: ['uno.D7', 'driver.IN2'] },
      { id: 'enb', kind: 'signal', pins: ['uno.D11', 'driver.ENB'] },
      { id: 'in3', kind: 'signal', pins: ['uno.D8', 'driver.IN3'] },
      { id: 'in4', kind: 'signal', pins: ['uno.D4', 'driver.IN4'] },
      { id: 'trig', kind: 'signal', pins: ['uno.D10', 'ultrasonic.TRIG'] },
      { id: 'echo', kind: 'signal', pins: ['uno.D12', 'ultrasonic.ECHO'] },
      { id: 'servo-sig', kind: 'signal', pins: ['uno.D3', 'servo.SIG'] },
    ],
    firmware: { entry: 'obstacle_rover.ino', files: { 'obstacle_rover.ino': OBSTACLE_ROVER_SKETCH }, libraries: ['Servo'] },
  },
  {
    id: 'weather-station',
    name: 'Weather Station',
    description: 'DHT22 temperature/humidity sensor, I2C OLED, buzzer and a status LED.',
    boardPartId: 'arduino-uno-r3',
    components: [
      { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
      { id: 'dht', partId: 'dht22', label: 'DHT22', position: [-50, -40, 0] },
      { id: 'oled', partId: 'ssd1306-oled-i2c', label: 'OLED Display', position: [50, -40, 0] },
      { id: 'buzzer', partId: 'piezo-buzzer', label: 'Buzzer', position: [0, -70, 0] },
      { id: 'led', partId: 'led-5mm', label: 'Status LED', position: [-50, 0, 0] },
      { id: 'resistor', partId: 'resistor-220', label: 'LED Resistor', position: [-50, 15, 0] },
    ],
    nets: [
      { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'dht.VCC', 'oled.VCC'] },
      { id: 'gnd', kind: 'ground', pins: ['uno.GND1', 'uno.GND2', 'dht.GND', 'oled.GND', 'buzzer.MINUS', 'led.K'] },
      { id: 'dht-data', kind: 'signal', pins: ['dht.DATA', 'uno.D2'] },
      { id: 'i2c-sda', kind: 'signal', pins: ['oled.SDA', 'uno.A4'] },
      { id: 'i2c-scl', kind: 'signal', pins: ['oled.SCL', 'uno.A5'] },
      { id: 'buzzer-sig', kind: 'signal', pins: ['buzzer.PLUS', 'uno.D8'] },
      { id: 'led-sig', kind: 'signal', pins: ['uno.D13', 'resistor.1'] },
      { id: 'led-a', kind: 'signal', pins: ['resistor.2', 'led.A'] },
    ],
    firmware: {
      entry: 'weather_station.ino',
      files: { 'weather_station.ino': WEATHER_STATION_SKETCH },
      libraries: ['DHT sensor library', 'Adafruit GFX Library', 'Adafruit SSD1306'],
    },
  },
  {
    id: 'plant-waterer',
    name: 'Smart Plant Waterer',
    description: 'Soil moisture sensor, relay-switched pump, 16×2 I2C LCD and a manual water button.',
    boardPartId: 'arduino-uno-r3',
    components: [
      { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
      { id: 'soil', partId: 'soil-moisture-sensor', label: 'Soil Sensor', position: [-55, -45, 0] },
      { id: 'relay', partId: 'relay-module-5v', label: 'Relay', position: [50, -45, 0] },
      { id: 'pump', partId: 'pump-5v-mini', label: 'Water Pump', position: [55, 15, 0] },
      { id: 'lcd', partId: 'lcd-16x2-i2c', label: 'LCD', position: [0, -95, 0] },
      { id: 'button', partId: 'push-button', label: 'Water Button', position: [-55, 40, 0] },
      { id: 'pump-psu', partId: 'usb-power-5v', label: 'Pump 5V Supply', position: [-65, 15, 0] },
    ],
    nets: [
      { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'soil.VCC', 'relay.VCC', 'lcd.VCC'] },
      {
        id: 'gnd',
        kind: 'ground',
        pins: ['uno.GND1', 'uno.GND2', 'soil.GND', 'relay.GND', 'lcd.GND', 'button.B', 'pump-psu.MINUS', 'pump.MINUS'],
      },
      { id: 'soil-ao', kind: 'signal', pins: ['soil.AO', 'uno.A0'] },
      { id: 'relay-in', kind: 'signal', pins: ['relay.IN', 'uno.D7'] },
      { id: 'i2c-sda', kind: 'signal', pins: ['lcd.SDA', 'uno.A4'] },
      { id: 'i2c-scl', kind: 'signal', pins: ['lcd.SCL', 'uno.A5'] },
      { id: 'button-sig', kind: 'signal', pins: ['button.A', 'uno.D2'] },
      { id: 'pump-power', kind: 'power', pins: ['pump-psu.PLUS', 'relay.COM'] },
      { id: 'pump-switched', kind: 'signal', pins: ['relay.NO', 'pump.PLUS'] },
    ],
    firmware: {
      entry: 'plant_waterer.ino',
      files: { 'plant_waterer.ino': PLANT_WATERER_SKETCH },
      libraries: ['LiquidCrystal I2C'],
    },
  },
  {
    id: 'esp32-weather-station',
    name: 'ESP32 Wi-Fi Weather Station',
    description: 'ESP32 DevKit V1 with a DHT22, I2C OLED and buzzer — 3.3 V logic, Wi-Fi telemetry.',
    boardPartId: 'esp32-devkit-v1',
    components: [
      { id: 'esp32', partId: 'esp32-devkit-v1', label: 'ESP32 DevKit', position: [0, 0, 0] },
      { id: 'dht', partId: 'dht22', label: 'DHT22', position: [-50, -40, 0] },
      { id: 'oled', partId: 'ssd1306-oled-i2c', label: 'OLED Display', position: [50, -40, 0] },
      { id: 'buzzer', partId: 'piezo-buzzer', label: 'Buzzer', position: [0, -80, 0] },
    ],
    nets: [
      { id: 'rail-3v3', kind: 'power', pins: ['esp32.3V3', 'dht.VCC', 'oled.VCC'] },
      { id: 'gnd', kind: 'ground', pins: ['esp32.GND1', 'esp32.GND2', 'dht.GND', 'oled.GND', 'buzzer.MINUS'] },
      { id: 'dht-data', kind: 'signal', pins: ['dht.DATA', 'esp32.GPIO16'] },
      { id: 'i2c-sda', kind: 'signal', pins: ['oled.SDA', 'esp32.GPIO21'] },
      { id: 'i2c-scl', kind: 'signal', pins: ['oled.SCL', 'esp32.GPIO22'] },
      { id: 'buzzer-sig', kind: 'signal', pins: ['buzzer.PLUS', 'esp32.GPIO25'] },
    ],
    firmware: {
      entry: 'esp32_weather_station.ino',
      files: { 'esp32_weather_station.ino': ESP32_WEATHER_STATION_SKETCH },
      libraries: ['WiFi', 'DHT sensor library', 'Adafruit GFX Library', 'Adafruit SSD1306'],
    },
  },
  {
    id: 'pico-blink-button',
    name: 'Pico Blink + Button + Buzzer',
    description: 'Raspberry Pi Pico (RP2040): onboard-style status LED with resistor, active-low push button and buzzer.',
    boardPartId: 'raspberry-pi-pico',
    components: [
      { id: 'pico', partId: 'raspberry-pi-pico', label: 'Raspberry Pi Pico', position: [0, 0, 0] },
      { id: 'led', partId: 'led-5mm', label: 'Status LED', position: [-50, -35, 0] },
      { id: 'resistor', partId: 'resistor-220', label: 'LED Resistor', position: [-50, -20, 0] },
      { id: 'button', partId: 'push-button', label: 'Push Button', position: [50, -35, 0] },
      { id: 'buzzer', partId: 'piezo-buzzer', label: 'Buzzer', position: [50, -10, 0] },
    ],
    nets: [
      { id: 'gnd', kind: 'ground', pins: ['pico.GND1', 'pico.GND2', 'pico.GND3', 'led.K', 'button.B', 'buzzer.MINUS'] },
      { id: 'led-sig', kind: 'signal', pins: ['pico.GP15', 'resistor.1'] },
      { id: 'led-a', kind: 'signal', pins: ['resistor.2', 'led.A'] },
      { id: 'button-sig', kind: 'signal', pins: ['pico.GP14', 'button.A'] },
      { id: 'buzzer-sig', kind: 'signal', pins: ['pico.GP13', 'buzzer.PLUS'] },
    ],
    firmware: {
      entry: 'pico_blink_button.ino',
      files: { 'pico_blink_button.ino': PICO_BLINK_BUTTON_SKETCH },
      libraries: [],
    },
  },
  {
    id: 'esp32-blink-button',
    name: 'ESP32 Blink + Button + Buzzer',
    description: 'ESP32 DevKit V1 (3.3 V logic): status LED with resistor on GPIO18, push button on GPIO16 and buzzer on GPIO19. No Wi-Fi — runs in the ESP32 QEMU runtime.',
    boardPartId: 'esp32-devkit-v1',
    components: [
      { id: 'esp32', partId: 'esp32-devkit-v1', label: 'ESP32 DevKit', position: [0, 0, 0] },
      { id: 'led', partId: 'led-5mm', label: 'Status LED', position: [-50, -35, 0] },
      { id: 'resistor', partId: 'resistor-220', label: 'LED Resistor', position: [-50, -20, 0] },
      { id: 'button', partId: 'push-button', label: 'Push Button', position: [50, -35, 0] },
      { id: 'buzzer', partId: 'piezo-buzzer', label: 'Buzzer', position: [50, -10, 0] },
    ],
    nets: [
      { id: 'gnd', kind: 'ground', pins: ['esp32.GND1', 'esp32.GND2', 'led.K', 'button.B', 'buzzer.MINUS'] },
      { id: 'led-sig', kind: 'signal', pins: ['esp32.GPIO18', 'resistor.1'] },
      { id: 'led-a', kind: 'signal', pins: ['resistor.2', 'led.A'] },
      { id: 'button-sig', kind: 'signal', pins: ['esp32.GPIO16', 'button.A'] },
      { id: 'buzzer-sig', kind: 'signal', pins: ['esp32.GPIO19', 'buzzer.PLUS'] },
    ],
    firmware: {
      entry: 'esp32_blink_button.ino',
      files: { 'esp32_blink_button.ino': ESP32_BLINK_BUTTON_SKETCH },
      libraries: [],
    },
  },
];

export const TEMPLATES = TEMPLATE_SPECS.map((spec) => buildProject(spec));

export function getTemplate(id: string) {
  return TEMPLATES.find((t) => t.id === `tpl-${id}` || t.id === id);
}
