import type { TemplateSpec } from '../build.js';

export const SMART_DUSTBIN_UPGRADED_SKETCH = `// Breadbox premade: Smart Dustbin (HC-SR04 + SG90 lid + status LEDs + chime)
// Zero extra libraries required — runs closed-loop AVR firmware right in browser.
#include <Servo.h>

Servo lidServo;

const uint8_t TRIG_PIN   = 9;
const uint8_t ECHO_PIN   = 10;
const uint8_t SERVO_PIN  = 6;
const uint8_t BUZZER_PIN = 7;
const uint8_t GREEN_LED  = 11;
const uint8_t RED_LED    = 12;

const float OPEN_DISTANCE_CM = 25.0;
const int LID_CLOSED_DEG = 0;
const int LID_OPEN_DEG = 90;
const unsigned long HOLD_OPEN_MS = 2000UL;

bool lidOpen = false;
int currentAngle = LID_CLOSED_DEG;
unsigned long lastDetectMs = 0;
unsigned long lastLogMs = 0;

float readDistanceCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  unsigned long duration = pulseIn(ECHO_PIN, HIGH, 30000UL);
  if (duration == 0) return 400.0;
  return duration * 0.0343 / 2.0;
}

void setIndicators(bool isOpen) {
  digitalWrite(GREEN_LED, isOpen ? HIGH : LOW);
  digitalWrite(RED_LED, isOpen ? LOW : HIGH);
}

void setup() {
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(GREEN_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);

  lidServo.attach(SERVO_PIN);
  lidServo.write(LID_CLOSED_DEG);
  setIndicators(false);

  Serial.begin(9600);
  Serial.println("Smart dustbin ready");
}

void loop() {
  unsigned long now = millis();
  float distance = readDistanceCm();

  if (distance < OPEN_DISTANCE_CM) {
    lastDetectMs = now;
    if (!lidOpen) {
      lidOpen = true;
      currentAngle = LID_OPEN_DEG;
      lidServo.write(currentAngle);
      setIndicators(true);
      tone(BUZZER_PIN, 2000, 100);
      Serial.print("LID OPEN dist=");
      Serial.print(distance, 1);
      Serial.println(" cm");
    }
  } else if (lidOpen && (now - lastDetectMs >= HOLD_OPEN_MS)) {
    // Smoothly step the hinged lid back down to 0 deg.
    if (currentAngle > LID_CLOSED_DEG) {
      currentAngle -= 10;
      if (currentAngle < LID_CLOSED_DEG) currentAngle = LID_CLOSED_DEG;
      lidServo.write(currentAngle);
    }
    if (currentAngle == LID_CLOSED_DEG) {
      lidOpen = false;
      setIndicators(false);
      Serial.println("LID CLOSED");
    }
  }

  if (now - lastLogMs >= 500UL) {
    lastLogMs = now;
    Serial.print("STATE=");
    Serial.print(lidOpen ? "OPEN" : "CLOSED");
    Serial.print(" DIST=");
    Serial.print(distance, 1);
    Serial.print("cm ANGLE=");
    Serial.println(currentAngle);
  }

  delay(60);
}
`;

