import type { TemplateSpec } from '../build.js';
import { RL_SPIDER_POLICY_HEADER } from '../rlSpiderPolicyHeader.js';
import { OPEN_ARENA } from './arena.js';

export const RL_ROBOT_SPIDER_SKETCH = `// Breadbox premade: RL-Trained Robot Spider (8-DOF Quadruped Spider on Arduino Uno)
// In Simulate mode, Breadbox loads the trained PPO ONNX policy automatically from:
//   /policies/rl-robot-spider.onnx + /policies/rl-robot-spider.json
// Switch to Firmware mode to run this rhythmic fallback crawl gait directly on AVR.
// Exported policy weight metadata is bundled in "policy_weights.h".
#include <Servo.h>
#include "policy_weights.h"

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
const uint8_t STATUS_LED = 13;

const float OBSTACLE_CM = 30.0;
const float HIP_SWING_DEG = 26.0;
const float KNEE_LIFT_DEG = 30.0;
const float PHASE_STEP = 0.22;

Servo flHip, flKnee, frHip, frKnee, rlHip, rlKnee, rrHip, rrKnee;

float gaitPhase = 0.0;
unsigned long lastLogMs = 0;

int clampDeg(float deg) {
  if (deg < 15.0) return 15;
  if (deg > 165.0) return 165;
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

void writeLeg(Servo& hip, Servo& knee, float phase, float hipSign, float kneeSign) {
  float hipDeg = 90.0 + hipSign * HIP_SWING_DEG * sin(phase);
  float lift = cos(phase);
  if (lift < 0.0) lift = 0.0;
  float kneeDeg = 90.0 + kneeSign * KNEE_LIFT_DEG * lift;
  hip.write(clampDeg(hipDeg));
  knee.write(clampDeg(kneeDeg));
}

void setup() {
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(STATUS_LED, OUTPUT);

  flHip.attach(PIN_FL_HIP);   flKnee.attach(PIN_FL_KNEE);
  frHip.attach(PIN_FR_HIP);   frKnee.attach(PIN_FR_KNEE);
  rlHip.attach(PIN_RL_HIP);   rlKnee.attach(PIN_RL_KNEE);
  rrHip.attach(PIN_RR_HIP);   rrKnee.attach(PIN_RR_KNEE);

  flHip.write(90); flKnee.write(90);
  frHip.write(90); frKnee.write(90);
  rlHip.write(90); rlKnee.write(90);
  rrHip.write(90); rrKnee.write(90);

  Serial.begin(9600);
  Serial.println("RL robot spider firmware ready");
}

void loop() {
  float distance = readDistanceCm();
  gaitPhase += PHASE_STEP;

  const char* mode = "CRAWL";
  if (distance < OBSTACLE_CM) {
    mode = "AVOID";
    digitalWrite(STATUS_LED, HIGH);
    // Counter-rotate left vs right coxa joints to pivot away from obstacles.
    writeLeg(flHip, flKnee, gaitPhase, -1.0,  1.0);
    writeLeg(rrHip, rrKnee, gaitPhase,  1.0, -1.0);
    writeLeg(frHip, frKnee, gaitPhase + 3.14159,  1.0, -1.0);
    writeLeg(rlHip, rlKnee, gaitPhase + 3.14159, -1.0,  1.0);
  } else {
    digitalWrite(STATUS_LED, ((int)(gaitPhase * 2.0) & 1) ? HIGH : LOW);
    // Alternating diagonal spider crawl wave.
    writeLeg(flHip, flKnee, gaitPhase,            1.0,  1.0);
    writeLeg(rrHip, rrKnee, gaitPhase,           -1.0, -1.0);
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

export const RL_ROBOT_SPIDER_SPEC: TemplateSpec = {
  id: 'rl-robot-spider',
  name: 'RL-Trained Robot Spider',
  description: '8-DOF MG90S spider powered by a bundled PPO RL walking policy (ONNX in browser) with Arduino Uno Servo.h fallback crawl firmware.',
  boardPartId: 'arduino-uno-r3',
  components: [
    { id: 'uno', partId: 'arduino-uno-r3', label: 'Arduino Uno', position: [0, 0, 0] },
    { id: 'servo_fl_hip', partId: 'mg90s-micro-servo', label: 'FL Hip (D2)', position: [-48, -32, 0] },
    { id: 'servo_fl_knee', partId: 'mg90s-micro-servo', label: 'FL Knee (D3)', position: [-78, -32, 0] },
    { id: 'servo_fr_hip', partId: 'mg90s-micro-servo', label: 'FR Hip (D4)', position: [48, -32, 0] },
    { id: 'servo_fr_knee', partId: 'mg90s-micro-servo', label: 'FR Knee (D5)', position: [78, -32, 0] },
    { id: 'servo_rl_hip', partId: 'mg90s-micro-servo', label: 'RL Hip (D6)', position: [-48, 32, 0] },
    { id: 'servo_rl_knee', partId: 'mg90s-micro-servo', label: 'RL Knee (D7)', position: [-78, 32, 0] },
    { id: 'servo_rr_hip', partId: 'mg90s-micro-servo', label: 'RR Hip (D8)', position: [48, 32, 0] },
    { id: 'servo_rr_knee', partId: 'mg90s-micro-servo', label: 'RR Knee (D9)', position: [78, 32, 0] },
    { id: 'ultrasonic', partId: 'hc-sr04', label: 'HC-SR04 Rangefinder', position: [0, -68, 0] },
    { id: 'led-status', partId: 'led-5mm-green', label: 'RL Active LED', position: [42, -54, 0] },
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
    { id: 'led-ctrl', kind: 'signal', pins: ['uno.D13', 'res-status.1'] },
    { id: 'led-anode', kind: 'signal', pins: ['res-status.2', 'led-status.A'] },
  ],
  firmware: {
    entry: 'rl_robot_spider.ino',
    files: {
      'rl_robot_spider.ino': RL_ROBOT_SPIDER_SKETCH,
      'policy_weights.h': RL_SPIDER_POLICY_HEADER,
    },
    libraries: ['Servo'],
  },
  simulation: { environment: 'workbench' },
  build: {
    rigType: 'rl-robot-spider',
    arena: OPEN_ARENA,
    policyUrl: '/policies/rl-robot-spider.onnx',
    policySpecUrl: '/policies/rl-robot-spider.json',
    cad: [
      {
        kind: 'custom',
        options: {
          name: 'Spider Carapace Shell',
          custom: {
            name: 'Spider Carapace Shell',
            primitives: [
              { name: 'carapace-outer', type: 'cylinder', size: [58, 18], position: [0, 0, 9], segments: 24 },
              { name: 'carapace-cavity', type: 'cylinder', size: [52, 16], position: [0, 0, 11], operation: 'subtract', segments: 24 },
            ],
          },
        },
      },
      {
        kind: 'plate',
        options: {
          name: 'Chassis Electronics Deck',
          thicknessMm: 3,
          marginMm: 6,
          filletMm: 4,
          slotCount: 2,
          holeDiameterMm: 3.2,
        },
      },
      {
        kind: 'bracket-servo',
        options: {
          name: 'MG90S Leg Mount Bracket (print 8x)',
          thicknessMm: 3,
          holeDiameterMm: 2.2,
        },
      },
      {
        kind: 'bracket-ultrasonic',
        options: {
          name: 'HC-SR04 Front Bracket',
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
    quickTestHint: 'Click Simulate to run the trained PPO RL walking policy live in the browser, or switch to Firmware mode to compare.',
  },
};
