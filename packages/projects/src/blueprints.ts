import { validateProjectDoc, type PartLookup, type ProjectDoc, type ValidationIssue } from '@breadbox/schema';
import { catalog as defaultCatalog } from '@breadbox/catalog';
import { buildProject, type TemplateSpec } from './build.js';
import { TEMPLATE_SPECS } from './index.js';

export type BlueprintCategory =
  | 'robotics'
  | 'iot'
  | 'environment'
  | 'automation'
  | 'lighting'
  | 'test-bench';

export type BlueprintDifficulty = 'beginner' | 'intermediate' | 'advanced';

export interface BlueprintBuildOptions {
  id?: string;
  name?: string;
  now?: string;
}

export interface ProjectBlueprint {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly description: string;
  readonly category: BlueprintCategory;
  readonly difficulty: BlueprintDifficulty;
  readonly estimatedHours: number;
  readonly boardPartId: string;
  readonly skills: readonly string[];
  readonly tags: readonly string[];
  /** Existing template ID reused directly when this blueprint wraps a built-in template. */
  readonly sourceTemplateId?: string;
  /** Honest engineering notes on stand-ins, power rails, or sim scope. */
  readonly honestNotes: readonly string[];
  /** Computed live from the underlying spec & catalog INR offers. */
  readonly estimatedBomCostInr: number;
  /** Computed live from the underlying spec & catalog massGrams. */
  readonly estimatedMassGrams: number;
  /** Unique catalog part IDs referenced by this blueprint. */
  readonly requiredPartIds: readonly string[];
  build(opts?: BlueprintBuildOptions): ProjectDoc;
  validate(cat?: PartLookup): { ok: boolean; issues: ValidationIssue[] };
}

export interface BlueprintFilter {
  category?: BlueprintCategory;
  difficulty?: BlueprintDifficulty;
  boardPartId?: string;
  maxCostInr?: number;
  skill?: string;
  query?: string;
}

interface BlueprintDefinition {
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: BlueprintCategory;
  difficulty: BlueprintDifficulty;
  estimatedHours: number;
  skills: readonly string[];
  tags: readonly string[];
  honestNotes?: readonly string[];
  sourceTemplateId?: string;
  customSpec?: TemplateSpec;
}

const SMART_GREENHOUSE_SKETCH = `// Breadbox blueprint: Smart Greenhouse Controller (Arduino Uno)
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>

const uint8_t SOIL_PIN = A0;
const uint8_t LDR_PIN = A1;
const uint8_t DHT_PIN = 2;
const uint8_t BTN_PIN = 3;
const uint8_t RELAY_PIN = 7;
const uint8_t DRY_THRESHOLD = 60; // normalized 0..100%

DHT dht(DHT_PIN, DHT22);
LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, LOW);
  pinMode(BTN_PIN, INPUT_PULLUP);
  dht.begin();
  lcd.init();
  lcd.backlight();
  Serial.begin(9600);
  Serial.println("Smart greenhouse ready");
}

void loop() {
  int soilPct = map(analogRead(SOIL_PIN), 1023, 0, 0, 100);
  int lightRaw = analogRead(LDR_PIN);
  float tempC = dht.readTemperature();
  float humPct = dht.readHumidity();
  bool manual = digitalRead(BTN_PIN) == LOW;
  bool pumpOn = manual || soilPct < DRY_THRESHOLD;

  digitalWrite(RELAY_PIN, pumpOn ? HIGH : LOW);
  lcd.setCursor(0, 0);
  lcd.print("S:"); lcd.print(soilPct); lcd.print("% T:");
  if (!isnan(tempC)) lcd.print(tempC, 0); else lcd.print("--");
  lcd.print("C   ");
  lcd.setCursor(0, 1);
  lcd.print("H:");
  if (!isnan(humPct)) lcd.print(humPct, 0); else lcd.print("--");
  lcd.print("% L:"); lcd.print(lightRaw);
  lcd.print(pumpOn ? " ON " : " OFF");
  delay(500);
}
`;