export const SMART_DUSTBIN_SPEC: TemplateSpec = {
  id: 'smart-dustbin',
  name: 'Smart Dustbin',
  description: 'Ultrasonic hand detection swings the hinged servo lid open with green/red status LEDs and an audible chime.',
  boardPartId: 'arduino-uno-r3',
  components: [
    { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
    { id: 'ultrasonic', partId: 'hc-sr04', label: 'HC-SR04', position: [0, -68, 0] },
    { id: 'servo', partId: 'sg90-servo', label: 'Lid Servo', position: [58, -32, 0] },
    { id: 'buzzer', partId: 'piezo-buzzer', label: 'Buzzer', position: [-52, -32, 0] },
    { id: 'led-green', partId: 'led-5mm-green', label: 'Open LED (Green)', position: [66, 8, 0] },
    { id: 'res-green', partId: 'resistor-220', label: 'Green 220Ω', position: [48, 8, 0] },
    { id: 'led-red', partId: 'led-5mm', label: 'Closed LED (Red)', position: [66, 28, 0] },
    { id: 'res-red', partId: 'resistor-220', label: 'Red 220Ω', position: [48, 28, 0] },
    { id: 'oled', partId: 'ssd1306-oled-i2c', label: 'OLED Status Screen', position: [0, 56, 0] },
    { id: 'battery', partId: 'battery-2s-18650', label: '2S 18650 Pack', position: [0, 102, 0] },
    { id: 'buck', partId: 'lm2596-buck-converter', label: 'LM2596 5V 2A Buck', position: [-56, 56, 0] },
    { id: 'cap', partId: 'capacitor-470uf', label: 'Servo Bulk Cap', position: [56, 76, 0] },
  ],
  nets: [
    { id: 'vin', kind: 'power', pins: ['battery.PLUS', 'uno.VIN', 'buck.IN+'] },
    { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'ultrasonic.VCC', 'oled.VCC'] },
    { id: 'servo-5v', kind: 'power', pins: ['buck.OUT+', 'cap.PLUS', 'servo.VCC'] },
    {
      id: 'gnd',
      kind: 'ground',
      pins: [
        'battery.MINUS',
        'uno.GND1',
        'uno.GND2',
        'buck.IN-',
        'buck.OUT-',
        'cap.MINUS',
        'ultrasonic.GND',
        'servo.GND',
        'buzzer.MINUS',
        'led-green.K',
        'led-red.K',
        'oled.GND',
      ],
    },
    { id: 'trig', kind: 'signal', pins: ['uno.D9', 'ultrasonic.TRIG'] },
    { id: 'echo', kind: 'signal', pins: ['uno.D10', 'ultrasonic.ECHO'] },
    { id: 'servo-sig', kind: 'signal', pins: ['uno.D6', 'servo.SIG'] },
    { id: 'buzzer-sig', kind: 'signal', pins: ['uno.D7', 'buzzer.PLUS'] },
    { id: 'green-ctrl', kind: 'signal', pins: ['uno.D11', 'res-green.1'] },
    { id: 'green-anode', kind: 'signal', pins: ['res-green.2', 'led-green.A'] },
    { id: 'red-ctrl', kind: 'signal', pins: ['uno.D12', 'res-red.1'] },
    { id: 'red-anode', kind: 'signal', pins: ['res-red.2', 'led-red.A'] },
    { id: 'i2c-sda', kind: 'signal', pins: ['oled.SDA', 'uno.A4'] },
    { id: 'i2c-scl', kind: 'signal', pins: ['oled.SCL', 'uno.A5'] },
  ],
  firmware: {
    entry: 'smart_dustbin.ino',
    files: { 'smart_dustbin.ino': SMART_DUSTBIN_UPGRADED_SKETCH },
    libraries: ['Servo'],
  },
  simulation: { environment: 'workbench' },
  build: {
    rigType: 'smart-dustbin',
    environment: { ultrasonic: 0.6 },
    cad: [
      {
        kind: 'custom',
        options: {
          name: 'Dustbin Body and Lid (2-part print)',
          multiPart: true,
          custom: {
            name: 'Dustbin Body and Lid',
            primitives: [
              { name: 'bin-body', type: 'box', size: [110, 100, 160], position: [0, 0, 80] },
              { name: 'bin-cavity', type: 'box', size: [104, 94, 157], position: [0, 0, 81.5], operation: 'subtract' },
              { name: 'ultrasonic-window', type: 'box', size: [45, 6, 20], position: [0, -50, 120], operation: 'subtract' },
              { name: 'hinged-lid', type: 'box', size: [110, 100, 3], position: [0, 108, 1.5] },
            ],
          },
        },
      },
      {
        kind: 'plate',
        options: {
          name: 'Electronics Tray Plate',
          thicknessMm: 3,
          marginMm: 6,
          filletMm: 4,
          slotCount: 2,
          holeDiameterMm: 3.2,
        },
      },
      {
        kind: 'bracket-ultrasonic',
        options: {
          name: 'HC-SR04 Front Mount Bracket',
          thicknessMm: 3,
          holeDiameterMm: 3.2,
        },
      },
      {
        kind: 'bracket-servo',
        options: {
          name: 'SG90 Lid Hinge Servo Bracket',
          thicknessMm: 3,
          holeDiameterMm: 2.2,
        },
      },
      {
        kind: 'standoffs',
        options: {
          name: 'Uno Mounting Standoffs',
          targetComponentId: 'uno',
          pillarHeightMm: 8,
          holeDiameterMm: 3.2,
        },
      },
    ],
    quickTestHint: 'Drag the HC-SR04 distance slider below 25 cm to watch the hinged lid swing open, light green, and chime.',
  },
};
