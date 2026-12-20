import type { TemplateSpec } from '../build.js';
import { OPEN_ARENA } from './arena.js';

export const ROBOT_DOG_SKETCH = `// Breadbox premade: Robot Dog (8-DOF Quadruped on Arduino Uno)
// Direct Servo.h control across D2..D9 (no external shield required in sim).
// - Default: smooth diagonal trot gait (FL+RR paired with FR+RL).
// - Obstacle (<35 cm on HC-SR04): halt, playful double-bark, LED flash, turn away.
#include <Servo.h>

const uint8_t PIN_FL_HIP  = 2;
const uint8_t PIN_FL_KNEE = 3;
const uint8_t PIN_FR_HIP  = 4;
const uint8_t PIN_FR_KNEE = 5;
const uint8_t PIN_RL_HIP  = 6;
const uint8_t PIN_RL_KNEE = 7;
const uint8_t PIN_RR_HIP  = 8;
const uint8_t PIN_RR_KNEE = 9;

const uint8_t TRIG_PIN   = 10;
const uint8_t ECHO_PIN   = 11;
const uint8_t BUZZER_PIN = 12;
const uint8_t STATUS_LED = 13;

const float OBSTACLE_CM = 35.0;
const float HIP_SWING_DEG = 24.0;
const float KNEE_LIFT_DEG = 28.0;
const float PHASE_STEP = 0.24;

Servo flHip, flKnee, frHip, frKnee, rlHip, rlKnee, rrHip, rrKnee;

float gaitPhase = 0.0;
int turnTicksRemaining = 0;
unsigned long lastLogMs = 0;

int clampDeg(float deg) {
  if (deg < 20.0) return 20;
  if (deg > 160.0) return 160;
  return (int)(deg + 0.5);
}

float readDistanceCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  unsigned long duration = pulseIn(ECHO_PIN, HIGH, 20000UL);
  if (duration == 0) return 400.0;
  return duration * 0.0343 / 2.0;
}

void writeLeg(Servo& hip, Servo& knee, float phase, float hipDir, float kneeDir) {
  float hipAngle = 90.0 + hipDir * HIP_SWING_DEG * sin(phase);
  float lift = cos(phase);
  if (lift < 0.0) lift = 0.0;
  float kneeAngle = 90.0 + kneeDir * KNEE_LIFT_DEG * lift;
  hip.write(clampDeg(hipAngle));
  knee.write(clampDeg(kneeAngle));
}

void standNeutral() {
  flHip.write(90); flKnee.write(90);
  frHip.write(90); frKnee.write(90);
  rlHip.write(90); rlKnee.write(90);
  rrHip.write(90); rrKnee.write(90);
}

void barkAlert() {
  digitalWrite(STATUS_LED, HIGH);
  tone(BUZZER_PIN, 680, 90);
  delay(120);
  tone(BUZZER_PIN, 860, 120);
  delay(140);
  digitalWrite(STATUS_LED, LOW);
}

void setup() {
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(STATUS_LED, OUTPUT);

  flHip.attach(PIN_FL_HIP);   flKnee.attach(PIN_FL_KNEE);
  frHip.attach(PIN_FR_HIP);   frKnee.attach(PIN_FR_KNEE);
  rlHip.attach(PIN_RL_HIP);   rlKnee.attach(PIN_RL_KNEE);
  rrHip.attach(PIN_RR_HIP);   rrKnee.attach(PIN_RR_KNEE);
  standNeutral();

  Serial.begin(9600);
  Serial.println("Robot dog ready");
}

void loop() {
  float distance = readDistanceCm();
  const char* mode = "TROT";

  if (distance < OBSTACLE_CM) {
    mode = "BARK";
    standNeutral();
    Serial.print("OBSTACLE ");
    Serial.print(distance, 1);
    Serial.println(" cm -> BARK & TURN");
    barkAlert();
    turnTicksRemaining = 14;
  } else if (turnTicksRemaining > 0) {
    mode = "TURN";
    turnTicksRemaining--;
    gaitPhase += PHASE_STEP;
    digitalWrite(STATUS_LED, (turnTicksRemaining & 1) ? HIGH : LOW);
    // Spin left legs backward and right legs forward to steer clear.
    writeLeg(flHip, flKnee, gaitPhase, -1.0,  1.0);
    writeLeg(rrHip, rrKnee, gaitPhase,  1.0, -1.0);
    writeLeg(frHip, frKnee, gaitPhase + 3.14159,  1.0, -1.0);
    writeLeg(rlHip, rlKnee, gaitPhase + 3.14159, -1.0,  1.0);
  } else {
    digitalWrite(STATUS_LED, LOW);
    gaitPhase += PHASE_STEP;
    // Diagonal trot: FL + RR in phase, FR + RL offset by PI.
    writeLeg(flHip, flKnee, gaitPhase,  1.0,  1.0);
    writeLeg(rrHip, rrKnee, gaitPhase, -1.0, -1.0);
    writeLeg(frHip, frKnee, gaitPhase + 3.14159, -1.0, -1.0);
    writeLeg(rlHip, rlKnee, gaitPhase + 3.14159,  1.0,  1.0);
  }

  unsigned long now = millis();
  if (now - lastLogMs >= 400UL) {
    lastLogMs = now;
    Serial.print("MODE=");
    Serial.print(mode);
    Serial.print(" DIST=");
    Serial.print(distance, 1);
    Serial.print("cm PHASE=");
    Serial.println(gaitPhase, 2);
  }

  delay(40);
}
`;