const LED_STATUS_TOTEM_SKETCH = `// Breadbox blueprint: ESP32 LED Status Totem (WS2812B via 4-ch level shifter)
#include <Arduino.h>

const uint8_t STRIP_PIN = 18; // Routed through BSS138 level shifter LV1 -> HV1 (5V)
const uint8_t BUTTON_PIN = 16;
const uint8_t BUZZER_PIN = 19;

uint8_t mode = 0;
bool lastPressed = false;

void setup() {
  pinMode(STRIP_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(BUZZER_PIN, OUTPUT);
  Serial.begin(115200);
  Serial.println("LED status totem ready (add FastLED/Adafruit_NeoPixel for WS2812B timing)");
}

void loop() {
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed && !lastPressed) {
    mode = (mode + 1) % 3;
    tone(BUZZER_PIN, 880 + mode * 220, 60);
    Serial.print("Mode -> ");
    Serial.println(mode);
  }
  lastPressed = pressed;
  delay(30);
}
`;

const DRONE_PROPULSION_BENCH_SKETCH = `// Breadbox blueprint: Drone Propulsion Test Bench (Arduino Uno)
// Note: SG90 servo output acts as a 50 Hz ESC-PWM stand-in in the catalog.
#include <Wire.h>
#include <Servo.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

const uint8_t THROTTLE_PIN = A0;
const uint8_t CURRENT_PIN = A1;
const uint8_t KILL_BTN_PIN = 2;
const uint8_t ESC_PWM_PIN = 3;
const uint8_t BUZZER_PIN = 8;

Servo escStandIn;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
bool armed = true;

void setup() {
  pinMode(KILL_BTN_PIN, INPUT_PULLUP);
  pinMode(BUZZER_PIN, OUTPUT);
  escStandIn.attach(ESC_PWM_PIN);
  escStandIn.writeMicroseconds(1000);
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  Serial.begin(9600);
  Serial.println("Propulsion bench ready");
}

void loop() {
  if (digitalRead(KILL_BTN_PIN) == LOW) {
    armed = false;
    escStandIn.writeMicroseconds(1000);
    tone(BUZZER_PIN, 1200, 100);
  }
  int throttleRaw = analogRead(THROTTLE_PIN);
  int currentRaw = analogRead(CURRENT_PIN);
  int pulseUs = armed ? map(throttleRaw, 0, 1023, 1000, 2000) : 1000;
  escStandIn.writeMicroseconds(pulseUs);
  float amps = ((currentRaw * 5.0 / 1023.0) - 2.5) / 0.1;

  display.clearDisplay();
  display.setCursor(0, 0);
  display.print(armed ? "ARMED " : "SAFE  ");
  display.print(pulseUs); display.println("us");
  display.print("I: "); display.print(amps, 2); display.println(" A");
  display.display();
  delay(100);
}
`;

const SMART_GREENHOUSE_SPEC: TemplateSpec = {
  id: 'smart-greenhouse',
  name: 'Smart Greenhouse Controller',
  description: 'Closed-loop soil moisture + DHT22 + LDR monitor with relay-switched pump, 16×2 I2C LCD and manual override.',
  boardPartId: 'arduino-uno-r3',
  components: [
    { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
    { id: 'soil', partId: 'soil-moisture-sensor', label: 'Soil Sensor', position: [-55, -45, 0] },
    { id: 'dht', partId: 'dht22', label: 'DHT22 Env Sensor', position: [-55, -10, 0] },
    { id: 'ldr', partId: 'ldr-module', label: 'Light Sensor', position: [-55, 25, 0] },
    { id: 'relay', partId: 'relay-module-5v', label: 'Pump Relay', position: [55, -40, 0] },
    { id: 'pump', partId: 'pump-5v-mini', label: 'Irrigation Pump', position: [65, 20, 0] },
    { id: 'lcd', partId: 'lcd-16x2-i2c', label: 'Status LCD', position: [0, -90, 0] },
    { id: 'button', partId: 'push-button', label: 'Manual Override', position: [-15, 55, 0] },
    { id: 'pump-psu', partId: 'usb-power-5v', label: 'Pump 5V Supply', position: [65, 70, 0] },
  ],
  nets: [
    { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'soil.VCC', 'dht.VCC', 'ldr.VCC', 'relay.VCC', 'lcd.VCC'] },
    {
      id: 'gnd',
      kind: 'ground',
      pins: ['uno.GND1', 'uno.GND2', 'soil.GND', 'dht.GND', 'ldr.GND', 'relay.GND', 'lcd.GND', 'button.B', 'pump-psu.MINUS', 'pump.MINUS'],
    },
    { id: 'soil-ao', kind: 'signal', pins: ['soil.AO', 'uno.A0'] },
    { id: 'ldr-ao', kind: 'signal', pins: ['ldr.AO', 'uno.A1'] },
    { id: 'dht-data', kind: 'signal', pins: ['dht.DATA', 'uno.D2'] },
    { id: 'button-sig', kind: 'signal', pins: ['button.A', 'uno.D3'] },
    { id: 'relay-in', kind: 'signal', pins: ['relay.IN', 'uno.D7'] },
    { id: 'i2c-sda', kind: 'signal', pins: ['lcd.SDA', 'uno.A4'] },
    { id: 'i2c-scl', kind: 'signal', pins: ['lcd.SCL', 'uno.A5'] },
    { id: 'pump-power', kind: 'power', pins: ['pump-psu.PLUS', 'relay.COM'] },
    { id: 'pump-switched', kind: 'signal', pins: ['relay.NO', 'pump.PLUS'] },
  ],
  firmware: {
    entry: 'smart_greenhouse.ino',
    files: { 'smart_greenhouse.ino': SMART_GREENHOUSE_SKETCH },
    libraries: ['DHT sensor library', 'LiquidCrystal I2C'],
  },
};

const LED_STATUS_TOTEM_SPEC: TemplateSpec = {
  id: 'led-status-totem',
  name: 'LED Status Totem',
  description: 'ESP32 DevKit V1 driving an 8-LED WS2812B strip via a 4-channel 3.3 V↔5 V level shifter, mode button, and piezo chime.',
  boardPartId: 'esp32-devkit-v1',
  components: [
    { id: 'esp32', partId: 'esp32-devkit-v1', label: 'ESP32 DevKit', position: [0, 0, 0] },
    { id: 'shifter', partId: 'level-shifter-4ch', label: 'Logic Shifter', position: [55, -20, 0] },
    { id: 'strip', partId: 'ws2812b-led-strip', label: 'WS2812B Strip', position: [120, -20, 0] },
    { id: 'psu', partId: 'usb-power-5v', label: '5V Strip Supply', position: [80, 50, 0] },
    { id: 'button', partId: 'push-button', label: 'Mode Button', position: [-55, -20, 0] },
    { id: 'buzzer', partId: 'piezo-buzzer', label: 'Alert Chime', position: [-55, 25, 0] },
  ],
  nets: [
    { id: 'rail-3v3', kind: 'power', pins: ['esp32.3V3', 'shifter.LV'] },
    { id: 'rail-5v', kind: 'power', pins: ['psu.PLUS', 'shifter.HV', 'strip.5V'] },
    { id: 'gnd', kind: 'ground', pins: ['esp32.GND1', 'esp32.GND2', 'psu.MINUS', 'shifter.GND', 'strip.GND', 'button.B', 'buzzer.MINUS'] },
    { id: 'strip-data-lv', kind: 'signal', pins: ['esp32.GPIO18', 'shifter.LV1'] },
    { id: 'strip-data-hv', kind: 'signal', pins: ['shifter.HV1', 'strip.DIN'] },
    { id: 'button-sig', kind: 'signal', pins: ['esp32.GPIO16', 'button.A'] },
    { id: 'buzzer-sig', kind: 'signal', pins: ['esp32.GPIO19', 'buzzer.PLUS'] },
  ],
  firmware: {
    entry: 'led_status_totem.ino',
    files: { 'led_status_totem.ino': LED_STATUS_TOTEM_SKETCH },
    libraries: ['Adafruit NeoPixel'],
  },
};