export const ROBOT_DOG_SPEC: TemplateSpec = {
  id: 'robot-dog',
  name: 'Robot Dog (Quadruped)',
  description: '8-servo quadruped robot dog on Arduino Uno with diagonal trot gait, LM2596 servo power rail, ultrasonic obstacle detection, and bark chime.',
  boardPartId: 'arduino-uno-r3',
  components: [
    { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
    { id: 'servo_fl_hip', partId: 'sg90-servo', label: 'FL Hip (D2)', position: [-48, -32, 0] },
    { id: 'servo_fl_knee', partId: 'sg90-servo', label: 'FL Knee (D3)', position: [-78, -32, 0] },
    { id: 'servo_fr_hip', partId: 'sg90-servo', label: 'FR Hip (D4)', position: [48, -32, 0] },
    { id: 'servo_fr_knee', partId: 'sg90-servo', label: 'FR Knee (D5)', position: [78, -32, 0] },
    { id: 'servo_rl_hip', partId: 'sg90-servo', label: 'RL Hip (D6)', position: [-48, 32, 0] },
    { id: 'servo_rl_knee', partId: 'sg90-servo', label: 'RL Knee (D7)', position: [-78, 32, 0] },
    { id: 'servo_rr_hip', partId: 'sg90-servo', label: 'RR Hip (D8)', position: [48, 32, 0] },
    { id: 'servo_rr_knee', partId: 'sg90-servo', label: 'RR Knee (D9)', position: [78, 32, 0] },
    { id: 'ultrasonic', partId: 'hc-sr04', label: 'HC-SR04 Eyes', position: [0, -68, 0] },
    { id: 'buzzer', partId: 'piezo-buzzer', label: 'Bark Buzzer', position: [-36, -54, 0] },
    { id: 'led-status', partId: 'led-5mm-blue', label: 'Status LED', position: [42, -54, 0] },
    { id: 'res-status', partId: 'resistor-220', label: 'LED 220Ω', position: [24, -54, 0] },
    { id: 'battery', partId: 'battery-2s-18650', label: '2S 18650 Pack', position: [0, 76, 0] },
    { id: 'buck', partId: 'lm2596-buck-converter', label: 'LM2596 5V 2A Buck', position: [0, 44, 0] },
    { id: 'cap', partId: 'capacitor-470uf', label: 'Servo Bulk Cap', position: [56, 76, 0] },
  ],
  nets: [
    { id: 'vin', kind: 'power', pins: ['battery.PLUS', 'uno.VIN', 'buck.IN+'] },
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
        'buzzer.MINUS',
        'led-status.K',
        'servo_fl_hip.GND',
        'servo_fl_knee.GND',
        'servo_fr_hip.GND',
        'servo_fr_knee.GND',
        'servo_rl_hip.GND',
        'servo_rl_knee.GND',
        'servo_rr_hip.GND',
        'servo_rr_knee.GND',
      ],
    },
    { id: 'rail-5v', kind: 'power', pins: ['uno.5V', 'ultrasonic.VCC'] },
    {
      id: 'servo-5v',
      kind: 'power',
      pins: [
        'buck.OUT+',
        'cap.PLUS',
        'servo_fl_hip.VCC',
        'servo_fl_knee.VCC',
        'servo_fr_hip.VCC',
        'servo_fr_knee.VCC',
        'servo_rl_hip.VCC',
        'servo_rl_knee.VCC',
        'servo_rr_hip.VCC',
        'servo_rr_knee.VCC',
      ],
    },
    { id: 'fl-hip', kind: 'signal', pins: ['uno.D2', 'servo_fl_hip.SIG'] },
    { id: 'fl-knee', kind: 'signal', pins: ['uno.D3', 'servo_fl_knee.SIG'] },
    { id: 'fr-hip', kind: 'signal', pins: ['uno.D4', 'servo_fr_hip.SIG'] },
    { id: 'fr-knee', kind: 'signal', pins: ['uno.D5', 'servo_fr_knee.SIG'] },
    { id: 'rl-hip', kind: 'signal', pins: ['uno.D6', 'servo_rl_hip.SIG'] },
    { id: 'rl-knee', kind: 'signal', pins: ['uno.D7', 'servo_rl_knee.SIG'] },
    { id: 'rr-hip', kind: 'signal', pins: ['uno.D8', 'servo_rr_hip.SIG'] },
    { id: 'rr-knee', kind: 'signal', pins: ['uno.D9', 'servo_rr_knee.SIG'] },
    { id: 'trig', kind: 'signal', pins: ['uno.D10', 'ultrasonic.TRIG'] },
    { id: 'echo', kind: 'signal', pins: ['uno.D11', 'ultrasonic.ECHO'] },
    { id: 'buzzer-sig', kind: 'signal', pins: ['uno.D12', 'buzzer.PLUS'] },
    { id: 'led-ctrl', kind: 'signal', pins: ['uno.D13', 'res-status.1'] },
    { id: 'led-anode', kind: 'signal', pins: ['res-status.2', 'led-status.A'] },
  ],
  firmware: {
    entry: 'robot_dog.ino',
    files: { 'robot_dog.ino': ROBOT_DOG_SKETCH },
    libraries: ['Servo'],
  },
  simulation: { environment: 'workbench' },
  build: {
    rigType: 'robot-dog',
    arena: OPEN_ARENA,
    cad: [
      {
        kind: 'plate',
        options: {
          name: 'Chassis Deck Plate',
          thicknessMm: 3,
          marginMm: 6,
          filletMm: 5,
          slotCount: 2,
          holeDiameterMm: 3.2,
        },
      },
      {
        kind: 'custom',
        options: {
          name: 'Torso Shell and Access Lid (2-part print)',
          multiPart: true,
          custom: {
            name: 'Torso Shell and Access Lid',
            primitives: [
              { name: 'torso-shell', type: 'box', size: [150, 80, 40], position: [0, 0, 20] },
              { name: 'torso-cavity', type: 'box', size: [144, 74, 37], position: [0, 0, 21.5], operation: 'subtract' },
              { name: 'ultrasonic-window', type: 'box', size: [45, 6, 20], position: [0, -40, 22], operation: 'subtract' },
              { name: 'access-lid', type: 'box', size: [150, 80, 3], position: [0, 88, 1.5] },
            ],
          },
        },
      },
      {
        kind: 'bracket-servo',
        options: {
          name: 'SG90 Leg Mount Bracket (print 8x)',
          thicknessMm: 3,
          holeDiameterMm: 2.2,
        },
      },
      {
        kind: 'bracket-ultrasonic',
        options: {
          name: 'HC-SR04 Eye Bracket',
          thicknessMm: 3,
          holeDiameterMm: 3.2,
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
    quickTestHint: 'Click Simulate to watch the quadruped trot immediately. Lower the distance slider below 35 cm to trigger bark & turn.',
  },
};