const DRONE_PROPULSION_BENCH_SPEC: TemplateSpec = {
  id: 'drone-propulsion-bench',
  name: 'Drone Propulsion Test Bench',
  description: 'Static thrust/current instrumentation bench: ACS712 current sensor, MPU6050 vibration IMU, potentiometer throttle, OLED readout, emergency kill button, and ESC-PWM stand-in.',
  boardPartId: 'arduino-uno-r3',
  components: [
    { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
    { id: 'throttle', partId: 'potentiometer-10k', label: 'Throttle Knob', position: [-60, -35, 0] },
    { id: 'current', partId: 'acs712-current', label: 'ACS712 20A Sensor', position: [-60, 20, 0] },
    { id: 'imu', partId: 'mpu6050-imu', label: 'MPU6050 Vibration IMU', position: [0, -70, 0] },
    { id: 'oled', partId: 'ssd1306-oled-i2c', label: 'Telemetry OLED', position: [55, -55, 0] },
    { id: 'esc-servo', partId: 'sg90-servo', label: 'ESC PWM Stand-In', position: [65, 10, 0] },
    { id: 'kill-btn', partId: 'push-button', label: 'Kill Switch', position: [-15, 65, 0] },
    { id: 'buzzer', partId: 'piezo-buzzer', label: 'Safety Buzzer', position: [35, 65, 0] },
    { id: 'cap', partId: 'capacitor-470uf', label: 'Bulk Decoupling Cap', position: [65, 45, 0] },
  ],
  nets: [
    { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'throttle.VCC', 'current.VCC', 'imu.VCC', 'oled.VCC', 'esc-servo.VCC', 'cap.PLUS'] },
    {
      id: 'gnd',
      kind: 'ground',
      pins: ['uno.GND1', 'uno.GND2', 'throttle.GND', 'current.GND', 'imu.GND', 'oled.GND', 'esc-servo.GND', 'kill-btn.B', 'buzzer.MINUS', 'cap.MINUS'],
    },
    { id: 'throttle-sig', kind: 'signal', pins: ['throttle.OUT', 'uno.A0'] },
    { id: 'current-sig', kind: 'signal', pins: ['current.OUT', 'uno.A1'] },
    { id: 'i2c-sda', kind: 'signal', pins: ['uno.A4', 'imu.SDA', 'oled.SDA'] },
    { id: 'i2c-scl', kind: 'signal', pins: ['uno.A5', 'imu.SCL', 'oled.SCL'] },
    { id: 'esc-pwm', kind: 'signal', pins: ['uno.D3', 'esc-servo.SIG'] },
    { id: 'kill-sig', kind: 'signal', pins: ['uno.D2', 'kill-btn.A'] },
    { id: 'buzzer-sig', kind: 'signal', pins: ['uno.D8', 'buzzer.PLUS'] },
  ],
  firmware: {
    entry: 'drone_propulsion_bench.ino',
    files: { 'drone_propulsion_bench.ino': DRONE_PROPULSION_BENCH_SKETCH },
    libraries: ['Servo', 'Adafruit GFX Library', 'Adafruit SSD1306'],
  },
};

const BLUEPRINT_DEFINITIONS: readonly BlueprintDefinition[] = [
  {
    id: 'autonomous-rover',
    name: 'Autonomous Obstacle Rover',
    tagline: 'Panning ultrasonic rover with L298N dual-motor drive.',
    description: 'Reuses the verified obstacle-rover template: HC-SR04 mounted on an SG90 scan servo, dual TT gear motors driven by L298N, 2S 18650 power pack, and 470 µF bulk capacitor.',
    category: 'robotics',
    difficulty: 'intermediate',
    estimatedHours: 3,
    skills: ['pwm', 'ultrasonic', 'servo', 'motor-control', 'power-budgeting'],
    tags: ['rover', 'robotics', 'autonomous', 'uno'],
    sourceTemplateId: 'obstacle-rover',
    honestNotes: ['Servo library claims Timer1 on Uno, so ENB uses D11 (Timer2) rather than D9/D10.'],
  },
  {
    id: 'desktop-line-follower',
    name: 'Desktop Line-Follower',
    tagline: 'Compact two-sensor PID-ready line tracking robot.',
    description: 'Reuses the verified line-follower template: dual IR line sensors, L298N driver, TT gear motors, caster wheel, and 2S 18650 pack.',
    category: 'robotics',
    difficulty: 'beginner',
    estimatedHours: 2,
    skills: ['digital-input', 'pwm', 'motor-control'],
    tags: ['line-follower', 'robotics', 'starter', 'uno'],
    sourceTemplateId: 'line-follower',
  },
  {
    id: 'smart-greenhouse',
    name: 'Smart Greenhouse Controller',
    tagline: 'Soil, climate, and light monitoring with automated pump relay.',
    description: 'Combines soil moisture sensing, DHT22 temperature/humidity, LDR ambient light, a relay-switched 5 V water pump on an isolated USB supply, 16×2 I2C LCD, and a manual override button.',
    category: 'environment',
    difficulty: 'intermediate',
    estimatedHours: 4,
    skills: ['analog-sensing', 'i2c', 'relay-switching', 'power-isolation'],
    tags: ['greenhouse', 'automation', 'agriculture', 'uno'],
    customSpec: SMART_GREENHOUSE_SPEC,
    honestNotes: ['Pump runs from a separate 5 V supply via relay COM/NO so inductive load stays off the Uno regulator.'],
  },
  {
    id: 'weather-station',
    name: 'Bench Weather Station',
    tagline: 'DHT22 temperature/humidity station with I2C OLED and alerts.',
    description: 'Reuses the verified weather-station template with DHT22, SSD1306 I2C OLED, piezo buzzer, and status LED with current-limiting resistor.',
    category: 'environment',
    difficulty: 'beginner',
    estimatedHours: 1.5,
    skills: ['i2c', 'sensors', 'display', 'led-resistor'],
    tags: ['weather', 'oled', 'dht22', 'uno'],
    sourceTemplateId: 'weather-station',
  },
  {
    id: 'esp32-weather-station',
    name: 'ESP32 Wi-Fi Weather Node',
    tagline: '3.3 V Wi-Fi environmental telemetry node with OLED.',
    description: 'Reuses the verified esp32-weather-station template: ESP32 DevKit V1 powering DHT22 and SSD1306 OLED on the 3.3 V rail with piezo alert.',
    category: 'iot',
    difficulty: 'intermediate',
    estimatedHours: 2.5,
    skills: ['wifi', 'i2c', '3v3-logic', 'telemetry'],
    tags: ['weather', 'iot', 'esp32', 'wifi'],
    sourceTemplateId: 'esp32-weather-station',
    honestNotes: ['Wi-Fi radio stack is not emulated in ESP32 QEMU; test telemetry firmware on physical hardware.'],
  },
  {
    id: 'smart-bin',
    name: 'Touchless Smart Bin',
    tagline: 'Ultrasonic lid opener with servo, chime, and OLED status.',
    description: 'Reuses the verified smart-dustbin template: HC-SR04 proximity trigger opens an SG90 servo lid with buzzer feedback and SSD1306 OLED readout.',
    category: 'automation',
    difficulty: 'beginner',
    estimatedHours: 2,
    skills: ['ultrasonic', 'servo', 'i2c', 'state-machine'],
    tags: ['smart-bin', 'automation', 'home', 'uno'],
    sourceTemplateId: 'smart-dustbin',
  },
  {
    id: 'led-status-totem',
    name: 'LED Status Totem',
    tagline: 'ESP32-driven WS2812B signal tower with proper 5 V level shifting.',
    description: 'ESP32 DevKit V1 talks to a 5 V WS2812B strip through a BSS138 4-channel bidirectional logic shifter, powered by a dedicated 5 V rail with mode button and piezo chime.',
    category: 'lighting',
    difficulty: 'intermediate',
    estimatedHours: 2.5,
    skills: ['level-shifting', '3v3-logic', 'addressable-leds', 'power-budgeting'],
    tags: ['led', 'ws2812b', 'esp32', 'totem'],
    customSpec: LED_STATUS_TOTEM_SPEC,
    honestNotes: [
      'Uses a dedicated 5 V supply for the WS2812B strip and a 3.3 V↔5 V level shifter for DIN.',
      'Sketch provides mode-button & buzzer scaffold; install Adafruit NeoPixel or FastLED for exact WS2812B timing on hardware.',
    ],
  },
  {
    id: 'drone-propulsion-bench',
    name: 'Drone Propulsion Test Bench',
    tagline: 'Static current, vibration, and ESC-PWM instrumentation rig.',
    description: 'Instrumentation starter combining ACS712 20 A Hall current sensing, MPU6050 vibration IMU, potentiometer throttle input, SSD1306 OLED telemetry, emergency kill switch, and 470 µF decoupling.',
    category: 'test-bench',
    difficulty: 'advanced',
    estimatedHours: 5,
    skills: ['current-sensing', 'imu', 'i2c', 'pwm', 'safety-interlock'],
    tags: ['drone', 'propulsion', 'test-bench', 'uno', 'instrumentation'],
    customSpec: DRONE_PROPULSION_BENCH_SPEC,
    honestNotes: [
      'No BLDC ESC or propeller exists in the catalog; the SG90 servo acts as a 50 Hz (1000–2000 µs) ESC-PWM signal stand-in.',
      'Always use an external fused high-current supply and prop guard on physical builds; never power motors from Uno 5 V.',
    ],
  },
];

function resolveSpec(def: BlueprintDefinition): TemplateSpec {
  if (def.customSpec) return def.customSpec;
  if (def.sourceTemplateId) {
    const found = TEMPLATE_SPECS.find((t) => t.id === def.sourceTemplateId);
    if (!found) {
      throw new Error(`Blueprint "${def.id}" references missing template "${def.sourceTemplateId}".`);
    }
    return found;
  }
  throw new Error(`Blueprint "${def.id}" must specify either sourceTemplateId or customSpec.`);
}

function computeBomStats(spec: TemplateSpec, cat: PartLookup = defaultCatalog): {
  estimatedBomCostInr: number;
  estimatedMassGrams: number;
  requiredPartIds: string[];
} {
  let cost = 0;
  let mass = 0;
  const unique = new Set<string>();

  for (const c of spec.components) {
    unique.add(c.partId);
    const part = cat.get(c.partId);
    if (!part) continue;
    let lowestInr: number | null = null;
    for (const offer of part.sourcing.offers) {
      if (offer.currency === 'INR' && Number.isFinite(offer.priceMinor) && offer.priceMinor >= 0) {
        const major = offer.priceMinor / 100;
        if (lowestInr === null || major < lowestInr) lowestInr = major;
      }
    }
    if (lowestInr !== null) cost += lowestInr;
    if (typeof part.mechanical.massGrams === 'number' && Number.isFinite(part.mechanical.massGrams) && part.mechanical.massGrams >= 0) {
      mass += part.mechanical.massGrams;
    }
  }

  return {
    estimatedBomCostInr: Math.round(cost * 100) / 100,
    estimatedMassGrams: Math.round(mass * 100) / 100,
    requiredPartIds: [...unique].sort(),
  };
}

function makeBlueprintObject(def: BlueprintDefinition): ProjectBlueprint {
  const build = (opts: BlueprintBuildOptions = {}): ProjectDoc => {
    const spec = resolveSpec(def);
    const doc = buildProject(spec, { id: opts.id ?? `bp-${def.id}`, now: opts.now });
    if (opts.name) {
      doc.meta.name = opts.name;
    } else if (!def.sourceTemplateId) {
      doc.meta.name = def.name;
    }
    return doc;
  };

  return {
    id: def.id,
    name: def.name,
    tagline: def.tagline,
    description: def.description,
    category: def.category,
    difficulty: def.difficulty,
    estimatedHours: def.estimatedHours,
    get boardPartId(): string {
      return resolveSpec(def).boardPartId;
    },
    skills: def.skills,
    tags: def.tags,
    ...(def.sourceTemplateId ? { sourceTemplateId: def.sourceTemplateId } : {}),
    honestNotes: def.honestNotes ?? [],
    get estimatedBomCostInr(): number {
      return computeBomStats(resolveSpec(def)).estimatedBomCostInr;
    },
    get estimatedMassGrams(): number {
      return computeBomStats(resolveSpec(def)).estimatedMassGrams;
    },
    get requiredPartIds(): readonly string[] {
      return computeBomStats(resolveSpec(def)).requiredPartIds;
    },
    build,
    validate(cat: PartLookup = defaultCatalog) {
      const doc = build();
      return validateProjectDoc(doc, (partId) => cat.get(partId));
    },
  };
}

export const PROJECT_BLUEPRINTS: readonly ProjectBlueprint[] = BLUEPRINT_DEFINITIONS.map(makeBlueprintObject);

export function listBlueprints(filter: BlueprintFilter = {}): ProjectBlueprint[] {
  const q = filter.query?.trim().toLowerCase();
  const skill = filter.skill?.trim().toLowerCase();

  return PROJECT_BLUEPRINTS.filter((bp) => {
    if (filter.category && bp.category !== filter.category) return false;
    if (filter.difficulty && bp.difficulty !== filter.difficulty) return false;
    if (filter.boardPartId && bp.boardPartId !== filter.boardPartId) return false;
    if (filter.maxCostInr !== undefined && bp.estimatedBomCostInr > filter.maxCostInr) return false;
    if (skill && !bp.skills.some((s) => s.toLowerCase() === skill)) return false;
    if (q) {
      const haystack = [bp.id, bp.name, bp.tagline, bp.description, ...bp.skills, ...bp.tags].join(' ').toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function getBlueprint(id: string): ProjectBlueprint | undefined {
  return PROJECT_BLUEPRINTS.find((bp) => bp.id === id || `bp-${bp.id}` === id);
}

export function buildBlueprintProject(id: string, opts: BlueprintBuildOptions = {}): ProjectDoc {
  const bp = getBlueprint(id);
  if (!bp) {
    throw new Error(`Unknown blueprint "${id}".`);
  }
  return bp.build(opts);
}

export function validateAllBlueprints(cat: PartLookup = defaultCatalog): {
  ok: boolean;
  results: Array<{ id: string; ok: boolean; issues: ValidationIssue[] }>;
} {
  const results = PROJECT_BLUEPRINTS.map((bp) => {
    const res = bp.validate(cat);
    return { id: bp.id, ok: res.ok, issues: res.issues };
  });
  return { ok: results.every((r) => r.ok), results };
}
